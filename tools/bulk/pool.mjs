// Reuse worker processes across documents. Loading 22 sets separately
// for each document cost 1.3 s per start in September 2026. A process
// also releases its WebAssembly heap on exit.
//
// Only the coordinator writes results (sink.mjs). On resume, skip names
// the caller reports as done. After a timeout or crash, record the active
// document and requeue work that had not started. If poisoned(error)
// signals an exhausted heap, replace the worker immediately and retry
// the affected document once. Otherwise one worker can fail thousands
// of later documents.
//
// Keep the memory limits and the low-memory pause. If a leak exhausts
// system memory, the kernel can kill the user's desktop session.
//
// Replace workers after `recycleAfter` documents or above `maxRssMB`
// (default 1000). Pause new work below `minFreeMB` (default 4096).
// Process large files one at a time and retire the worker afterwards
// because a 100 MB PDF can leave 600 MB allocated. Workers run at
// `nice` 10 by default and exit with the coordinator.
//
// Check guard hashes whenever a worker starts. A recycled worker loads
// the current files. Stop on a mismatch to avoid mixing versions.
//
// runPool({ jobPath, config, items, workers, prefetch, recycleAfter, timeoutMs,
//           guard, onResult, onProgress, stderrFd }) → totals
//   guard       [{ path, sha }] with SHA-256 prefixes
//   items       [{ name, path, ... }] keyed by name
//   timeoutMs   number or item => number
//   onResult    synchronous callback receiving { item, status, ms, result?, error? }
//               status is ok, error, timeout or crash
// Jobs export init(config) and run(item, config). Results must serialize to JSON.
import { fork } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { availableParallelism, setPriority } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKER = join(dirname(fileURLToPath(import.meta.url)), 'worker.mjs');

