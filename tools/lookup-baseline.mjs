// Save the v1 readers' results on the evaluation pages for later comparisons.
//
//   node tools/lookup-baseline.mjs                      read, write docs/lookup/baseline.json
//   node tools/lookup-baseline.mjs --checks <dir>       …and record the logs of the repo's own checks
//                                                       (<dir>/<name>.log, <dir>/summary.txt)
//   node tools/lookup-baseline.mjs --verify             read again, compare with the saved report; exit 1 on a difference
//   --only a,b     pages whose id starts so            --jobs N   processes (default 6)
//
// Every page of tools/lookup/pages.mjs goes through the four v1 readers of
// tools/lookup/readers.mjs: all sets, the certified pool, the app's automatic
// reader, the bulk runner's. The committed report holds counts and hashes only;
// the lines themselves (corpus text) go to gate-out/lookup/baseline.full.json,
// which git ignores.
import { execFileSync, fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SETS } from './glyph-registry.mjs';
import { BUNDLE_PATH, readBundle } from './glyph-bundle.mjs';
import { PAGES, missing } from './lookup/pages.mjs';
import { V1, certified, rosterHere } from './lookup/readers.mjs';
import { digest, records, score } from './lookup/compare.mjs';

const HERE = dirname(fileURLToPath(import.meta.url)), REPO = resolve(HERE, '..');
export const BASELINE = join(REPO, 'docs', 'lookup', 'baseline.json');
export const FULL = join(REPO, 'gate-out', 'lookup', 'baseline.full.json');
const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex').slice(0, 16);

/** what a report rests on: revision (and whether the files had moved on from it), machine, library */
export function provenance() {
  const git = (...a) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8' }).trim();
  const have = readBundle().dir;
  return { revision: git('rev-parse', 'HEAD'), uncommitted: git('status', '--porcelain', '--', 'engine', 'tools') !== '', reader: Object.fromEntries(['ocr-engine', 'blindocr'].map(f => [f + '.js', sha(join(REPO, 'engine', f + '.js'))])),
    node: process.version, cpu: cpus()[0].model, threads: cpus().length, memoryGB: Math.round(totalmem() / 2 ** 30),
    bundle: sha(BUNDLE_PATH), registrySets: SETS.length, setsHere: rosterHere(), setsAbsent: SETS.map(([n]) => n).filter(n => !have.has(n)) };
}

/** one unit of work: one page through one reader */
async function work([id, reader]) {
  const p = PAGES.find(q => q.id === id), r = await V1[reader](p);
  if (!r || r.skipped) return { skipped: r?.skipped ?? 'no certified pool' };
  const recs = records(r.lines);
  return { sum: { sets: r.sets, ...(r.pass ? { pass: r.pass } : {}), ...(r.pool ? { pool: r.pool, tol: r.tol } : {}), ms: Math.round(r.ms), ...score(recs), hash: digest(recs) }, recs };
}

/** run units over a few processes, the slow ones (all sets on unread text) first */
export function spread(file, units, jobs, onDone) {
  return new Promise((ok, no) => {
    const out = new Map(), queue = [...units]; let live = 0;
    const start = () => {
      const c = fork(file, ['--worker'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }); live++;
      const give = () => { const u = queue.shift(); if (u) c.send(u); else c.disconnect(); };
      c.on('message', m => { if (m.ready) return give(); if (m.error) { no(new Error(`${m.unit}: ${m.error}`)); c.kill(); return; } out.set(m.unit.join('|'), m.result); onDone?.(m.unit, m.result); give(); });
      c.on('exit', () => { if (!--live) ok(out); });
      c.on('error', no);
    };
    for (let i = 0; i < Math.min(jobs, queue.length); i++) start();
  });
}
export function serve(fn) {
  process.on('message', async unit => { try { process.send({ unit, result: await fn(unit) }); } catch (e) { process.send({ unit, error: String(e?.stack || e) }); } });
  process.send({ ready: true });
}

async function main() {
  const argv = process.argv.slice(2), opt = n => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1]; };
  const verify = argv.includes('--verify'), only = opt('--only')?.split(','), jobs = +(opt('--jobs') ?? 6);
  const pages = PAGES.filter(p => !only || only.some(o => p.id.startsWith(o)));
  const gone = pages.map(p => [p.id, missing(p)]).filter(([, m]) => m), here = pages.filter(p => !missing(p));
  for (const [id, m] of gone) console.log(`SKIP  ${id}: ${m}`);
  const units = ['all', 'app', 'bulk', 'pool'].flatMap(r => here.map(p => [p.id, r]));
  const got = await spread(fileURLToPath(import.meta.url), units, jobs);
  const full = {}, report = { report: 'v1 baseline', made: new Date().toISOString(), ...provenance(), processes: jobs, checks: null, skipped: gone.map(([id, why]) => ({ page: id, why })), pages: {} };
  const checks = opt('--checks');
  if (checks) {
    report.checks = readFileSync(join(checks, 'summary.txt'), 'utf8').trim().split('\n').map(l => { const [, name, code, s] = /^(\S+) exit (\d+) ([\d.]+)s$/.exec(l); return { name, exit: +code, seconds: Math.round(+s * 10) / 10 }; });
    const gate = readFileSync(join(checks, 'gate.log'), 'utf8').split('\n');
    report.gate = gate.filter(l => /\[|^SKIP|^gate:/.test(l)).map(l => l.trim());
  }
  for (const p of here) {
    const row = report.pages[p.id] = {}; full[p.id] = {};
    for (const r of Object.keys(V1)) { const g = got.get(`${p.id}|${r}`); row[r] = g.skipped ? { skipped: g.skipped } : g.sum; if (g.recs) full[p.id][r] = g.recs; }
    const s = r => (row[r].skipped ? '—' : `${row[r].glyphs} glyphs ${row[r].fails} □ ${row[r].ms} ms`);
    console.log(`${p.id.padEnd(18)} all ${s('all').padEnd(30)} pool ${(certified(p)?.name ?? '').padEnd(12)} ${s('pool').padEnd(29)} app ${s('app').padEnd(30)} bulk ${s('bulk')}`);
  }
  if (verify) {
    const was = JSON.parse(readFileSync(BASELINE, 'utf8')); let bad = 0;
    for (const [id, row] of Object.entries(report.pages)) for (const r of Object.keys(row)) {
      const a = was.pages[id]?.[r], b = row[r];
      if (JSON.stringify(a?.hash) !== JSON.stringify(b.hash)) { bad++; console.log(`DIFFERS  ${id} ${r}`); }
    }
    console.log(bad ? `${bad} reads differ from the saved baseline` : `every read is the saved baseline's (${here.length} pages, ${gone.length} skipped)`);
    process.exit(bad ? 1 : 0);
  }
  mkdirSync(dirname(BASELINE), { recursive: true }); mkdirSync(dirname(FULL), { recursive: true });
  if (!only) writeFileSync(BASELINE, JSON.stringify(report, null, 1) + '\n');
  writeFileSync(only ? FULL.replace('.json', '.partial.json') : FULL, JSON.stringify(full));
  console.log(only ? '(--only: the saved report is untouched)' : `wrote ${BASELINE}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--worker')) serve(work); else await main();
}
