// gate.mjs — the byte-identical regression gate, and the reason this repo can
// be trusted. It re-reads a fixed set of documents through blind-read.mjs and
// byte-compares whole transcripts against a COMMITTED reference. The expected
// numbers ARE the files in fixtures/gate-ref/, not prose in a doc, so any
// change in any number is the signal — this is what caught every accidental
// regression in the predecessor repo.
//
//   npm run gate                                    # run + certify vs gate-ref
//   node tools/gate.mjs --out fixtures/gate-ref --ref none   # re-record, after
//                                                   #   an INTENDED change
//   node tools/gate.mjs --only synth_,v3             # the entries whose names start so
//   node tools/gate.mjs --jobs 4                     # so many entries at a time (each up to 1 GB)
//   node tools/gate.mjs --no-site                    # the certified read alone
//
// EVERY DOCUMENT IS READ TWICE. After the family's pool, the document is read
// as the site reads it (tools/site-read.mjs: the font lookup, then a tolerance
// for what stays open), and what the site reads otherwise is written down as
// <name>.site and compared with fixtures/gate-ref/<name>.site
// (tools/gate-site.mjs has the format). A line the pool certifies and the site
// does not, or one with another letter or space, is red by itself, also while
// re-recording, unless site-known.json says what was seen on the page. The
// calibri_ entry is read by the site alone: nothing certifies it, it stands for
// the pages that need a tolerance.
//
// Each run's summary (lines / glyphs / □ / frags / truth rows) is written next
// to the transcript as <name>.summary and compared too.
//
// SKIPPING IS LOUD, AND NOT A PASS. The documents are real government PDFs:
// they live in a gitignored fixtures/corpus/ and are not distributed, and most
// pools need glyph sets whose faces are not redistributable either
// (tools/glyph-sets.mjs --plan regenerates those). A fresh clone therefore
// skips every corpus entry and says exactly which fixture or which set it
// lacks. What it must never do is print a green line for a document it did
// not read. What a fresh clone DOES read are the synth_ entries: pages drawn
// by mupdf in the free faces (synth/), committed with their truth, read with
// the committed free sets — after `node tools/export-glyphs.mjs` builds the
// bundle from them; their raster cache is filled here.
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { POOLS, SETS, poolSetNames } from './glyph-registry.mjs';
import { corpusPdf } from './pdfs.mjs';
import { cacheDoc } from './rasterize-mupdf.mjs';
import { BUNDLE_PATH, readBundle } from './glyph-bundle.mjs';
import { readManifest } from './lookup-index.mjs';
import { siteReport } from './gate-site.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// PDFs from the shared PDF folder (tools/pdfs.mjs), transcripts from fixtures/corpus
const corpus = f => f.endsWith('.pdf') ? corpusPdf(f) : join(REPO, 'fixtures', 'corpus', f);

// Certified family read commands come from the ONE registry
// (tools/glyph-registry.mjs), so a gate document can never drift from the
// command its family was proven with.
const LIN = POOLS.linear.glyphs;
const COURIER = POOLS.courierDoc.glyphs;
const NIMBUSROM = POOLS.nimbusrom.glyphs;

// The nimbus791 block — documents from one producer, read with ONE set,
// every glyph of every one of them explained (0 □), each with a truth file,
// so the summary certifies transcribed ROWS, not just counts. It was 11
// documents (2026-07-26); since 2026-11-10 it is one per batch of the
// producer's numbering (7516xx, 7543xx with the most bars, 7569xx with the
// most lines), and the free face's other duty — a read a clone without the
// system faces can run — is synth_email's, which a clone without the
// documents can run too: the same set on mupdf's own drawing of every one of
// its glyphs at every pen phase, e-mail headers, base64 and bars, its truth
// computed as it was drawn. The eight retired entries read 0 □ and every
// truth row exactly on the day they left (fixtures/gate-ref/README.md).
const N791 = ['EFTA00751637', 'EFTA00754474', 'EFTA00756980'];
const n791 = f => f.endsWith('.pdf') ? corpusPdf(`nimbus791/${f}`) : join(REPO, 'fixtures', 'corpus', 'nimbus791', f);

