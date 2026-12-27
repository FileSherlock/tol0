// lookup-sizes.test.mjs — the lookup's second tier: stock faces at many sizes.
//
// The sets are drawn from licensed fonts of this machine and are not in git, so
// most of this is skipped by name on a clone without them. What the tier does —
// asked only about rows the first leaves open, and by nothing but the lookup —
// is shown with free faces and runs everywhere.
import test from 'node:test';
import assert from 'node:assert';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Engine from '../engine/ocr-engine.js';
import { APP_ROSTER, BULK_ROSTER, PROVENANCE, SETS } from '../tools/glyph-registry.mjs';
import { BUNDLE_PATH, packBundle, readBundle } from '../tools/glyph-bundle.mjs';
import { bundleFrom, ensureIndex, loadIndex, memoryIndex } from '../tools/lookup-index.mjs';
import { FAMILIES, SIZES_DIR, faceOf, fontDir, loadSizeSet, loadSizes, payloadOf, setsOf } from '../tools/lookup-sizes.mjs';
import { loadSet } from '../tools/read-core.mjs';
import { draw, freeSet, runs } from '../tools/lookup/cases.mjs';
import { diff, records } from '../tools/lookup/compare.mjs';
import { PAGES, missing } from '../tools/lookup/pages.mjs';
import { readLookup } from '../tools/lookup/read.mjs';
import { prove } from '../tools/lookup/prove-sizes.mjs';

const Lookup = createRequire(import.meta.url)('../engine/lookup.js');
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fonts = existsSync(join(fontDir(), 'arial.ttf')) ? false : 'no fonts folder (lab/.fontstage/windows or TOL0_WINDOWS_FONTS)';
const built = existsSync(join(SIZES_DIR, 'sizes.bin')) && existsSync(BUNDLE_PATH) ? false : 'the second tier is not built (node tools/lookup-sizes.mjs)';
const tier = names => memoryIndex(bundleFrom(names));

// ---- what a second tier is asked, with free faces ----

const first = ['nimbusrom1024', 'nimbusrombd1024'], page = () => {
  const c = draw([{ font: 'nimbusrom1024', text: 'the first tier reads this', x: 30, y: 40 }, { font: 'nimbussansbdlin1536', text: 'A heading 42', x: 30, y: 90 },
    ...runs([['nimbusrombd1024', 'Kept:'], ['nimbusromi1024', ' the list of items']], 30, 130), { font: 'nimbusrom1024', text: 'and this line as well', x: 30, y: 170 }]);
  return c;
};
const read = async (c, opts) => { const r = await Lookup.readPage(tier(first), c.page, { sets: freeSet, ...opts }); return { ...r, recs: records(r.lines) }; };

test('second tier: rows the first leaves open are read, pooled with the first tier where a row mixes; the others are the same', async () => {
  const more = () => tier(['nimbussansbdlin1536', 'nimbusromi1024']), one = await read(page()), two = await read(page(), { more });
  assert.deepStrictEqual(one.recs.filter(r => r.clean).map(r => r.text), ['the first tier reads this', 'and this line as well']);
  assert.deepStrictEqual(two.recs.map(r => [r.text, !!r.clean]), [['the first tier reads this', true], ['A heading 42', true], ['Kept: the list of items', true], ['and this line as well', true]]);
  assert.deepStrictEqual([one.report.second, two.report.second.bands, two.report.second.fonts], [null, 2, 2]);
  assert.strictEqual(diff(one.recs, two.recs).lost, 0);
  assert.deepStrictEqual(two.report.fonts.filter(f => f.tier === 2).map(f => f.set).sort(), ['nimbusromi1024', 'nimbussansbdlin1536']);
});

test('second tier: a page the first reads whole does not ask it', async () => {
  let asked = 0;
  const c = draw([{ font: 'nimbusrom1024', text: 'nothing is left open here', x: 30, y: 40 }]), r = await read(c, { more: () => { asked++; return tier(['nimbusromi1024']); } });
  assert.deepStrictEqual([r.recs[0].clean, asked, r.report.second], [true, 0, null]);
});

