// Read the pages in a base64 plan in parallel and record which lines pass the
// certification checks.
//
//   node tools/b64/read.mjs --plan <plan.json> --out <run dir> [--workers N] [--chunk 6]
//
// plan.json — one entry per document:
//   { id, path, pool: '<POOLS name>' | glyphs: 'a+b,c', tol, palette, pages: 'all' | '3-24,30' }
// A pool is a certified family read command (tools/glyph-registry.mjs POOLS);
// `glyphs` names sets directly where no pool exists (dejavuserif786law).
//
// Every document's pages are decoded ONCE into the raster cache (rasterize-
// mupdf cacheDoc), then cut into chunks of pages that the pool spreads over
// every worker (tools/b64/job-pages.mjs) — a 2,427-page attachment is read by
// all of them at once instead of by one for an hour. The run directory is a
// bulk run directory (tools/bulk/sink.mjs: part-*.jsonl, done.tsv; resumable,
// kill it whenever you like), one record per chunk; tools/b64/decode.mjs
// turns it into files.
//
// Machine discipline is the bulk runner's (tools/bulk.mjs): a kernel memory
// cap via a systemd scope, niced workers, a per-worker RSS ceiling, a brake on
// low memory, one version of the code per run.
import { closeSync, existsSync, openSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { availableParallelism, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPool } from '../bulk/pool.mjs';
import { openSink } from '../bulk/sink.mjs';
import { POOLS } from '../glyph-registry.mjs';
import { cacheDoc } from '../rasterize-mupdf.mjs';
import { cacheDirFor } from '../raster-cache.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const JOB = join(HERE, 'job-pages.mjs');

const argv = process.argv.slice(2);
const o = { plan: null, out: null, workers: Math.max(1, availableParallelism() - 4), chunk: 6, nice: 10, maxRssMB: 1500,
  minFreeGB: 4, capGB: Math.max(2, Math.floor(totalmem() / 2 ** 31)) };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i], next = () => argv[++i];
  if (a === '--plan') o.plan = resolve(next());
  else if (a === '--out') o.out = resolve(next());
  else if (a === '--workers') o.workers = +next();
  else if (a === '--chunk') o.chunk = +next();
  else if (a === '--nice') o.nice = +next();
  else if (a === '--max-rss-mb') o.maxRssMB = +next();
  else if (a === '--min-free-gb') o.minFreeGB = +next();
  else if (a === '--cap-gb') o.capGB = +next();
  else { console.error(`unknown arg ${a}`); process.exit(2); }
}
if (!o.plan || !o.out) { console.error('usage: node tools/b64/read.mjs --plan <plan.json> --out <run dir> [--workers N] [--chunk N]'); process.exit(2); }

// the kernel's cap, as tools/bulk.mjs does it: run again inside a scope
if (o.capGB > 0 && !process.env.TOL0_BULK_SCOPED && process.platform === 'linux') {
  const scope = ['--user', '--scope', '--quiet'];
  if (spawnSync('systemd-run', [...scope, '--', 'true'], { stdio: 'ignore' }).status === 0) {
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => {});
    const r = spawnSync('systemd-run', [...scope, '-p', `MemoryMax=${o.capGB}G`, '-p', 'MemorySwapMax=0', '--', process.execPath, ...process.argv.slice(1)],
      { stdio: 'inherit', env: { ...process.env, TOL0_BULK_SCOPED: '1' } });
    process.exit(r.status ?? 1);
  }
}

function pageList(spec, n) {
  if (!spec || spec === 'all') return Array.from({ length: n }, (_, i) => i + 1);
  const out = [];
  for (const part of String(spec).split(',')) {
    const [a, b] = part.split('-').map(Number);
    for (let p = a; p <= (b || a); p++) if (p >= 1 && p <= n) out.push(p);
  }
  return [...new Set(out)].sort((x, y) => x - y);
}

