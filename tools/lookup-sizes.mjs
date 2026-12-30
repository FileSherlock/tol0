// Build the second tier of the lookup index by generating common faces at
// additional sizes.
//
//   node tools/lookup-sizes.mjs [--fonts <dir>]    build the sets from your own fonts, and their index
//   node tools/lookup-sizes.mjs --check            build them again in memory, compare; exit 1 if they differ
//   node tools/lookup-sizes.mjs --wide             every candidate size instead of ROWS, into lookup/sizes-wide/
//                                                  (what ROWS was chosen from: bulk.mjs compare --sizes wide)
//
// Writes assets/glyphs/lookup/sizes/: sizes.bin (glyphs.bin's own format),
// fonts.json (which font files, by hash) and the index with its manifest. All of
// it is ignored by git like glyphs.bin: rasters of a licensed face are that
// face's. <dir> defaults to $TOL0_WINDOWS_FONTS, then to lab/.fontstage/windows.
//
// A file of its own on purpose. glyphs.bin is one bundle that the browser app
// downloads whole and the bulk reader picks its roster from; nothing here is in
// it, and nothing but engine/lookup.js reads what is here.
//
// A set is named face@em64: `arial@960` is arial.ttf at 15 px. Drawn by
// engine/ftraster.js makeSet, whose rasters are fontgen's (test/lookup-sizes.test.mjs
// holds a registry set to that, byte for byte), at the plain law and at whole
// rows: every set of the registry that a stock face has at other sizes is so.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { PROVENANCE, SETS } from './glyph-registry.mjs';
import { materializeSet, packBundle, readBundle } from './glyph-bundle.mjs';
import { INDEX_DIR, build, ensureIndex, loadIndex, readManifest } from './lookup-index.mjs';

const FT = createRequire(import.meta.url)('../engine/ftraster.js');
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SIZES_DIR = join(INDEX_DIR, 'sizes'), WIDE_DIR = join(INDEX_DIR, 'sizes-wide');
const sha = b => createHash('sha256').update(b).digest('hex').slice(0, 16);

// The characters of every registry set of a stock face that names none of its
// own (fontgen.mjs DEFAULT_CHARS), in that order.
export const CHARS = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).join('') + '‘’“”–—…•§¶©ﬁﬂ'
  + 'àâäçèéêëìîïòôöùûüÿñæœÀÂÄÇÈÉÊËÌÎÏÒÔÖÙÛÜŸÑÆŒáíóúýÁÍÓÚÝßãõÃÕ°±²³€£¥';

export const FAMILIES = {
  arial: ['arial', 'arialbd', 'ariali', 'arialbi'],
  times: ['times', 'timesbd', 'timesi', 'timesbi'],
  verdana: ['verdana', 'verdanab', 'verdanai', 'verdanaz'],
  calibri: ['calibri', 'calibrib', 'calibrii', 'calibriz'],
  georgia: ['georgia', 'georgiab', 'georgiai', 'georgiaz'],
};
const pt = (...n) => n.map(p => p * 4 / 3), span = (a, b, step = 1) => Array.from({ length: Math.round((b - a) / step) + 1 }, (_, i) => a + i * step);

// Every size a page at 96 dpi can reasonably be set in: half points to 14, whole
// ones and the usual headings above, whole pixels, and what a mail gets that asks for a
// part of 16 px: .7, .8, .83 (`small`), .85, .9, 1.1, 1.17 (h3) and 1.2 em.
const ALL = [...pt(...span(6, 14, .5), 15, 16, 17, 18, 20, 22, 24), ...span(8, 24), 26, 28, 30, 32, ...[.7, .8, .83, .85, .9, 1.1, 1.17, 1.2].map(em => 16 * em)];
export const WIDE = Object.fromEntries(Object.keys(FAMILIES).map(f => [f, ALL]));

