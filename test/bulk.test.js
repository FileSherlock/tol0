// bulk.test.js — the corpus runner (tools/bulk/): a pool that settles every
// document exactly once whatever a worker does, an output that survives being
// killed, a slim encoding that loses nothing, and — where a gate document is
// on this machine — a bulk read that IS blind-read's read.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');

const REPO = join(__dirname, '..');
const tmp = () => mkdtempSync(join(tmpdir(), 'tol0-bulk-'));

// a job that does what the corpus does to a reader: answers, throws, never comes back, dies
const TOY = `
let started = 0;
export const init = () => { started++; return { started }; };
export async function run(item) {
  if (item.name.startsWith('hang')) for (;;) {}
  if (item.name.startsWith('crash')) process.exit(3);
  if (item.name.startsWith('throw')) throw new Error('cannot read ' + item.name);
  return { name: item.name, pid: process.pid, started };
}`;

test('pool: every document is settled exactly once — answered, thrown, timed out or crashed — and what was only queued behind a dead worker is still read', async () => {
  const { runPool } = await import('../tools/bulk/pool.mjs');
  const dir = tmp(), jobPath = join(dir, 'toy.mjs');
  writeFileSync(jobPath, TOY);
  const names = ['a', 'b', 'hang1', 'c', 'd', 'crash1', 'e', 'throw1', 'f', 'g', 'h', 'i'];
  const seen = new Map();
  const tot = await runPool({ jobPath, items: names.map(name => ({ name })), workers: 2, prefetch: 4, timeoutMs: 700,
    onResult: r => { assert.ok(!seen.has(r.item.name), `${r.item.name} settled twice`); seen.set(r.item.name, r); } });
  assert.strictEqual(seen.size, names.length);
  assert.strictEqual(seen.get('hang1').status, 'timeout');
  assert.strictEqual(seen.get('crash1').status, 'crash');
  assert.strictEqual(seen.get('throw1').status, 'error');
  assert.match(seen.get('throw1').error, /cannot read throw1/);
  for (const n of names.filter(n => /^[a-i]$/.test(n))) assert.strictEqual(seen.get(n).status, 'ok', n);
  assert.deepStrictEqual([tot.ok, tot.error, tot.timeout, tot.crash, tot.respawns], [9, 1, 1, 1, 2]);
  // persistent: a worker starts its job once, however many documents it takes
  for (const r of seen.values()) if (r.status === 'ok') assert.strictEqual(r.result.started, 1);
  rmSync(dir, { recursive: true });
});

// a process whose heap is spent fails everything after it, fast; one that grows is a leak
const SPENT = `
let n = 0;
export const poisoned = e => /malloc/.test(e.message);
export async function run(item) {
  n++;
  if (item.name === 'always') throw new Error('malloc (9 bytes) failed');
  if (n > 2) throw new Error('malloc (66000 bytes) failed');       // this process is done for after two documents
  return { name: item.name, pid: process.pid };
}`;

test('pool: a spent worker is replaced at once and its document read by a fresh one — once', async () => {
  const { runPool } = await import('../tools/bulk/pool.mjs');
  const dir = tmp(), jobPath = join(dir, 'spent.mjs');
  writeFileSync(jobPath, SPENT);
  const names = [...'abcdefghij', 'always'];
  const seen = new Map();
  const tot = await runPool({ jobPath, items: names.map(name => ({ name })), workers: 1, prefetch: 3,
    onResult: r => { assert.ok(!seen.has(r.item.name)); seen.set(r.item.name, r); } });
  for (const n of 'abcdefghij') assert.strictEqual(seen.get(n).status, 'ok', `${n} was read, by a fresh worker if need be`);
  assert.strictEqual(seen.get('always').status, 'error', 'a document that spends every worker is an error after one retry');
  assert.strictEqual(tot.error, 1);
  assert.ok(tot.poisoned >= 5, 'two documents a worker, then a new one');
  assert.strictEqual(new Set([...seen.values()].filter(r => r.result).map(r => r.result.pid)).size, 5);
  rmSync(dir, { recursive: true });
});