const plan = JSON.parse(readFileSync(o.plan, 'utf8'));
const sink = openSink(o.out);
const items = [];
for (const d of plan) {
  let spec;
  if (d.pool) {
    const p = POOLS[d.pool]; if (!p) { console.error(`${d.id}: unknown pool ${d.pool}`); process.exit(2); }
    spec = { pool: d.pool, glyphs: p.glyphs.split(','), tol: p.tol ?? 0, palette: !!p.palette };
  } else spec = { glyphs: d.glyphs.split(','), tol: d.tol ?? 0, palette: !!d.palette };
  const t = Date.now();
  const c = cacheDoc(d.path);
  if (c.written) console.error(`${d.id}: ${c.written} pages rasterized (${((Date.now() - t) / 1000).toFixed(0)} s)`);
  const { dir } = cacheDirFor(d.path);
  const pages = pageList(d.pages, c.numPages);
  for (let i = 0; i < pages.length; i += o.chunk) {
    const ch = pages.slice(i, i + o.chunk), name = `${d.id}:${ch[0]}-${ch.at(-1)}`;
    if (!sink.done.has(name)) items.push({ name, id: d.id, dir, pdf: d.path, pages: ch, spec, bytes: 0 });
  }
}

const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex').slice(0, 16);
const guard = [JOB, join(REPO, 'tools', 'bulk', 'worker.mjs'), join(REPO, 'tools', 'read-core.mjs'), join(REPO, 'tools', 'bulk', 'slim.mjs'),
  join(REPO, 'tools', 'glyph-bundle.mjs'), join(REPO, 'engine', 'ocr-engine.js'), join(REPO, 'assets', 'glyphs', 'glyphs.bin')]
  .filter(existsSync).map(path => ({ path, sha: sha(path) }));
sink.logRun({ job: 'b64-read', started: new Date().toISOString(), plan: o.plan, documents: plan.length, chunks: items.length, workers: o.workers,
  versions: { engine: sha(join(REPO, 'engine', 'ocr-engine.js')), job: sha(JOB) } });
console.error(`b64 read: ${plan.length} documents, ${items.length} chunks to go · ${o.workers} workers → ${o.out}`);

const { brief } = await import(JOB);
const errFd = openSync(join(o.out, 'workers.log'), 'a');
let pages = 0, last = 0, stopped = false;
const fmt = s => (s >= 3600 ? `${(s / 3600).toFixed(1)} h` : s >= 60 ? `${(s / 60).toFixed(1)} min` : `${s.toFixed(0)} s`);
const run = runPool({ jobPath: JOB, config: {}, items, workers: o.workers, recycleAfter: 400, guard, stderrFd: errFd,
  timeoutMs: it => 60e3 + 60e3 * it.pages.length, nice: o.nice, maxRssMB: o.maxRssMB, minFreeMB: o.minFreeGB * 1024,
  onResult({ item, status, ms, result, error }) {
    if (result) pages += result.p.length;
    sink.write(item.name, status, ms, result ?? null, result ? brief(result) : [error ?? '']);
  },
  onProgress(t) {
    const now = Date.now(); if (now - last < 1000 && t.done < t.items) return; last = now;
    const el = (now - t.startedAt) / 1000;
    process.stderr.write(`\r  ${t.done}/${t.items} chunks  ${(pages / el).toFixed(1)} pages/s  ETA ${fmt((t.items - t.done) / ((t.done / el) || 1e-9))}` +
      `  · error ${t.error} timeout ${t.timeout} crash ${t.crash}   `);
  } });
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { stopped = true; run.abort(); });
let tot;
try { tot = await run; }
catch (e) { await sink.close(); closeSync(errFd); console.error(`\nstopped${stopped ? '' : ': ' + e.message} — the same command resumes`); process.exit(stopped ? 130 : 2); }
await sink.close(); closeSync(errFd);
console.log(`\nb64 read: ${tot.ok} ok, ${tot.error} error, ${tot.timeout} timeout, ${tot.crash} crash — ${pages} pages in ${fmt((Date.now() - tot.startedAt) / 1000)}`);
process.exit(tot.error || tot.timeout || tot.crash ? 1 : 0);