// The sizes kept: whole points from 6 to 14, 16 and 18; whole pixels from 10 to
// 20. Of the 36 above these 20 are the ones that at least two documents were set
// in, of 1,500 drawn for this choice (bulk.mjs --sample 1500 --seed 4099) and
// the 299 of docs/lookup/REPORT.md. The other 16 came to at most one document
// each, six of the 99 that a new size reads. Chosen
// on one half of the 1,500, 20 sizes cover 95 % of the documents of the other.
// Every family gets the whole row in all four styles: which of them a size turns
// up in is chance, most sets read one document of 1,500.
// And three that phones and mail programs ask for, 9, 12.8 and 13.6 px (2026-12-28), once gray and
// small rows were read through their own pens: of 5,159 documents 5, 13 and 3 have a line in them that
// nothing else reads, `Sent from my Samsung device` and `Original message`. Not only Times: Arial,
// Verdana and the bold italic too. Of the other candidates only 32 px came to more than five, in headings.
const KEPT = [...pt(...span(6, 14), 16, 18), ...span(10, 20), 9, 12.8, 13.6];
export const ROWS = Object.fromEntries(Object.keys(FAMILIES).map(f => [f, KEPT]));

const em64 = px => Math.trunc(px * 64 + 1e-6);
// what tier 1 has already: the same face at the same size, plain law, all characters.
// Not times938: it was drawn from an older build of Times (the one of Windows 8.1
// and XP), and pages of the current build want theirs.
const inTier1 = new Set(SETS.filter(([n]) => { if (n === 'times938') return false; const p = PROVENANCE[n]; return p?.src === 'system' && !p.linear && p.ink === undefined && !p.chars; }).map(([n]) => `${PROVENANCE[n].font}@${PROVENANCE[n].em64}`));

/** the sets of these rows, tier 1's left out: [{ name, face, px, em64 }], face after face, small to large */
export function setsOf(rows = ROWS) {
  const out = [];
  for (const [family, sizes] of Object.entries(rows)) {
    const bySize = new Map(sizes.map(px => [em64(px), px]));         // 12 pt and 16 px are one size
    for (const face of FAMILIES[family]) for (const e of [...bySize.keys()].sort((a, b) => a - b))
      if (!inTier1.has(`${face}.ttf@${e}`)) out.push({ name: `${face}@${e}`, face, px: bySize.get(e), em64: e });
  }
  return out;
}

/** one set as a bundle holds it, laid out as glyph-bundle.mjs buildSetFromNpz does */
export function payloadOf(face, { px, em64 }, chars = CHARS) {
  const set = FT.makeSet(face, { sizePx: px, em64 }), parts = [], n = Buffer.alloc(4), list = Array.from(chars);
  set.ensure(chars);
  const drawn = new Map(set.byPhy.get(0).map(g => [g.ch + g.phx * 4, g]));
  n.writeUInt32LE(list.length, 0); parts.push(n);
  for (const ch of list) {
    const cp = ch.codePointAt(0), gid = face.gidFor(cp), c = Buffer.alloc(13);
    c.writeUInt32LE(cp, 0); c.writeDoubleLE(gid ? face.advance(gid) * px / face.unitsPerEm : 0, 4); c.writeUInt8(4, 12); parts.push(c);
    for (let q = 0; q < 4; q++) {
      const g = drawn.get(ch + q), p = Buffer.alloc(10);
      p.writeUInt8(q, 0);
      if (g) { p.writeInt16LE(g.dx, 2); p.writeInt16LE(g.dy, 4); p.writeUInt16LE(g.w, 6); p.writeUInt16LE(g.h, 8); }
      parts.push(p); if (g) parts.push(Buffer.from(g.bytes), Buffer.from(g.alpha));
    }
  }
  return Buffer.concat(parts);
}

export const fontDir = given => given ?? process.env.TOL0_WINDOWS_FONTS ?? join(REPO, 'lab', '.fontstage', 'windows');
export const faceOf = (dir, name) => FT.loadFace(readFileSync(join(dir, name + '.ttf')));