export function runPool({ jobPath, config = {}, items, workers = availableParallelism(), prefetch = 4,
  recycleAfter = 2000, timeoutMs = 120000, guard = [], nice = 10, maxRssMB = 1000, minFreeMB = 4096,
  onResult, onProgress, stderrFd = 'ignore' }) {
  const timeoutOf = typeof timeoutMs === 'function' ? timeoutMs : () => timeoutMs;
  const queue = items.filter(it => !it.big).reverse();  // pop() takes them in order
  const bigQueue = items.filter(it => it.big).reverse();
  let bigInFlight = 0, draining = null;                // draining: the worker emptying its window to take the next big one
  const left = () => queue.length + bigQueue.length;
  const tot = { items: items.length, done: 0, ok: 0, error: 0, timeout: 0, crash: 0, respawns: 0, poisoned: 0, fat: 0, big: 0, paused: false, startedAt: Date.now() };
  const live = new Set();
  let finish, failed = null, stillborn = 0;            // workers in a row that ended before they were ready
  const whenDone = new Promise((res, rej) => { finish = () => { clearInterval(nudge); failed ? rej(failed) : res(tot); }; });

  // MemAvailable, not MemFree: what the kernel says it can still give out
  const availableMB = () => { try { return +/MemAvailable:\s+(\d+)/.exec(readFileSync('/proc/meminfo', 'utf8'))[1] / 1024; } catch { return Infinity; } };
  let lastMemCheck = 0, lowMem = false;
  const memoryOk = () => {
    const now = Date.now();
    if (now - lastMemCheck > 500) { lastMemCheck = now; lowMem = availableMB() < minFreeMB; tot.paused = lowMem; }
    return !lowMem;
  };
  const nudge = setInterval(() => { if (memoryOk()) for (const w of live) feed(w); }, 2000);

  const putBack = it => (it.big ? bigQueue : queue).push(it);
  const settle = (item, status, ms, extra) => {
    tot.done++; tot[status]++;
    if (item.big) bigInFlight--;
    try { onResult?.({ item, status, ms, ...extra }); } catch (e) { failed ??= e; }
    onProgress?.(tot);
  };

  function spawn() {
    const child = fork(WORKER, [jobPath], { stdio: ['ignore', 'ignore', stderrFd, 'ipc'], serialization: 'advanced' });
    try { if (nice) setPriority(child.pid, nice); } catch {}
    const w = { child, inflight: [], taken: 0, ready: false, timer: null, startedItemAt: 0, retiring: false, dead: false, timedOut: false };
    live.add(w);
    // What is said to a worker that has just gone (`write EPIPE`: one over its memory ceiling leaves by itself) is lost, and
    // its exit settles what it held. Unheard, the error ended the whole run (EFTA00524160). One that never started has no exit.
    child.on('error', e => {
      if (child.pid !== undefined || w.dead) return;
      failed ??= e; w.dead = true; live.delete(w);
      if (!live.size) finish(); else for (const o of live) retire(o);
    });
    child.on('message', m => {
      if (m.type === 'ready') { w.ready = true; stillborn = 0; feed(w); return; }
      if (m.type === 'fatal') { failed ??= new Error(`job failed to start: ${m.error}`); retire(w); return; }
      if (m.type !== 'done' || w.retiring || !w.inflight.length) return;   // a worker on its way out has nothing left to say
      const item = w.inflight.shift();
      const ms = Date.now() - w.startedItemAt;
      if (m.poisoned) {
        // the process is spent: what it was handed goes back, it goes away
        tot.poisoned++;
        for (const it of w.inflight.reverse()) putBack(it);
        w.inflight = [];
        if (item.retried) settle(item, 'error', ms, { error: m.error });
        else { item.retried = true; if (item.big) bigInFlight--; putBack(item); }
        retire(w);
        return;
      }
      arm(w);
      settle(item, m.ok ? 'ok' : 'error', ms, m.ok ? { result: m.result } : { error: m.error });
      if (failed) { for (const o of live) retire(o); return; }   // the sink refused a result: stop, loudly
      if (item.big) { tot.big++; retire(w); return; }    // its heap has grown for good: give the memory back
      if (m.fat) {                                       // over its memory ceiling: what it holds goes back
        tot.fat++;
        for (const it of w.inflight.reverse()) putBack(it);
        w.inflight = []; retire(w); return;
      }
      if (w.taken >= recycleAfter && !w.inflight.length) { retire(w); return; }
      feed(w);
    });
    child.on('exit', () => {
      if (w.dead) return;
      w.dead = true; clearTimeout(w.timer); live.delete(w);
      if (draining === w) draining = null;
      if (!w.retiring) {
        // it died on the document at the head; the rest had only been handed over
        const [head, ...rest] = w.inflight;
        if (head) settle(head, w.timedOut ? 'timeout' : 'crash', Date.now() - w.startedItemAt);
        for (const it of rest.reverse()) putBack(it);
        tot.respawns++;
        // one after the other dies while it loads (memory, a job that exits): new ones would be started for ever
        if (!w.ready && ++stillborn > 2 * workers) failed ??= new Error(`${stillborn} workers in a row ended before they were ready`);
      }
      w.inflight = [];
      if (failed) { for (const o of live) retire(o); if (!live.size) finish(); return; }
      if (left()) { spawn(); for (const o of live) feed(o); }
      else if (!live.size) finish();
    });
    child.send({ type: 'init', config, guard, maxRssMB });
  }

  // the clock runs for the document at the head of a worker's window
  function arm(w) {
    clearTimeout(w.timer);
    if (!w.inflight.length) return;
    w.startedItemAt = Date.now();
    w.timer = setTimeout(() => { w.timedOut = true; w.child.kill('SIGKILL'); }, timeoutOf(w.inflight[0]));
  }

  function feed(w) {
    if (!w.ready || w.retiring || w.dead) return;
    const wasIdle = !w.inflight.length;
    // a huge document: one in the whole pool, alone in an idle worker. Windows
    // are topped up after every answer, so no worker is ever idle by chance:
    // ONE is told to drain — it takes nothing more until it is empty, then the
    // big one — and the lane runs beside the rest, not as a tail after it.
    if (bigQueue.length && !bigInFlight && (!draining || draining === w) && w.taken < recycleAfter) {
      draining = w;
      if (!wasIdle || !memoryOk()) return;
      draining = null;
      const item = bigQueue.pop();
      bigInFlight++; w.inflight.push(item); w.taken++;
      w.child.send({ type: 'run', item });
      arm(w); return;
    }
    if (w.inflight[0]?.big) return;                       // it has its hands full
    while (w.inflight.length < prefetch && queue.length && w.taken < recycleAfter && memoryOk()) {
      const item = queue.pop();
      w.inflight.push(item); w.taken++;
      w.child.send({ type: 'run', item });
    }
    if (wasIdle) arm(w);
    if (!w.inflight.length && !(left() && (lowMem || !queue.length))) retire(w);   // nothing left for it (a paused worker, or one waiting for the big lane, stays)
  }

  function retire(w) {
    if (w.retiring || w.dead) return;
    w.retiring = true; clearTimeout(w.timer);
    if (draining === w) draining = null;
    try { w.child.send({ type: 'exit' }); } catch {}
    setTimeout(() => { if (!w.dead) w.child.kill('SIGKILL'); }, 5000).unref();
  }

  whenDone.abort = () => { failed ??= new Error('stopped'); queue.length = 0; bigQueue.length = 0; for (const w of live) { w.retiring = true; w.child.kill('SIGKILL'); } if (!live.size) finish(); };
  if (!left()) { finish(); return whenDone; }
  for (let i = 0, n = Math.max(1, Math.min(workers, left())); i < n; i++) spawn();
  return whenDone;
}