test('pool: a worker over its memory ceiling is replaced, its answer kept; a changed file stops the run; workers die with the coordinator', async () => {
  const { runPool } = await import('../tools/bulk/pool.mjs');
  const dir = tmp(), jobPath = join(dir, 'toy.mjs');
  writeFileSync(jobPath, TOY);
  const pids = new Set();
  const tot = await runPool({ jobPath, items: Array.from({ length: 6 }, (_, i) => ({ name: 'n' + i })), workers: 1, maxRssMB: 1,
    onResult: r => { assert.strictEqual(r.status, 'ok'); pids.add(r.result.pid); } });
  assert.deepStrictEqual([tot.ok, tot.fat, pids.size], [6, 6, 6], 'every document answered, every answer from a new process');
  // one version per run
  await assert.rejects(runPool({ jobPath, items: [{ name: 'a' }], workers: 1, guard: [{ path: jobPath, sha: '0000' }] }), /changed since this run started/);
  // orphans: kill a coordinator mid-run, its workers must not outlive it
  const script = join(dir, 'coord.mjs');
  writeFileSync(script, `import { runPool } from ${JSON.stringify(pathToFileURL(join(REPO, 'tools', 'bulk', 'pool.mjs')).href)};
    runPool({ jobPath: ${JSON.stringify(jobPath)}, items: [{ name: 'hang-forever' }], workers: 2, timeoutMs: 600000 });
    setTimeout(() => process.exit(0), 600000);`);
  const { spawn } = require('node:child_process');
  const coord = spawn(process.execPath, [script], { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 1500));
  const children = process.platform === 'win32'
    ? execFileSync('powershell.exe', ['-NoProfile', '-Command',
      `(Get-CimInstance Win32_Process -Filter "ParentProcessId = ${coord.pid}").ProcessId`], { encoding: 'utf8' })
    : execFileSync('pgrep', ['-P', String(coord.pid)], { encoding: 'utf8' });
  const workers = children.trim().split(/\s+/).filter(Boolean);
  assert.ok(workers.length >= 1, 'the coordinator forked workers');
  coord.kill('SIGKILL');
  await new Promise(r => setTimeout(r, 1500));
  // the hanging one cannot hear the disconnect (it never yields) — that is what the timeout is for in a live run; the idle one must be gone
  const alive = workers.filter(pid => { try { process.kill(+pid, 0); return true; } catch { return false; } });
  for (const pid of alive) process.kill(+pid, 'SIGKILL');
  assert.ok(alive.length <= 1, `idle workers exit with their coordinator (left: ${alive.length})`);
  rmSync(dir, { recursive: true });
});

test('pool: huge documents are read one at a time, each alone in a worker that is then replaced — beside the rest, not after it', async () => {
  const { runPool } = await import('../tools/bulk/pool.mjs');
  const dir = tmp(), jobPath = join(dir, 'lane.mjs');
  writeFileSync(jobPath, `export async function run(item) { const t0 = Date.now(); await new Promise(r => setTimeout(r, item.big ? 300 : 45)); return { name: item.name, pid: process.pid, t0, t1: Date.now() }; }`);
  const items = Array.from({ length: 60 }, (_, i) => ({ name: 'n' + i, big: i % 20 === 5 }));      // three big ones among sixty
  const res = [];
  const tot = await runPool({ jobPath, items, workers: 3, prefetch: 4, onResult: r => res.push({ ...r.result, big: r.item.big, at: res.length }) });
  assert.deepStrictEqual([tot.ok, tot.big], [60, 3]);
  const big = res.filter(r => r.big), small = res.filter(r => !r.big);
  for (const b of big) {
    assert.ok(!small.some(s => s.pid === b.pid && s.t0 >= b.t0), 'nothing is read by that worker after a big document');
    assert.ok(!big.some(o => o !== b && o.t0 < b.t1 && b.t0 < o.t1), 'never two big documents at once');
    assert.ok(small.some(s => s.t0 < b.t1 && b.t0 < s.t1), 'the rest goes on beside it');
  }
  assert.ok(big[0].at < 40, 'the lane starts early, it is not a tail');
  rmSync(dir, { recursive: true });
});

