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
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { POOLS, SETS, poolSetNames } from './glyph-registry.mjs';
import { corpusPdf } from './pdfs.mjs';
import { cacheDoc } from './rasterize-mupdf.mjs';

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
];

let outDir = join(REPO, 'gate-out'), refDir = null, refGiven = false, only = null;
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i], next = () => process.argv[++i];
  if (a === '--out') outDir = resolve(process.cwd(), next());
  else if (a === '--ref') { refGiven = true; const v = next(); refDir = v === 'none' ? null : resolve(process.cwd(), v); }
  else if (a === '--only') only = next().split(',');
  else { console.error(`unknown arg ${a}`); process.exit(2); }
}
const RUN = only ? DOCS.filter(d => only.some(p => d.name.startsWith(p))) : DOCS;
if (!refGiven && existsSync(join(REPO, 'fixtures', 'gate-ref'))) refDir = join(REPO, 'fixtures', 'gate-ref');
mkdirSync(outDir, { recursive: true });

// missing pieces, named precisely — a set name means "run glyph-sets --plan",
// a fixture path means "you do not have this document"
const npzFor = name => SETS.find(([n]) => n === name)?.[1];
function missing(d) {
  const out = d.needs.filter(f => !existsSync(f)).map(f => f.slice(REPO.length + 1).replace(/\\/g, '/'));
  for (const s of new Set(poolSetNames({ glyphs: d.sets })))
    if (!npzFor(s) || !existsSync(join(REPO, 'assets', 'fonts', npzFor(s)))) out.push(`set:${s}`);
  return out;
}

let fail = 0, skip = 0, ran = 0;
const t0 = Date.now();
for (const d of RUN) {
  const gone = missing(d);
  if (gone.length) {
    console.log(`SKIP  ${d.name.padEnd(10)} missing ${gone.join(', ')}`);
    skip++; continue;
  }
  if (d.synth) cacheDoc(d.needs[0]);              // decodes the committed page images once
  const outTxt = join(outDir, `${d.name}.txt`);
  const t = Date.now();
  const r = spawnSync(process.execPath, [join(REPO, 'tools', 'blind-read.mjs'), ...d.args, '--out', outTxt],
    { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const secs = ((Date.now() - t) / 1000).toFixed(1);
  ran++;
  if (r.status !== 0) {
    console.log(`FAIL  ${d.name}: reader exited ${r.status}\n${(r.stderr || '').slice(-2000)}`);
    fail++; continue;
  }
  // summary = everything the run certifies (counts + truth diff rows), minus
  // the timing figure and the transcript path
  const summary = r.stdout.split('\n')
    .filter(l => l.trim() && !l.startsWith('wrote '))
    .map(l => l.replace(/, \d+\.\d+s$/, '')).join('\n') + '\n';
  writeFileSync(join(outDir, `${d.name}.summary`), summary);
  let verdict = `${secs}s`;
  if (refDir) {
    const same = (f) => existsSync(join(refDir, f)) &&
      readFileSync(join(outDir, f), 'utf8') === readFileSync(join(refDir, f), 'utf8');
    const txtOk = same(`${d.name}.txt`), sumOk = same(`${d.name}.summary`);
    if (txtOk && sumOk) verdict += '  BYTE-IDENTICAL';
    else { verdict += `  DIFFERS (${txtOk ? '' : 'transcript'}${!txtOk && !sumOk ? '+' : ''}${sumOk ? '' : 'summary'})`; fail++; }
  }
  console.log(`${d.name.padEnd(10)} ${summary.split('\n')[0]}  [${verdict}]`);
}
console.log(`\ngate: ${ran - fail}/${RUN.length} ok` + (skip ? `, ${skip} SKIPPED (see above)` : '') +
  `, ${((Date.now() - t0) / 1000).toFixed(0)}s total` + (refDir ? ` (vs ${refDir})` : ''));
process.exit(fail ? 1 : 0);
