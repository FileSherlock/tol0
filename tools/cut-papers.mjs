// The same page as other programs would have left it, for tools/cut-bench.mjs.
//
// A paper is a list of steps joined by `+`. Each acts at its own time:
//
//   before the bars are painted (they go on what was saved)
//     gray64-before    the page in 64 even grays, no dither. 256, 32, 16 alike
//     pal64-before     64 colours of its own choice, with the archive's dither (LAWS §4)
//     ink-0563c1       the lines that get a bar are set in this colour (LAWS §9)
//   the bar itself
//     bar-20           its gray. bar-white is paper on paper
//     round            edges off the pixel grid, blended with ordinary rounding
//     soft2            two soft rows above and below
//     corners          rounded corners
//   where the bar lies (SHAPES; one of them)
//     pair             two bars 1 to 12 px apart
//     stack            two bars on each other, of different width
//     cross            it also cuts the line above or below
//     underline        the words have a line under them, drawn before the bar
//     strike           a bar of 3 to 6 rows through the middle
//     first, last      it begins before the line, or runs on past its end
//   after the bars are painted (the whole page is saved again)
//     gray64-after, pal64-after
//     noise1           every inked pixel off by −1, 0 or +1. noise2: by up to two
//     specks           one pixel in a hundred off by one level, paper too
//     jpeg95           saved as JPEG
//
// Where nothing is saved again, a page with a palette lends the bar's soft edge its
// nearest colour. After a step `-before` the edge keeps the byte it gets.
import Engine from '../engine/ocr-engine.js';

export const PAPERS = ['plain',
  ...['before', 'after'].flatMap(when => ['gray', 'pal'].flatMap(k => [256, 64, 32, 16].map(n => `${k}${n}-${when}`))),
  'ink-0000ff', 'ink-0563c1', 'ink-808080', 'ink-0563c1+pal256-after', 'ink-808080+pal256-after',
  'bar-20', 'bar-40', 'bar-60', 'bar-white', 'noise1', 'noise2', 'specks', 'jpeg95', 'jpeg85', 'round', 'soft2', 'corners'];
export const SHAPES = ['pair', 'stack', 'cross', 'underline', 'strike', 'first', 'last'];

/** The steps of a paper by the time they act */
export function stepsOf(name) {
  const all = name.split('+').filter(s => s !== 'plain'), shape = all.find(s => SHAPES.includes(s)), of = re => all.filter(s => re.test(s));
  const out = { before: of(/^(gray|pal)\d+-before$/), ink: of(/^ink-[0-9a-f]{6}$/)[0]?.slice(4) ?? null, bar: of(/^(bar-(\d+|white)|round|soft2|corners)$/), ...(shape ? { shape } : {}), after: of(/^(gray|pal)\d+-after$|^noise\d$|^specks$|^jpeg\d+$/) };
  const known = out.before.length + (out.ink ? 1 : 0) + (out.shape ? 1 : 0) + out.bar.length + out.after.length; if (known !== all.length) throw new Error(`unknown paper ${name}`);
  return out;
}

const inRGB = rec => { if (rec.mode !== 1) return { ...rec, body: Buffer.from(rec.body) }; const body = Buffer.alloc(3 * rec.w * rec.h); for (let i = 0; i < rec.w * rec.h; i++) body.fill(rec.body[i], 3 * i, 3 * i + 3); return { ...rec, mode: 4, body }; };
const inGray = rec => { if (rec.mode === 1) return { ...rec, body: Buffer.from(rec.body) }; const body = Buffer.alloc(rec.w * rec.h); for (let i = 0; i < body.length; i++) body[i] = Math.round((rec.body[3 * i] + rec.body[3 * i + 1] + rec.body[3 * i + 2]) / 3); return { ...rec, mode: 1, body }; };

/** n even grays, black and white among them. Colour becomes gray. */
function grays(rec, n) {
  const out = inGray(rec); for (let i = 0; i < out.body.length; i++) out.body[i] = Math.round(Math.round(out.body[i] / 255 * (n - 1)) * 255 / (n - 1));
  return out;
}