test('pool: a worker is replaced after recycleAfter documents', async () => {
  const { runPool } = await import('../tools/bulk/pool.mjs');
  const dir = tmp(), jobPath = join(dir, 'toy.mjs');
  writeFileSync(jobPath, TOY);
  const pids = new Set();
  const tot = await runPool({ jobPath, items: Array.from({ length: 10 }, (_, i) => ({ name: 'n' + i })), workers: 1, recycleAfter: 3,
    onResult: r => pids.add(r.result.pid) });
  assert.strictEqual(tot.ok, 10);
  assert.strictEqual(pids.size, 4, '3 + 3 + 3 + 1');
  assert.strictEqual(tot.respawns, 0, 'a recycled worker is not a crash');
  rmSync(dir, { recursive: true });
});

test('pool: workers that all die while they load stop the run, loudly', async () => {
  const { runPool } = await import('../tools/bulk/pool.mjs');
  const dir = tmp(), jobPath = join(dir, 'gone.mjs');
  writeFileSync(jobPath, 'process.exit(3);');
  await assert.rejects(runPool({ jobPath, items: Array.from({ length: 4 }, (_, i) => ({ name: 'n' + i })), workers: 2 }), /5 workers in a row ended before they were ready/);
  rmSync(dir, { recursive: true });
});

test('pool: a worker that is gone when it is told to go does not end the run', async () => {
  // over its ceiling it leaves by itself after its answer, and a huge document's worker is told to go: `write EPIPE`
  const { runPool } = await import('../tools/bulk/pool.mjs');
  const dir = tmp(), jobPath = join(dir, 'toy.mjs');
  writeFileSync(jobPath, TOY);
  const wait = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const tot = await runPool({ jobPath, items: Array.from({ length: 3 }, (_, i) => ({ name: 'n' + i, big: true })), workers: 1, maxRssMB: 1, onResult: () => wait(300) });
  assert.deepStrictEqual([tot.ok, tot.crash], [3, 0]);
  rmSync(dir, { recursive: true });
});

test('a page is blank only if there is nothing on it: gray text is read', async () => {
  const { classOf } = await import('../tools/bulk/classify.mjs'), page = more => ({ n: 1, img: [816, 1056], bg: 255, white: 0.98, levels: 40, ink: [30, 30, 700, 900], ...more });
  assert.strictEqual(classOf(page()), 'rendered');
  assert.strictEqual(classOf(page({ ink: null })), 'rendered', '16 lines in #808080, none of it darker than 128 (EFTA00758293 p3)');
  assert.strictEqual(classOf(page({ ink: null, white: 1, levels: 2 })), 'rendered', 'a share rounded to 1 hides 500 pixels');
  assert.strictEqual(classOf(page({ ink: null, white: 1, levels: 1 })), 'blank');
});

test('sink: parts rotate and gzip, the index is the resume list, the last record of a name wins', async () => {
  const { openSink, readRecords } = await import('../tools/bulk/sink.mjs');
  const dir = tmp();
  let s = openSink(dir, { partBytes: 200 });
  for (let i = 0; i < 6; i++) s.write('d' + i, 'ok', 5, { name: 'd' + i, v: 'x'.repeat(60), run: 1 }, [1]);
  s.write('bad', 'timeout', 700, null, ['']);
  await s.close();
  assert.ok(readdirSync(dir).some(f => f.endsWith('.jsonl.gz')), 'a closed part is gzipped');
  // killed after the record, before its index row: the document is read again
  s = openSink(dir, { partBytes: 200 });
  assert.deepStrictEqual([...s.done.keys()].sort(), ['bad', 'd0', 'd1', 'd2', 'd3', 'd4', 'd5']);
  assert.strictEqual(s.done.get('bad'), 'timeout', 'a timed-out document is done too — not retried forever');
  s.write('d2', 'ok', 5, { name: 'd2', v: 'again', run: 2 }, [1]);
  await s.close();
  const recs = readRecords(dir);
  assert.strictEqual(recs.size, 6);
  assert.strictEqual(recs.get('d2').run, 2);
  rmSync(dir, { recursive: true });
});