// `needs` lists every fixture the document requires; `sets` every glyph set.
// Both are checked BEFORE the reader runs, so a missing one is reported as
// itself rather than as a reader crash.
const DOCS = [
  { name: 'v3', needs: [corpus('v3.pdf'), corpus('v3.txt')], sets: 'times16',
    args: ['--pdf', corpus('v3.pdf'), '--all', '--truth', corpus('v3.txt')] },
  { name: 'big', needs: [corpus('big.pdf'), corpus('big.txt')], sets: 'times16',
    args: ['--pdf', corpus('big.pdf'), '--all', '--truth', corpus('big.txt')] },
  { name: 'email', needs: [corpus('email.pdf'), corpus('email.txt')], sets: 'times16',
    args: ['--pdf', corpus('email.pdf'), '--all', '--truth', corpus('email.txt'), '--quant'] },
  // report has no PDF: only its page raster survived, which is all the reader
  // needs (and the only gate entry that exercises the --raster path)
  { name: 'report', needs: [join(REPO, 'fixtures', 'rasters', 'report.gray.gz')], sets: LIN,
    args: ['--raster', join(REPO, 'fixtures', 'rasters', 'report.gray.gz'), '--tol', '0', '--glyphs', LIN] },
  { name: 'courier_1', needs: [corpus('courier_1.pdf')], sets: COURIER,
    args: ['--pdf', corpus('courier_1.pdf'), '--all', '--glyphs', COURIER] },
  { name: 'courier_2', needs: [corpus('courier_2.pdf')], sets: COURIER,
    args: ['--pdf', corpus('courier_2.pdf'), '--all', '--glyphs', COURIER] },
  { name: 'nimbusrom', needs: [corpus('nimbusrom.pdf')], sets: NIMBUSROM,
    args: ['--pdf', corpus('nimbusrom.pdf'), '--all', '--palette', '--tol', '0', '--glyphs', NIMBUSROM] },
  // EFTA00173953 (2026-09-23): a 69-page Word memo through the eDiscovery
  // native-render chain — mupdf, its built-in URW Nimbus Roman for an
  // UNembedded Times New Roman, the linear law, a palette per page. Read with
  // the family's pool (registry nimbusrom942: 11 pt body/italic/bold + small
  // caps, 10 pt header block); what stays □ is the agency seal's residue, the
  // 8 pt RED warning blocks (the colour law without this family's +1 — open),
  // dingbat checkboxes, and text inside black redaction blocks.
  { name: 'fbimemo', needs: [corpus('EFTA00173953.pdf')], sets: POOLS.nimbusrom942.glyphs,
    args: ['--pdf', corpus('EFTA00173953.pdf'), '--all', '--pool', 'nimbusrom942'] },
  ...N791.map(id => ({
    name: `n791_${id}`, needs: [n791(`${id}.pdf`), n791(`${id}.txt`)],
    sets: POOLS.nimbus791.glyphs,
    args: ['--pdf', n791(`${id}.pdf`), '--all', '--pool', 'nimbus791', '--truth', n791(`${id}.txt`)],
  })),
  // synth/: every example, read as its answer says, against its own truth
  ...readdirSync(join(REPO, 'synth', 'out')).filter(f => f.endsWith('.answer.json')).sort().map(f => {
    const n = f.slice(0, -'.answer.json'.length), at = e => join(REPO, 'synth', 'out', `${n}.${e}`);
    const read = JSON.parse(readFileSync(at('answer.json'), 'utf8')).read;
    return { name: `synth_${n}`, synth: true, needs: [at('pdf'), at('truth.txt')],
      sets: read.pool ? POOLS[read.pool].glyphs : read.glyphs,
      args: ['--pdf', at('pdf'), '--all', ...(read.pool ? ['--pool', read.pool] : ['--glyphs', read.glyphs, '--tol', String(read.tol ?? 0)]),
        '--truth', at('truth.txt')] };
  }),
  // Calibri from another build than the library's: a level or two off, so nothing on this page is certified
  { name: 'calibri_EFTA00038617', siteOnly: true, needs: [corpus('calibri/EFTA00038617.pdf')], sets: '', args: ['--pdf', corpus('calibri/EFTA00038617.pdf')] },
];