/** every set of the list drawn, over all cores: → { bundle bytes, fonts: { file: hash } } */
export async function draw(list, dir) {
  const files = [...new Set(list.map(s => s.face))], gone = files.filter(f => !existsSync(join(dir, f + '.ttf')));
  if (gone.length) throw new Error(`${dir} lacks ${gone.map(f => f + '.ttf').join(', ')} — name your fonts folder: node tools/lookup-sizes.mjs --fonts <dir>`);
  const got = new Array(list.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(8, availableParallelism(), list.length) }, () => new Promise((ok, no) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { dir } }), give = () => { if (next < list.length) w.postMessage({ i: next, s: list[next++] }); else w.terminate().then(ok); };
    w.on('message', m => { if (m.i !== undefined) got[m.i] = Buffer.from(m.payload); give(); }); w.on('error', no);
  })));
  return { bytes: packBundle(list.map((s, i) => ({ name: s.name, npz: s.face + '.ttf', linear: false, sizePx: s.px, payload: got[i] }))),
    fonts: Object.fromEntries(files.map(f => [f + '.ttf', sha(readFileSync(join(dir, f + '.ttf')))])) };
}

const bin = dir => join(dir, 'sizes.bin');
/** the second tier's index, or null where it was never built: the lookup then has one tier and says so */
export const loadSizes = (dir = SIZES_DIR) => (existsSync(bin(dir)) ? loadIndex({ dir, tier: 2, bundle: readBundle(bin(dir)) }) : null);
/** a glyph set of the second tier for the reader */
export const loadSizeSet = (name, dir = SIZES_DIR) => ({ ...materializeSet(name, null, bin(dir)), fontFile: `C:/Windows/Fonts/${name.split('@')[0]}.ttf` });

if (!isMainThread && workerData?.dir) {
  const faces = new Map();
  parentPort.on('message', ({ i, s }) => { if (!faces.has(s.face)) faces.set(s.face, faceOf(workerData.dir, s.face)); parentPort.postMessage({ i, payload: payloadOf(faces.get(s.face), s) }); });
  parentPort.postMessage({});
} else if (isMainThread && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2), at = argv.indexOf('--fonts'), fonts = fontDir(at < 0 ? undefined : resolve(argv.splice(at, 2)[1]));
  if (argv.some(a => !['--check', '--wide'].includes(a))) { console.error('usage: node tools/lookup-sizes.mjs [--fonts <dir>] [--check] [--wide]'); process.exit(2); }
  const wide = argv.includes('--wide'), dir = wide ? WIDE_DIR : SIZES_DIR, list = setsOf(wide ? WIDE : ROWS), t = performance.now();
  const { bytes, fonts: from } = await draw(list, fonts).catch(e => { console.error(e.message); process.exit(1); });
  if (argv.includes('--check')) {
    const same = existsSync(bin(dir)) && Buffer.compare(readFileSync(bin(dir)), bytes) === 0, index = same && JSON.stringify(readManifest(dir)) === JSON.stringify(build({ bundle: readBundle(bin(dir)), dir, tier: 2 }).manifest);
    console.log(same && index ? `ok    the lookup's sizes ⇔ ${fonts} (${list.length} sets)` : 'FAIL  the lookup\'s sizes are missing or stale — run: node tools/lookup-sizes.mjs');
    process.exit(same && index ? 0 : 1);
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(bin(dir), bytes); writeFileSync(join(dir, 'fonts.json'), JSON.stringify(from, null, 1) + '\n');
  const { manifest } = ensureIndex({ dir, tier: 2, bundle: readBundle(bin(dir)) }), chunks = manifest.tiers[0].chunks, sum = f => chunks.reduce((n, c) => n + f(c), 0);
  console.log(`${dir}: ${list.length} sets from ${Object.keys(from).length} fonts, ${(bytes.length / 1e6).toFixed(1)} MB; ${sum(c => c.glyphs)} glyphs as ${sum(c => c.pictures)} pictures, index ${(sum(c => c.bytes) / 1e6).toFixed(1)} MB; ${((performance.now() - t) / 1000).toFixed(1)} s`);
}