test('slim: a page comes back exactly — keys, order, pens, clips — and what does not fit the mould is left alone', async () => {
  const { slimPage, expandPage } = await import('../tools/bulk/slim.mjs');
  const page = { pno: 3, spaceAdv: 7.75, objects: [{ y0: 1, y1: 2, x0: 3, x1: 4, type: 'box' }], lines: [
    { baseline: 68, phy: 0, font: 'timesbd16', text: 'From: fi', fails: 0, failCols: [], boxes: [[128, 315]], oddGaps: 0,
      boxFrags: [125], glyphs: [['F', 76.75], ['r', 86.5], ['o', 93.25, 3], ['m', 101], ['ﬁ', 120.5]] },
    { top: 90, text: '', unread: true, colour: true },
    { top: 95, fragOnly: true },
    { baseline: 120, phy: 0.5, font: 'x', text: 'a', fails: 1, failCols: [[5, 9]], boxes: [], oddGaps: 0, glyphs: [['a', 10.1], ['b', 12]] },   // off the lattice
    { baseline: 140, phy: 0, font: 'x', text: '', fails: 0, failCols: [], boxes: [], oddGaps: 0, glyphs: [] },
  ] };
  const slim = slimPage(page);
  assert.ok(slim.lines[0].g === 'Fromﬁ' && !slim.lines[0].glyphs, 'a lattice line is slimmed');
  assert.deepStrictEqual(slim.lines[0].c, { 2: 3 });
  assert.ok(slim.lines[3].glyphs, 'a pen off the ¼-px lattice keeps its glyphs');
  assert.strictEqual(JSON.stringify(expandPage(JSON.parse(JSON.stringify(slim)))), JSON.stringify(page));
  assert.ok(JSON.stringify(slim).length < JSON.stringify(page).length);
});