test('second tier: its letters are rivals at a bar too, though the first tier reads the page', async () => {
  const c = draw([{ font: 'nimbusrom1024', text: 'A tall hill', x: 30, y: 68 }, { font: 'nimbusrom1024', text: 'another line of text', x: 30, y: 110 }]), { mask } = Engine.detectObjects(c.page);
  const L = (await Engine.readPage(c.page, [freeSet('nimbusrom1024')], { tol: 0 })).lines[0], A = L.glyphs[0], accept = (i, p) => c.page.gray[i] === p;
  for (let y = 50; y < 59; y++) mask.fill(2, y * c.page.w + 25, y * c.page.w + 50);
  const plain = tier(['nimbusrombd1024']), withA = tier(['nimbusrom1024']);
  assert.deepStrictEqual(Lookup.rivalsAtBar([withA, plain], c.page, mask, accept, L, A).sort(), Lookup.rivalsAtBar(withA, c.page, mask, accept, L, A).sort());
  const less = memoryIndex(bundleFrom(['nimbusrom1024'])); less.oCp = less.oCp.map(cp => (cp > 127 ? 65 : cp));      // a first tier without accents
  assert.strictEqual(Lookup.rivalsAtBar(less, c.page, mask, accept, L, A), null);
  assert.ok(Lookup.rivalsAtBar([less, withA], c.page, mask, accept, L, A).includes('Ä'), 'the second tier knows an accent that the bar could hide');
});

// ---- the sets ----

test('sizes: a set drawn here is the registry\'s, byte for byte', { skip: fonts || !existsSync(BUNDLE_PATH) && 'no glyph bundle' }, () => {
  const { buf, dir } = readBundle(); let n = 0;
  for (const name of ['arial938', 'timesi1194', 'verdana768', 'calibri896', 'arialbd853']) {
    const p = PROVENANCE[name], d = dir.get(name); if (!d) continue;
    assert.strictEqual(Buffer.compare(payloadOf(faceOf(fontDir(), p.font.replace('.ttf', '')), { px: p.em64 / 64, em64: p.em64 }), buf.subarray(d.off, d.off + d.len)), 0, name); n++;
  }
  assert.ok(n > 0);
});

test('sizes: whole rows — every style of a family at every size of its row, but what the first tier has', () => {
  const list = setsOf(), names = new Set(list.map(s => s.name)), have = new Set(SETS.map(([n]) => PROVENANCE[n]).filter(p => p?.src === 'system').map(p => `${p.font}@${p.em64}`));
  assert.strictEqual(names.size, list.length);
  for (const [family, faces] of Object.entries(FAMILIES)) {
    const row = new Set(list.filter(s => faces.includes(s.face)).map(s => s.em64));
    for (const e of row) for (const f of faces) assert.ok(names.has(`${f}@${e}`) || have.has(`${f}.ttf@${e}`), `${family}: ${f} at ${e}`);
  }
});

test('sizes: the reader, the bulk roster and the app know nothing of them', () => {
  const names = new Set(SETS.map(([n]) => n));
  for (const s of setsOf()) assert.ok(!names.has(s.name) && !APP_ROSTER.includes(s.name) && !BULK_ROSTER.includes(s.name), s.name);
  for (const f of ['engine/blindocr.js', 'engine/ocr-engine.js', 'tools/bulk/job-read.mjs', 'tools/blind-read.mjs', 'tools/sync-recto.mjs']) assert.ok(!/lookup-sizes|sizes\.bin/.test(readFileSync(join(REPO, f), 'utf8')), f);
  if (existsSync(BUNDLE_PATH)) assert.ok([...readBundle().dir.keys()].every(n => !n.includes('@')), 'glyphs.bin, which the app downloads, holds none');
});