// n colours for the page: boxes of its colours split at their mean where they vary most, then
// moved to the middle of what they stand for. Paper counts for a tenth of the page at most, as
// in libimagequant. Black and white stay as they are.
const LIFT = 0.5499 / 0.45455;
function chosen(rec, n) {
  const { w, h, body } = rec, count = new Map();
  for (let i = 0; i < 3 * w * h; i += 3) { const c = body[i] << 16 | body[i + 1] << 8 | body[i + 2]; count.set(c, (count.get(c) ?? 0) + 1); }
  if (count.size <= n) return null;
  const all = [...count].map(([c, k]) => ({ c, k: Math.min(k, 0.1 * w * h), p: [c >> 16, c >> 8 & 255, c & 255].map(v => (v / 255) ** LIFT) }));
  const boxOf = list => { const k = list.reduce((s, q) => s + q.k, 0), mean = [0, 1, 2].map(d => list.reduce((s, q) => s + q.k * q.p[d], 0) / k), vary = [0, 1, 2].map(d => list.reduce((s, q) => s + q.k * (q.p[d] - mean[d]) ** 2, 0)); return { list, mean, vary, all: vary[0] + vary[1] + vary[2] }; };
  const boxes = [boxOf(all)];
  while (boxes.length < n) {
    const box = boxes.reduce((a, b) => (b.all > a.all ? b : a)); if (box.all <= 0) break;
    const d = box.vary.indexOf(Math.max(...box.vary)), low = box.list.filter(q => q.p[d] <= box.mean[d]), high = box.list.filter(q => q.p[d] > box.mean[d]); if (!low.length || !high.length) { box.all = 0; continue; }
    boxes.splice(boxes.indexOf(box), 1, boxOf(low), boxOf(high));
  }
  let at = boxes.map(b => b.mean);
  for (let round = 0; round < 4; round++) {
    const sum = at.map(() => [0, 0, 0, 0]);
    for (const q of all) { let best = 0, far = Infinity; at.forEach((m, i) => { const e = (m[0] - q.p[0]) ** 2 + (m[1] - q.p[1]) ** 2 + (m[2] - q.p[2]) ** 2; if (e < far) { far = e; best = i; } }); const s = sum[best]; s[3] += q.k; for (let d = 0; d < 3; d++) s[d] += q.k * q.p[d]; }
    at = at.map((m, i) => (sum[i][3] ? [0, 1, 2].map(d => sum[i][d] / sum[i][3]) : m));
  }
  const out = at.map(m => m.map(v => Math.round(255 * v ** (1 / LIFT))));
  for (const c of [0, 255]) if (count.has(c * 0x010101)) { let best = 0; out.forEach((q, i) => { if (Math.abs(q[0] + q[1] + q[2] - 3 * c) < Math.abs(out[best][0] + out[best][1] + out[best][2] - 3 * c)) best = i; }); out[best] = [c, c, c]; }
  return out;
}
/** The page in n colours of its own choice, with the archive's palette step */
function palette(rec, n) {
  const src = inRGB(rec), { w, h, body } = src, own = chosen(src, n); if (!own) return rec;
  const pal = Engine.pagePalette({ w: own.length, h: 1, gray: new Uint8Array(own.length), rgb: Uint8Array.from(own.flat()) }); if (!pal) throw new Error('no white among the colours');
  const ideal = new Int32Array(w * h); for (let i = 0; i < w * h; i++) ideal[i] = body[3 * i] << 16 | body[3 * i + 1] << 8 | body[3 * i + 2];
  const to = Engine.producerPalette(pal, ideal, w, 0); let neutral = true;
  for (let i = 0; i < w * h; i++) { const c = pal.colours[to[i]]; body[3 * i] = c >> 16; body[3 * i + 1] = c >> 8 & 255; body[3 * i + 2] = c & 255; if (c >> 16 !== (c & 255) || (c >> 8 & 255) !== (c & 255)) neutral = false; }
  return neutral ? inGray(src) : src;
}

