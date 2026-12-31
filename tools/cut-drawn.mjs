// How well are cut letters read in fonts and sizes the archive seldom shows?
//
// Draw pages of plain sentences with the glyph sets of the library, one set a page.
// Paint the five kinds of bars of cut-bench.mjs and score with its functions.
//
//   node tools/cut-drawn.mjs [--sets arial16,verdana16] [--pages 2] [--seed 1] [--given]
//        [--space 1] [--workers 3] [--out <dir>] [--cache <dir>]
//
// The page is read from its pixels, as the site reads it. With --given the letters no
// bar touches are taken as read: this shows readCuts alone. --space multiplies the
// width of the spaces (justified text). Sets without letters (signs only) are left out.
// Drawn text has the exact advances of its font, no kerning, one font a page and only
// letters the set has: it says what a font and a size cost, not what a document holds.
import { createHash } from 'node:crypto';
import { fork } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Engine from '../engine/ocr-engine.js';
import Cuts from '../engine/cuts.js';
import Render from '../engine/render.js';
import { KINDS, barFor, byFont, engineKey, grade, keptRead, paint, report, rngOf } from './cut-bench.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TEXT = `The old clock in the hall struck nine as Maria closed the heavy door behind her.
Please bring 14 boxes of paper, 3 lamps and a wide blue folder to Room 206.
Every Friday the baker sold warm bread, plum cake and small jars of honey.
A quick walk around the lake takes about 45 minutes if the path is dry.
We looked for the missing key under the table, behind the sofa and in every pocket.
Kevin wrote: "The train leaves at 7:35, so do not be late again."
Six young foxes jumped over the wooden fence and vanished into the tall grass.
Her garden has roses, tulips, mint, thyme and one very lazy gray cat.
The price fell from $1,280 to $965 within two weeks (about 25%).
Nobody knew why the lights in the valley went out just before midnight.
Dr. Owen Baxter gave a short talk on rivers, bridges and quiet harbors.
You will find the map on page 87, next to the list of local museums.
In July the village holds a fair with music, games and far too much food.
My uncle fixed the broken radio with a coin, some tape and a lot of patience.
Zoe asked if we could visit the zoo, the quay and the jazz club on Tuesday.
The wind blew hard; still, the little boat reached the island by noon.
Take the second road on the left, then follow the signs to Upper Mill Farm.
It rained for ten days, and the cellar filled with cold brown water.
George Quinn, Lucy Vance and Paul Yates share an office on the fifth floor.
Fresh coffee, a clean desk and an open window make any Monday better.
Which of these four pictures did your brother paint in the winter of 1978?
The committee will vote on item 5 after lunch, not before 1:30 PM.
He filled the bottle, folded the shirt and left without a single word.
Wash the apples, cut them into thin slices and add sugar, salt and butter.
Our bus stops at King Street, North Bridge, Union Square and the Old Fort.
A small library with 12,400 books stands between the school and the park.
They walked home slowly, talking about films, maps, birds and the moon.
The engineer checked each valve twice and wrote the numbers in a red notebook.`.split('\n');
// The width of a space in ems. A glyph set holds none.
const SPACES = [[/^dejavusansmono/, 0.602], [/^cour|^nimbus791/, 0.6], [/^(arial|nimbussans)/, 0.278], [/^calibri/, 0.226], [/^cambria/, 0.22], [/^georgia/, 0.241], [/^verdana/, 0.352], [/^tahoma/, 0.313], [/^segoe/, 0.274], [/^censcbk/, 0.278], [/^dejavuserif/, 0.318], [/./, 0.25]];
const inkRight = r => r.inkC.reduce((a, c) => Math.max(a, c), 0), isText = set => { const has = new Set([...set.byPhy.values()][0].map(r => r.ch)); return [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123456789.,'].every(c => has.has(c)); };

/** a page of text in one set → { rec, lines } as freeLines of cut-bench gives them */
export function drawPage(set, rnd, wider = 1) {
  const w = 816, h = 1056, gray = Buffer.alloc(w * h, 255), s = set.sizePx, phys = [...set.byPhy.keys()], space = wider * s * SPACES.find(([re]) => re.test(set.name))[1], lines = [];
  const phy = phys[Math.floor(rnd() * phys.length)], recs = set.byPhy.get(phy), book = new Map(recs.map(r => [r.ch + Math.round(4 * r.phx), r]));
  const texts = TEXT.map(t => [rnd(), t]).sort((a, b) => a[0] - b[0]).map(t => t[1]);
  for (let y = 60, n = 0; y < h - 50; y += Math.round((1.35 + 0.5 * rnd()) * s), n++) {
    let x = 70 + 3 * rnd(); const letters = [];
    for (const word of texts[n % texts.length].split(' ')) {
      const at = x, own = []; for (const ch of word) { const pen = Render.snapX(x), rec = book.get(ch + Math.round(4 * (pen - Math.floor(pen)))); if (!rec) continue; const gx = Math.floor(pen) + rec.dx; own.push({ ch, pen, adv: rec.adv, src: set.name, rec, x0: gx + rec.inkLeft, x1: gx + inkRight(rec) + 1 }); x += rec.adv; }
      if (x > w - 60) { x = at; break; }
      letters.push(...own); x += space;
    }
    const r = Render.renderLine(set, letters, y, { phy });
    for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) if (r.gray[j * r.w + i] < 255) gray[(r.y0 + j) * w + r.x0 + i] = r.gray[j * r.w + i];
    lines.push({ L: { set, font: set.name, parts: [set.name], baseline: y, phy, top: y - set.maxAsc, bot: y + set.maxDesc, spaceAdv: space, fails: [], objects: [], boxes: [], clean: true, residual: 0, tol: 0 }, letters, recs, sizePx: s, baseline: y });
  }
  return { rec: { mode: 1, w, h, body: gray, palette: null }, lines };
}

/** job { set, nth, seed, kinds, space } → a drawn page with its bars painted: { rec, lines, taken } */
export function barredPage(set, job) {
  const rnd = rngOf(`${job.seed} ${set.name} ${job.nth}`), { rec, lines } = drawPage(set, rnd, job.space), taken = [];
  for (const l of lines) for (let k = 0; k < 6; k++) { const kind = job.kinds[Math.floor(rnd() * job.kinds.length)], bar = barFor(kind, l, rnd); if (bar && !taken.some(t => t.bar.y1 > bar.y0 - 3 && t.bar.y0 < bar.y1 + 3)) { taken.push({ ...l, kind, bar }); break; } }
  for (const t of taken) paint(rec, t.bar);
  return { rec, lines, taken };
}
/** The lines as if every letter that no bar touches had been read */
export function givenLines(lines, taken) {
  const hides = (l, t) => t && l.rec.inkC.some((c, k) => { const x = Math.floor(l.pen) + l.rec.dx + c, y = t.baseline + l.rec.dy + l.rec.inkR[k]; return x < t.bar.x1 && x + 1 > t.bar.x0 && y < t.bar.y1 && y + 1 > t.bar.y0; });
  return lines.map(l => { const t = taken.find(t => t.L === l.L); return { ...l.L, glyphs: l.letters.filter(q => !hides(q, t)).map(({ ch, pen, adv }) => ({ ch, pen, adv })) }; });
}

async function worker() {
  const { openLibrary, sitePage, readSitePage } = await import('./site-read.mjs'), library = openLibrary();
  process.on('message', async job => {
    if (!job) process.exit(0);
    try {
      const { rec, lines, taken } = barredPage(library.setOf(job.set), job);
      const page = sitePage(rec); page._det = Engine.detectObjects(page); let kept;
      if (job.given) kept = { objects: page._det.objects, lines: givenLines(lines, taken) };
      else kept = await keptRead(join(job.cache, job.key, `${job.set}.${createHash('sha256').update(rec.body).digest('hex').slice(0, 12)}.json`), async () => { const t = performance.now(), r = await readSitePage(sitePage(rec), library, { sampleMs: 4000 }); return { ...r, ms: performance.now() - t }; }, n => library.setOf(n));
      const t0 = performance.now(), after = Cuts.readCuts(page, kept.lines, kept.objects, { only: taken.map(t => t.bar), quant: kept.lines.some(L => L.quant) ? page.rgbQuant ?? null : null });
      const boxes = taken.map(t => ({ kind: t.kind, y: t.baseline, line: createHash('sha256').update(t.letters.map(l => l.ch).join('')).digest('hex').slice(0, 10), ...t.bar })), found = lines.filter(l => kept.lines.some(L => L.set && Math.abs(L.baseline - l.baseline) <= 1)).length;
      process.send({ job, ...grade(taken, after.lines), boxes, found: [found, lines.length], ms: [0, Math.round(kept.ms ?? 0), Math.round(performance.now() - t0)] });
    } catch (e) { process.send({ job, error: String(e?.stack ?? e).slice(0, 500), letters: [] }); }
  });
  process.send({ ready: library.bundle.dir ? [...library.bundle.dir.keys()].filter(n => isText(library.setOf(n))) : [] });
}

async function main(argv) {
  const o = { pages: 2, seed: '1', workers: 3, kinds: KINDS, space: 1 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--sets') o.sets = next().split(','); else if (a === '--pages') o.pages = +next(); else if (a === '--seed') o.seed = next(); else if (a === '--given') o.given = true; else if (a === '--space') o.space = +next();
    else if (a === '--kinds') o.kinds = next().split(','); else if (a === '--workers') o.workers = +next(); else if (a === '--out') o.out = resolve(next()); else if (a === '--cache') o.cache = resolve(next()); else throw new Error(`unknown argument ${a}`);
  }
  o.out ??= join(REPO, 'bulk-out', 'cut-drawn', o.seed); o.cache ??= join(REPO, 'bulk-out', 'cut-drawn', 'reads');
  const key = engineKey(), results = [], t0 = Date.now(); let jobs = null, at = 0;
  await Promise.all(Array.from({ length: o.workers }, () => new Promise(res => {
    const kid = fork(fileURLToPath(import.meta.url), ['--worker'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: ['--max-old-space-size=900'] });
    kid.on('message', m => {
      if (m.ready) jobs ??= m.ready.filter(n => !o.sets || o.sets.includes(n)).flatMap((set, i) => Array.from({ length: o.pages }, (_, nth) => ({ i: i * o.pages + nth, set, nth, seed: o.seed, kinds: o.kinds, given: o.given, space: o.space, cache: o.cache, key }))); else results.push(m);
      const next = jobs[at++] ?? null; kid.send(next); if (!next) res();
    });
    kid.on('exit', c => { if (c) { console.error(`a worker ended (${c})`); res(); } });
  })));
  results.sort((a, b) => a.job.i - b.job.i); mkdirSync(o.out, { recursive: true });
  writeFileSync(join(o.out, 'letters.jsonl'), results.map(r => JSON.stringify({ ...r, job: { file: r.job.set, page: r.job.nth } })).join('\n') + '\n');
  const lost = results.filter(r => r.found && r.found[0] < r.found[1]).map(r => `${r.job.set} ${r.found[1] - r.found[0]} of ${r.found[1]}`);
  const text = `Drawn pages, ${o.given ? 'letters outside the bars taken as read' : 'read from their pixels'}. Lines the reader did not find: ${lost.join(', ') || 'none'}.\n\n` + report(results, o);
  writeFileSync(join(o.out, 'report.md'), text + '\n'); console.log(byFont(results.filter(r => r.bars))); console.log(text.split('\n').slice(0, 14).join('\n')); console.log(`${((Date.now() - t0) / 1000).toFixed(0)} s, ${o.out}`);
  for (const r of results.filter(r => r.error).slice(0, 5)) console.error(`${r.job.set}: ${r.error}`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) (process.argv[2] === '--worker' ? worker() : main(process.argv.slice(2))).catch(e => { console.error(e); process.exit(1); });