let outDir = join(REPO, 'gate-out'), refDir = null, refGiven = false, only = null, jobs = 1, site = true;
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i], next = () => process.argv[++i];
  if (a === '--out') outDir = resolve(process.cwd(), next());
  else if (a === '--ref') { refGiven = true; const v = next(); refDir = v === 'none' ? null : resolve(process.cwd(), v); }
  else if (a === '--only') only = next().split(',');
  else if (a === '--jobs') jobs = Math.max(1, +next() || 1);
  else if (a === '--no-site') site = false;
  else { console.error(`unknown arg ${a}`); process.exit(2); }
}
const RUN = DOCS.filter(d => (site || !d.siteOnly) && (!only || only.some(p => d.name.startsWith(p))));
if (!refGiven && existsSync(join(REPO, 'fixtures', 'gate-ref'))) refDir = join(REPO, 'fixtures', 'gate-ref');
mkdirSync(outDir, { recursive: true });

// missing pieces, named precisely — a set name means "run glyph-sets --plan",
// a fixture path means "you do not have this document"
const npzFor = name => SETS.find(([n]) => n === name)?.[1];
function missing(d) {
  const out = d.needs.filter(f => !existsSync(f)).map(f => f.slice(REPO.length + 1).replace(/\\/g, '/'));
  for (const s of d.sets ? new Set(poolSetNames({ glyphs: d.sets })) : [])
    if (!npzFor(s) || !existsSync(join(REPO, 'assets', 'fonts', npzFor(s)))) out.push(`set:${s}`);
  return out;
}

// The site reads with the whole library. Without its index it cannot read; with fewer sets than the registry
// names it reads less than the kept files say, and only the comparison with the pool's lines is left.
const lacks = !existsSync(BUNDLE_PATH) || !readManifest() ? null : SETS.map(([n]) => n).filter(n => !readBundle().dir.has(n));
if (site && !lacks) console.log('SKIP  the site\'s read of every entry: no lookup index (node tools/export-glyphs.mjs, then node tools/lookup-index.mjs)');
else if (site && lacks.length) console.log(`SKIP  the kept <name>.site files: the library here lacks ${lacks.length} of ${SETS.length} sets; the site's read is held against the pool's only`);
const KNOWN = JSON.parse(readFileSync(join(REPO, 'fixtures', 'gate-ref', 'site-known.json'), 'utf8'));
// both reads with their pens, for the comparison: large, and of no use afterwards
const work = join(REPO, 'gate-out', `json-${process.pid}`);
mkdirSync(work, { recursive: true });
process.on('exit', () => rmSync(work, { recursive: true, force: true }));