/** Lines of letters (cut-bench's freeLines) set again in another colour. Only text that was black. */
function inked(rec, lines, hex) {
  const out = inRGB(rec), { w, h, body } = out, C = [0, 2, 4].map(k => parseInt(hex.slice(k, k + 2), 16));
  for (const { L, letters, baseline } of lines) {
    if (L.set.linear) continue;
    for (const paper of [true, false]) for (const l of letters) { const r = l.rec, x0 = Math.floor(l.pen) + r.dx, y0 = baseline + r.dy;
      for (let k = 0; k < r.inkC.length; k++) { const x = x0 + r.inkC[k], y = y0 + r.inkR[k], o = 3 * (y * w + x); if (x < 0 || y < 0 || x >= w || y >= h) continue;
        if (paper) { body.fill(255, o, o + 3); continue; }
        const e = r.inkA[k] + (r.inkA[k] >> 7); for (let c = 0; c < 3; c++) body[o + c] = ((C[c] - body[o + c]) * e + (body[o + c] << 8)) >> 8; } }
  }
  return out;
}

function jpeg(rec, quality, mupdf) {
  const ch = rec.mode === 1 ? 1 : 3, space = ch === 1 ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB, pix = new mupdf.Pixmap(space, [0, 0, rec.w, rec.h], false);
  let img = null, back = null;
  try {
    pix.getPixels().set(rec.body); img = new mupdf.Image(pix.asJPEG(quality, false)); back = img.toPixmap();
    if (back.getWidth() !== rec.w || back.getHeight() !== rec.h || back.getNumberOfComponents() !== ch) throw new Error('the JPEG came back in another shape');
    return { ...rec, body: Buffer.from(back.getPixels()) };
  } finally { back?.destroy?.(); img?.destroy?.(); pix.destroy?.(); }
}
/** Every pixel that is not paper and not the bar's body off by up to n */
function noisy(rec, n, rnd, solid) {
  const out = { ...rec, body: Buffer.from(rec.body) }, ch = rec.mode === 1 ? 1 : 3;
  for (let i = 0; i < rec.w * rec.h; i++) {
    let ink = false; for (let k = 0; k < ch; k++) if (rec.body[i * ch + k] < 255) ink = true; if (!ink || solid(i % rec.w, Math.floor(i / rec.w))) continue;
    const d = Math.floor(rnd() * (2 * n + 1)) - n; for (let k = 0; k < ch; k++) out.body[i * ch + k] = Math.max(0, Math.min(255, rec.body[i * ch + k] + d));
  }
  return out;
}

/** One pixel in a hundred off by one level */
function specked(rec, rnd) {
  const out = { ...rec, body: Buffer.from(rec.body) }, ch = rec.mode === 1 ? 1 : 3;
  for (let i = 0; i < rec.w * rec.h; i++) if (rnd() < 0.01) { const d = rnd() < 0.5 ? 1 : -1; for (let k = 0; k < ch; k++) out.body[i * ch + k] = Math.max(0, Math.min(255, rec.body[i * ch + k] + d)); }
  return out;
}

const saved = (rec, step, o) => { if (step === 'specks') return specked(rec, o.rnd); const [, kind, n] = step.match(/^(gray|pal|noise|jpeg)(\d+)/); return kind === 'gray' ? grays(rec, +n) : kind === 'pal' ? palette(rec, +n) : kind === 'noise' ? noisy(rec, +n, o.rnd, o.solid) : jpeg(rec, +n, o.mupdf); };

/** The bar as this paper draws it: a rectangle for cut-bench's coverAt and paint */
export function barAs(steps, r, rnd) {
  let b = { ...r }; const off = v => (v % 1 ? v : v + 0.4);
  for (const s of steps.bar) {
    if (s === 'bar-white') b.color = 255; else if (/^bar-/.test(s)) b.color = +s.slice(4);
    if (s === 'round') b = { ...b, round: true, x0: off(b.x0), x1: off(b.x1), y0: off(b.y0), y1: off(b.y1) };
    if (s === 'soft2') b = { ...b, fade: 2, y0: Math.floor(b.y0) - 1, y1: Math.ceil(b.y1) + 1 };
    if (s === 'corners') b.corner = Math.min(2 + Math.floor(rnd() * 4), (b.y1 - b.y0) / 2, (b.x1 - b.x0) / 2);
  }
  return b;
}
/**
 * Bar `t.bar` where this shape has it: { rects, before: rules drawn first, also: another line it
 * cuts }, or null. `all`: the page's free lines, `taken`: those with a bar.
 */