test('sizes: a bundle of another roster stops the load, and names its command', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lookup-sizes-'));
  try {
    const pack = names => { const b = bundleFrom(names); return packBundle(names.map(n => { const d = b.dir.get(n); return { name: n + '@1', npz: d.font, linear: d.linear, sizePx: d.sizePx, payload: b.buf.subarray(d.off, d.off + d.len) }; })); };
    writeFileSync(join(dir, 'a.bin'), pack(first)); writeFileSync(join(dir, 'b.bin'), pack(['nimbusromi1024']));
    ensureIndex({ dir, tier: 2, bundle: readBundle(join(dir, 'a.bin')) });
    assert.deepStrictEqual(loadIndex({ dir, tier: 2, bundle: readBundle(join(dir, 'a.bin')) }).sets, first.map(n => n + '@1'));
    assert.throws(() => loadIndex({ dir, tier: 2, bundle: readBundle(join(dir, 'b.bin')) }), /run: node tools\/lookup-sizes\.mjs/);
    assert.strictEqual(loadSizes(join(dir, 'nowhere')), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- the right size wins ----

test('sizes: each is read under its own name, and without it no neighbour certifies a wrong letter', { skip: built }, async () => {
  const second = loadSizes(), loaded = new Map();
  for (let i = 0; i < second.sets.length; i += 9) {
    const r = await prove({ name: second.sets[i], px: second.sizeOf[i] }, second, SIZES_DIR, loaded);
    assert.ok(r.read, `${r.name}: ${r.text}`); assert.deepStrictEqual(r.wrong, [], r.name);
    assert.ok(r.named || /1024$|^times@938$/.test(r.name), `${r.name} read as ${r.font}`);      // sizes the first tier has with fewer characters, or from an older build
  }
});

for (const id of ['courier_1 p1', 'EFTA00751637 p1', 'email p1', 'nimbusrom p5']) {
  const p = PAGES.find(q => q.id === id);
  test(`sizes: ${id} loses no certified line and changes no letter of one`, { skip: missing(p) ?? built }, async () => {
    const second = loadSizes(), one = records((await readLookup(p)).lines), two = records((await readLookup(p, { more: () => second })).lines), d = diff(one, two);
    assert.deepStrictEqual([d.lost, d.letters, d.worse], [0, 0, 0]);
  });
}

test('short quote bars: no upright letter of any set is taken for one, in eight grays', { skip: built }, () => {
  // LAWS §15. Alone and before a word without a tall letter: where a bar stands.
  const W = 120, step = 60, hidden = [];
  const bundled = readBundle().dir;
  let drawn = 0;
  for (const s of [...Object.keys(SETS).filter(n => bundled.has(n)).map(loadSet), ...loadSizes().sets.map(n => loadSizeSet(n))]) {
    if (s.sizePx > 30) continue;
    const G = s.byPhy.get(0) ?? [...s.byPhy.values()][0], up = G.filter(g => '|lI1¶'.includes(g.ch)), n = G.find(g => g.ch === 'n');
    for (const C of [0, 85, 119, 136, 153, 170, 187, 204]) {
      const gray = new Uint8Array(W * step * up.length * 2).fill(255), at = [];
      const put = (g, x, y) => { for (let k = 0; k < g.inkC.length; k++) { const i = (y + g.dy + g.inkR[k]) * W + x + g.dx + g.inkC[k], e = g.inkA[k] + (g.inkA[k] >> 7); gray[i] = ((C - gray[i]) * e + (gray[i] << 8)) >> 8; } };
      up.forEach((g, i) => [0, 1].forEach(word => {
        const y = (2 * i + word) * step + 40;
        put(g, 20, y); if (word) put(n, 20 + Math.round(g.adv + s.sizePx / 4), y);
        at.push([y, g]); drawn++;
      }));
      for (const o of Engine.detectObjects({ w: W, h: gray.length / W, gray }).objects)
        if (o.type === 'vrule' && o.y1 - o.y0 < 40) hidden.push([s.name, at[Math.floor(o.y0 / step)][1].ch, C].join(' '));
    }
  }
  assert.ok(drawn > 50000, `${drawn} letters drawn`);
  assert.deepStrictEqual(hidden, []);
});