// the shared PDF folder first (tools/pdfs.mjs — the same lookup), else fixtures/corpus
const sharedDoc = join(process.env.PDFS || join(REPO, '..', 'pdfs'), 'EFTA00751637.pdf');
const doc = existsSync(sharedDoc) ? sharedDoc : join(REPO, 'fixtures', 'corpus', 'nimbus791', 'EFTA00751637.pdf');
const bundle = join(REPO, 'assets', 'glyphs', 'glyphs.bin');
test('bulk read IS blind-read: same pages from a persistent worker, no raster cache in between', { skip: !existsSync(doc) || !existsSync(bundle) ? 'needs fixtures/corpus/nimbus791/EFTA00751637.pdf and the bundle' : false }, async () => {
  const { readRecords } = await import('../tools/bulk/sink.mjs');
  const { expandPage } = await import('../tools/bulk/slim.mjs');
  const dir = tmp(), list = join(dir, 'list.txt');
  writeFileSync(list, doc + '\n');
  execFileSync(process.execPath, ['tools/bulk.mjs', 'read', '--list', list, '--out', join(dir, 'run'), '--pool', 'nimbus791', '--workers', '1'], { cwd: REPO, stdio: 'ignore' });
  execFileSync(process.execPath, ['tools/rasterize-mupdf.mjs', '--pdf', doc, '--quiet'], { cwd: REPO, stdio: 'ignore' });
  execFileSync(process.execPath, ['tools/blind-read.mjs', '--pdf', doc, '--all', '--pool', 'nimbus791', '--json', join(dir, 'cli.json')], { cwd: REPO, stdio: 'ignore' });
  const rec = readRecords(join(dir, 'run')).get('EFTA00751637.pdf');
  const cli = JSON.parse(readFileSync(join(dir, 'cli.json'), 'utf8')).pages;
  assert.strictEqual(JSON.stringify(rec.p.map(expandPage)), JSON.stringify(cli));
  assert.strictEqual(rec.tot.fails, 0, 'a gate document with 0 □');
  assert.strictEqual(rec.tot.clean, rec.tot.lines);
  assert.strictEqual(rec.tot.strict, rec.p.flatMap(P => P.lines).filter(L => L.baseline !== undefined && !L.fails && !L.residual).length, 'certified lines are counted apart from those merely without a □');
  // the ladder on a page the first rung reads whole: the same lines, and the record says which rung
  execFileSync(process.execPath, ['tools/bulk.mjs', 'read', '--list', list, '--out', join(dir, 'ladder'), '--glyphs', 'nimbus791', '--ladder', 'tol0', '--workers', '1', '--cap-gb', '0'], { cwd: REPO, stdio: 'ignore' });
  const lad = readRecords(join(dir, 'ladder')).get('EFTA00751637.pdf');
  assert.ok(lad.p.every(P => P.pass === '0|0|0'), 'the plain rung reads it; nothing stronger was tried');
  assert.strictEqual(JSON.stringify(lad.p.map(expandPage).map(P => P.lines.map(L => [L.baseline, L.text, L.fails]))),
    JSON.stringify(cli.map(P => P.lines.map(L => [L.baseline, L.text, L.fails]))));
  const again = execFileSync(process.execPath, ['tools/bulk.mjs', 'read', '--list', list, '--out', join(dir, 'run'), '--pool', 'nimbus791', '--workers', '1'], { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.match(again, /read: 0 ok/);
  rmSync(dir, { recursive: true });
});

// ---- the site's read (tools/site-read.mjs) ----
const index = join(REPO, 'assets', 'glyphs', 'lookup', 'manifest.json');
const noLibrary = existsSync(bundle) && existsSync(index) ? false : 'needs the bundle and the lookup index (tools/export-glyphs.mjs, tools/lookup-index.mjs)';

test('the page is what the site makes of its canvas: the mean of the three colours, then the colour law', async () => {
  const { sitePage } = await import('../tools/site-read.mjs'), Blind = require('../engine/blindocr.js');
  const plain = sitePage({ mode: 1, w: 2, h: 1, body: Uint8Array.of(0, 200) });
  assert.ok(plain.gray instanceof Float32Array); assert.deepStrictEqual([...plain.gray], [0, 200]);
  const w = 6, h = 6, body = new Uint8Array(3 * w * h).fill(255); body.set([10, 20, 40], 3 * 14);
  const rgba = new Uint8ClampedArray(4 * w * h).fill(255); rgba.set([10, 20, 40], 4 * 14);
  const gray = new Float32Array(w * h).fill(255); gray[14] = 70 / 3;
  assert.deepStrictEqual(sitePage({ mode: 4, w, h, body }), Blind.whitenColored({ w, h, gray }, rgba));
  assert.throws(() => sitePage({ mode: 3, w: 1, h: 1, body }), /rasterize it again/);
});

test('bulk read --reader site IS site-read: every line says how it was read, only exact ones are counted as certified', { skip: noLibrary }, async () => {
  const { readRecords } = await import('../tools/bulk/sink.mjs'), { expandPage } = await import('../tools/bulk/slim.mjs');
  const dir = tmp(), pdf = n => join(REPO, 'synth', 'out', `${n}.pdf`), near = join(REPO, 'fixtures', 'corpus', 'calibri', 'EFTA00038617.pdf');
  const docs = [pdf('shapes'), pdf('memo'), ...(existsSync(near) ? [near] : [])];
  writeFileSync(join(dir, 'list.txt'), docs.join('\n') + '\n');
  const args = ['tools/bulk.mjs', 'read', '--list', join(dir, 'list.txt'), '--out', join(dir, 'run'), '--reader', 'site', '--workers', '1', '--cap-gb', '0'];
  execFileSync(process.execPath, args, { cwd: REPO, stdio: 'ignore' });
  const recs = readRecords(join(dir, 'run')); assert.strictEqual(recs.size, docs.length);
  for (const [name, rec] of recs) {
    execFileSync(process.execPath, ['tools/site-read.mjs', '--pdf', docs.find(d => d.endsWith(name)), '--json', join(dir, 'cli.json')], { cwd: REPO, stdio: 'ignore' });
    assert.strictEqual(JSON.stringify(rec.p.map(expandPage)), JSON.stringify(JSON.parse(readFileSync(join(dir, 'cli.json'), 'utf8')).pages), name);
    const lines = rec.p.flatMap(P => P.lines), read = lines.filter(L => L.baseline !== undefined), whole = read.filter(L => !L.fails && !L.residual);
    assert.ok(read.length && read.every(L => [0, 1, 2].includes(L.tol) && typeof L.quant === 'boolean' && typeof L.union === 'boolean'));
    assert.deepStrictEqual([rec.tot.strict, rec.tot.tolerant], [whole.filter(L => !L.tol).length, whole.filter(L => L.tol).length]);
    for (const P of rec.p) assert.strictEqual(+P.pass.split('|')[0], Math.max(0, ...P.lines.map(L => L.tol ?? 0)), 'the page says the weakest');
    assert.strictEqual(rec.pms.length, rec.pages);
  }
  assert.ok(recs.get('shapes.pdf').tot.strict === 12 && recs.get('shapes.pdf').tot.tolerant === 0);
  if (existsSync(near)) { const { tot } = recs.get('EFTA00038617.pdf'); assert.ok(tot.strict === 0 && tot.tolerant > 30, 'Calibri of another build: read, and not one line of it certified'); }
  assert.match(execFileSync(process.execPath, args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }), /read: 0 ok/);
  // a page over its budget says so and shows nothing
  execFileSync(process.execPath, [...args.map(a => (a === join(dir, 'run') ? join(dir, 'short') : a)), '--page-budget', '0.001'], { cwd: REPO, stdio: 'ignore' });
  assert.deepStrictEqual(readRecords(join(dir, 'short')).get('shapes.pdf').p, [{ pno: 1, budget: true, lines: [] }]);
  rmSync(dir, { recursive: true });
});

test('--reader site has its own fonts and tolerance: what would choose others is refused', () => {
  const { spawnSync } = require('node:child_process'), dir = tmp();
  const run = (cmd, ...more) => { const r = spawnSync(process.execPath, ['tools/bulk.mjs', cmd, '--in', dir, '--out', join(dir, 'run'), '--cap-gb', '0', ...more], { cwd: REPO, encoding: 'utf8' }); return [r.status, r.stderr.trim()]; };
  for (const more of [['--roster', 'app'], ['--ladder', 'tol0'], ['--pool', 'nimbus791'], ['--glyphs', 'times16'], ['--tol', '0'], ['--quant'], ['--palette'], ['--shadow']])
    assert.deepStrictEqual(run('read', '--reader', 'site', ...more), [2, `--reader site reads as the site does: it takes no ${more[0]}`]);
  assert.deepStrictEqual(run('read', '--reader', 'app'), [2, '--reader site']);
  assert.deepStrictEqual(run('inventory', '--reader', 'site'), [2, '--reader goes with read']);
  assert.ok(!existsSync(join(dir, 'run')), 'nothing was started');
  rmSync(dir, { recursive: true });
});

test('the gate on the site: a certified line that is lost, has another letter or other spaces is red until somebody has looked', async () => {
  const { siteReport } = await import('../tools/gate-site.mjs');
  const line = (baseline, text, more = {}) => ({ baseline, phy: 0, font: 'f', text, fails: 0, glyphs: [...text].map((ch, i) => [ch, 10 + 8 * i]).filter(g => g[0] !== ' '), ...more });
  const read = (...lines) => [{ pno: 1, lines }], kinds = (a, b, known) => siteReport(read(...a), read(...b), known).red.map(r => [r.kind, r.y, r.now]);
  const abc = line(100, 'abc');
  // no difference
  assert.deepStrictEqual(kinds([abc], [line(100, 'abc', { tol: 0 })]), []);
  assert.match(siteReport(read(abc), read(abc)).text, /^site  1 lines certified \(3 letters\), 0 at a tolerance, 0 open, 3 letters read\npool .*\n1 lines certified alike\n$/);
  assert.deepStrictEqual(kinds([abc], [line(99, 'abc', { phy: 0.5 })]), [], 'half a row up is the same place');
  assert.deepStrictEqual(kinds([line(100, 'ab cd')], [{ ...line(100, 'ab'), }, { ...line(100, 'ab cd'), text: 'cd', glyphs: [['c', 34], ['d', 42]] }]), [], 'one line as two');
  // lost: nothing there, open, whole at a tolerance only
  assert.deepStrictEqual(kinds([abc], []), [['LOST', 100, 'nothing']]);
  assert.deepStrictEqual(kinds([abc], [line(100, 'abc', { tol: 2 })]), [['LOST', 100, '~2 abc']]);
  assert.deepStrictEqual(kinds([abc], [line(100, 'ab', { fails: 1 })]), [['LOST', 100, '□ ab']]);
  assert.deepStrictEqual(kinds([abc], [line(100, 'abc', { residual: 3 })]), [['LOST', 100, '□ abc']]);
  assert.deepStrictEqual(kinds([abc], [line(100, 'ab')]), [['LOST', 100, '= ab']], 'certified without its last letter');
  // changed
  assert.deepStrictEqual(kinds([abc], [line(100, 'abo')]), [['CHANGED', 100, 'abo']]);
  assert.deepStrictEqual(kinds([line(100, 'a b')], [{ ...line(100, 'a b'), text: 'a  b' }]), [['SPACES', 100, 'a  b']]);
  // what the pool did not certify can only be won: it is listed, and not red
  const won = siteReport(read(line(100, 'ab', { fails: 1 }), { top: 200, unread: true, text: '' }), read(abc, line(204, 'xy', { tol: 1 }), { top: 300, unread: true, text: '' }, { top: 400, fragOnly: true }));
  assert.deepStrictEqual(won.red, []);
  assert.deepStrictEqual(won.text.split('\n').slice(3), ['p1 y100\t=\tabc', 'p1 y204\t~1\txy', 'p1 y300\t□\t', '']);
  // a reason somebody wrote down, for this line only
  const kept = siteReport(read(), read(abc), {}, { hashed: true }).text;
  assert.ok(/p1 y100\t=\t3 characters, sha256 [0-9a-f]{16}\n$/.test(kept) && !kept.includes('abc'), kept);
  const seen = siteReport(read(abc, line(200, 'abc')), read(), { 'p1 y100': 'cut by the edge', 'p1 y300': 'gone since' });
  assert.deepStrictEqual([seen.red.map(r => r.y), seen.stale], [[200], ['p1 y300']]);
  assert.match(seen.text, /p1 y100\tLOST\tabc\n\tnow\tnothing\n\tseen\tcut by the edge\n/);
});

test('a letter that is whole at a bar, but that another letter fits as well, is kept as unproven', async () => {
  const { pageResult } = await import('../tools/read-core.mjs'), g = (ch, pen, more) => ({ ch, pen, adv: 8, ...more });
  const L = { set: { name: 'f', sizePx: 16, byPhy: new Map() }, font: 'f', baseline: 20, phy: 0, fails: [], boxes: [], glyphs: [g('a', 10), g('l', 18, { unproven: true }), g('b', 26, { clip: 4, visible: 9, unproven: false })], tol: 0, quant: true, union: false };
  const { json, tot } = pageResult(1, [L], []);
  assert.deepStrictEqual(json.lines[0].barEvidence, [{ index: 1, unproven: true }, { index: 2, visible: 9, unproven: false }]);
  assert.deepStrictEqual([tot.unproven, json.lines[0].tol, json.lines[0].quant, json.lines[0].union], [1, 0, true, false]);
  assert.deepStrictEqual(json.lines[0].glyphs, [['a', 10], ['l', 18], ['b', 26, 4]]);
});