export function placedAs(shape, t, all, taken, rnd) {
  const r = t.bar, g = t.letters, n = g.length, s = t.sizePx, pick = (a, b) => a + Math.floor(rnd() * (b - a + 1)), f = rnd() < 0.5 ? rnd : () => 0;
  if (shape === 'first') return { rects: [{ ...r, x0: g[0].x0 - pick(2, 20) }] };
  if (shape === 'last') return { rects: [{ ...r, x1: g[n - 1].x1 + pick(2, 30) }] };
  if (shape === 'pair') {
    const gap = pick(1, 12), x = r.x0 + 6 + rnd() * (r.x1 - r.x0 - 12 - gap), a = f() ? x : Math.round(x);
    if (r.x1 - r.x0 >= 24) return { rects: [{ ...r, x1: a }, { ...r, x0: a + gap + f() }] };
    const x0 = r.x1 + gap, x1 = Math.min(x0 + pick(8, 40), g[n - 1].x0 - 1); return x1 - x0 < 6 ? null : { rects: [r, { ...r, x0, x1 }] };
  }
  if (shape === 'stack') {
    const y = Math.min(r.y1 - 3, Math.max(r.y0 + 3, t.baseline - pick(2, Math.round(0.5 * s)))), move = x => Math.min(g[n - 1].x0 - 1, Math.max(g[0].x1 + 1, x + pick(-12, 12)));
    const low = { ...r, y0: Math.round(y), x0: move(r.x0), x1: move(r.x1) }; return low.x1 - low.x0 < 4 ? null : { rects: [{ ...r, y1: Math.round(y) }, low] };
  }
  if (shape === 'cross') {
    const free = l => l !== t && Math.abs(l.baseline - t.baseline) <= 1.7 * s && !taken.some(u => u !== t && (u.L === l.L || (u.bar.y1 > Math.min(l.baseline, t.baseline) - 1.2 * s && u.bar.y0 < Math.max(l.baseline, t.baseline) + 0.4 * s)));
    const also = all.filter(free)[0]; if (!also) return null;
    const row = also.baseline - pick(1, Math.round(0.6 * s)) - f(); return { rects: [also.baseline < t.baseline ? { ...r, y0: row } : { ...r, y1: row }], also };
  }
  if (shape === 'underline') {
    const i = Math.max(0, g.findIndex(l => l.x1 > r.x0) - pick(0, 3)), j = Math.min(n - 1, g.findLastIndex(l => l.x0 < r.x1) + pick(0, 3)), y0 = t.baseline + pick(1, 2) + f();
    return { rects: [r], before: [{ x0: Math.floor(g[i].pen), x1: Math.ceil(g[j].pen + g[j].adv), y0, y1: y0 + 1 }] };
  }
  if (shape === 'strike') { const y0 = t.baseline - pick(3, Math.round(0.6 * s)) - f(); return { rects: [{ ...r, y0, y1: y0 + pick(3, 6) }] }; }
  return { rects: [r] };
}
/** The page before the bars, and what is done to it after them */
export function paperOf(name, rec, lines, o) {
  const steps = stepsOf(name); let page = { ...rec, body: Buffer.from(rec.body) };
  if (steps.ink) page = inked(page, lines, steps.ink);
  for (const s of steps.before) page = saved(page, s, o);
  return { steps, page, own: !steps.before.length && !steps.after.length && !steps.ink && !steps.bar.includes('round'), finish: dark => steps.after.reduce((d, s) => saved(d, s, o), dark) };
}