const node = (tool, args) => new Promise(done => {
  const p = spawn(process.execPath, [join(REPO, 'tools', tool), ...args], { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  p.stdout.setEncoding('utf8').on('data', s => { stdout += s; }); p.stderr.setEncoding('utf8').on('data', s => { stderr += s; });
  p.on('close', (status, signal) => done({ status, signal, stdout, stderr }));
});
const died = (who, r) => `${who} exited ${r.status ?? r.signal}\n${r.stderr.slice(-2000)}`;
const same = f => existsSync(join(refDir, f)) && readFileSync(join(outDir, f), 'utf8') === readFileSync(join(refDir, f), 'utf8');
const pagesOf = f => JSON.parse(readFileSync(f, 'utf8')).pages;

let fail = 0, skip = 0, ran = 0, siteFail = 0, siteRan = 0;
const t0 = Date.now();

/** the certified read → its pages, or null when it did not run through */
async function readPool(d) {
  const outTxt = join(outDir, `${d.name}.txt`), json = join(work, `${d.name}.pool.json`);
  const t = Date.now();
  const r = await node('blind-read.mjs', [...d.args, '--out', outTxt, '--json', json]);
  const secs = ((Date.now() - t) / 1000).toFixed(1);
  ran++;
  if (r.status !== 0) { console.log(`FAIL  ${d.name}: ${died('reader', r)}`); fail++; return null; }
  // summary = everything the run certifies (counts + truth diff rows), minus
  // the timing figure and the paths written
  const summary = r.stdout.split('\n')
    .filter(l => l.trim() && !l.startsWith('wrote '))
    .map(l => l.replace(/, \d+\.\d+s$/, '')).join('\n') + '\n';
  writeFileSync(join(outDir, `${d.name}.summary`), summary);
  let verdict = `${secs}s`;
  if (refDir) {
    const txtOk = same(`${d.name}.txt`), sumOk = same(`${d.name}.summary`);
    if (txtOk && sumOk) verdict += '  BYTE-IDENTICAL';
    else { verdict += `  DIFFERS (${txtOk ? '' : 'transcript'}${!txtOk && !sumOk ? '+' : ''}${sumOk ? '' : 'summary'})`; fail++; }
  }
  console.log(`${d.name.padEnd(10)} ${summary.split('\n')[0]}  [${verdict}]`);
  return pagesOf(json);
}

/** the site's read of the same pages, held against them and against the kept file */
async function readSite(d, pool) {
  const json = join(work, `${d.name}.site.json`), i = d.args.findIndex(a => a === '--pdf' || a === '--raster');
  const t = Date.now();
  // (no clock has a part in the gate's answer: the reader's own time limit on a page that will not read is off)
  const r = await node('site-read.mjs', [d.args[i], d.args[i + 1], '--sample-ms', '1e12', '--json', json]);
  siteRan++;
  if (r.status !== 0) { console.log(`FAIL  ${d.name} by the site: ${died('reader', r)}`); siteFail++; return; }
  const { text, red, stale } = siteReport(pool, pagesOf(json), KNOWN[d.name], { hashed: !!d.siteOnly }), f = `${d.name}.site`;
  writeFileSync(join(outDir, f), text);
  let verdict = `${((Date.now() - t) / 1000).toFixed(1)}s`, bad = red.length > 0;
  if (refDir && !lacks.length) { if (same(f)) verdict += '  AS KEPT'; else { verdict += '  DIFFERS'; bad = true; } }
  if (red.length) verdict += `  ${red.length} CERTIFIED LINES LOST OR CHANGED`;
  if (bad) siteFail++;
  console.log(`${`${d.name} by the site`.padEnd(10)} ${text.split('\n')[0].replace(/^site +/, '')}  [${verdict}]`);
  for (const x of red.slice(0, 12)) console.log(`      p${x.pno} y${x.y} ${x.kind} ${JSON.stringify(x.text)} now ${JSON.stringify(x.now)}`);
  if (stale.length) console.log(`      site-known.json names lines that are read again: ${stale.join(', ')}`);
}

async function runEntry(d) {
  const gone = missing(d);
  if (gone.length) { console.log(`SKIP  ${d.name.padEnd(10)} missing ${gone.join(', ')}`); skip++; return; }
  if (d.synth) cacheDoc(d.needs[0]);              // decodes the committed page images once
  const pool = d.siteOnly ? [] : await readPool(d);
  if (site && lacks && pool) await readSite(d, pool);
}
const queue = [...RUN];
await Promise.all(Array.from({ length: jobs }, async () => { while (queue.length) await runEntry(queue.shift()); }));
const POOLS_RUN = RUN.filter(d => !d.siteOnly).length;
console.log(`\ngate: ${ran - fail}/${POOLS_RUN} ok` + (siteRan ? `, by the site ${siteRan - siteFail}/${RUN.length} ok` : '') + (skip ? `, ${skip} SKIPPED (see above)` : '') +
  `, ${((Date.now() - t0) / 1000).toFixed(0)}s total` + (refDir ? ` (vs ${refDir})` : ''));
process.exit(fail || siteFail ? 1 : 0);
