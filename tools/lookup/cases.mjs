// Keep the difficult lookup cases chosen before tuning so later runs test the
// same inputs.
//
// Each case is a page and what a right read of it is. The drawn pages are set
// in the free faces that ship with the repo (assets/fonts, PROVENANCE 'free'),
// composited by the reader's own law (engine/render.js), so a fresh clone runs
// them; the real pages need the corpus and are skipped by name without it.
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SETS } from '../glyph-registry.mjs';
import { loadSet } from '../read-core.mjs';

const Render = createRequire(import.meta.url)('../../engine/render.js');
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const kept = new Map();
/** a set straight from its .npz: no per-machine bundle needed. Named as the registry names it. */
export function freeSet(name) {
  if (!kept.has(name)) kept.set(name, { ...loadSet(join(REPO, 'assets', 'fonts', SETS.find(([n]) => n === name)[1])), name });
  return kept.get(name);
}

// the sets hold no space: a quarter em in the proportional faces, the common advance in a monospaced one
const spaceOf = s => { const i = Render.advanceOf(s, 'i'); return i === Render.advanceOf(s, 'm') ? i : s.sizePx / 4; };
const lay = (s, text, x) => Render.layoutLine(s, text, x, { spaceAdv: spaceOf(s) }).glyphs;
/** draw lines of text: [{ font, text, x, y }], y = baseline, on white, through the palette map Q if given */
export function draw(lines, { w = 720, h = 420, Q = null, sets = freeSet } = {}) {
  const page = { w, h, gray: new Uint8Array(w * h).fill(255) };
  for (const l of lines) {
    const s = sets(l.font);
    Render.paste(page, Render.renderLine(s, lay(s, l.text, l.x), l.y, {}), s);
  }
  if (Q) for (let i = 0; i < page.gray.length; i++) page.gray[i] = Q[page.gray[i]];
  return { page, quant: Q, truth: lines.map(l => ({ row: l.y, text: l.text, font: l.font })) };
}

/** one line of several fonts, each run starting where the one before ends: [[font, text], …]; a run may start with a space */
export function runs(parts, x, y) {
  const out = [];
  for (const [font, text] of parts) {
    const s = freeSet(font), bare = text.trimStart(), at = x + (text.length - bare.length) * spaceOf(s), end = lay(s, bare, at).at(-1);
    out.push({ font, text: bare, x: at, y }); x = end.penRaw + end.adv + (text.length - text.trimEnd().length) * spaceOf(s);
  }
  return out;
}

/** a palette of n evenly spaced grays, black and white included */
export const evenGrays = n => Uint8Array.from({ length: 256 }, (_, v) => Math.round(Math.round(v / 255 * (n - 1)) * 255 / (n - 1)));

const PROSE = ['The quick brown fox jumps over the lazy dog', 'while five wizards box and judge my vow', 'Quoted prices exclude tax, postage & packing;',
  'see page 17 for the list of 2,358 items sold.'];
const body = (font, y = 40, x = 30) => PROSE.map((text, i) => ({ font, text, x, y: y + 24 * i }));

// A short field in another font stands alone on its line, below ordinary text.
const field = (font, text) => () => draw([...body('nimbusrom1024'), { font, text, x: 340, y: 180 }]);

export const DRAWN = [
  { id: 'lone 42 in a second font', make: field('dejavuserif786', '42'), field: '42' },
  { id: 'lone 424 in a second font', make: field('dejavuserif786', '424'), field: '424' },
  { id: 'bold OK', make: field('nimbusrombd1024', 'OK'), field: 'OK' },
  { id: 'a rule of dashes', make: field('nimbus791', '-----'), field: '-----' },
  { id: 'bold label, regular value on one line', fonts: ['nimbusrom1024', 'nimbusrombd1024'], make: () => {
    const y = 180, v = draw([...body('nimbusrom1024'), ...runs([['nimbusrombd1024', 'Subject:'], ['nimbusrom1024', ' the minutes of Tuesday']], 30, y)]);
    v.truth.splice(-2, 2, { row: y, text: 'Subject: the minutes of Tuesday', font: null });
    return v;
  } },
  // At 8 and 4 grays the reader itself, told the font, takes some strokes for
  // fragments of others (`whole: false`): the lookup is held to that read, not to the truth.
  // Word takes quotes and dashes from the embedded real font beside substituted letters (nimbusrom p5, `the inmate’s central file`)
  { id: 'one apostrophe of another font in a line', make: () => {
    const y = 64, v = draw([{ font: 'nimbusromlin1024', text: PROSE[0], x: 30, y: 40 }, ...runs([['nimbusromlin1024', 'kept in the inmate'], ['nimbusrombdlin1024', '’'], ['nimbusromlin1024', 's central file']], 30, y)]);
    v.truth.splice(1, 3, { row: y, text: 'kept in the inmate’s central file', font: null });
    return v;
  }, fonts: ['nimbusromlin1024', 'nimbusrombdlin1024'] },
  ...[32, 16, 8, 4].map(n => ({ id: `${n} gray levels`, levels: n, whole: n >= 16, make: () => draw(body('nimbusrom1024'), { Q: evenGrays(n) }) })),
];

/** the dash collision: `–` and `—` of this set are the same pixels at every phase */
export const DASHES = { id: 'en dash and em dash', set: 'dejavusansmonolin1024',
  make: () => draw([{ font: 'dejavusansmonolin1024', text: 'pages 12–17 — see below', x: 30, y: 40 }]) };

/** What the certified pools read on the pages an automatic pool must match: PLAN.md, exit test of step 2 */
export const CERTIFIED = [
  { id: 'courier_1 p1', pool: 'courierDoc', fails: 0 },
  { id: 'courier_2 p1', pool: 'courierDoc', fails: 0 },
  { id: 'nimbusrom p3', pool: 'nimbusrom', fails: 1 },
];
export const HYPHENS = { id: 'EFTA00751637 p1', font: 'nimbus791', count: 135 };
/** a page whose only font is withheld from the library, and a free one for a fresh clone */
export const WITHHELD = [{ id: 'EFTA00751637 p1', font: 'nimbus791' }, { id: 'synth_email', font: 'nimbus791' }];
/** a real page put through n even grays; `whole` = the levels at which the reader, told the font, still reads it as before */
export const FEW_GRAYS = { id: 'v3 p2', font: 'times16', levels: [32, 16, 8, 4], whole: 16 };

// ---- found by the first comparison over 300 corpus documents, 2026-12-27 ----

const cuts = (n, from) => v => { const k = Math.floor((v + from) / n); return [Math.max(0, k * n - from), Math.min(239, k * n - from + n - 1)]; };
/**
 * Text in two colours, each cutting the grays into its own intervals (LAWS §9:
 * page.converted, bandLo, bandHi). With one map for the page the second colour
 * overwrote the first, whose lines were UNKNOWN_FONT (EFTA00480053 p1).
 */
export function twoInks() {
  const c = draw([{ font: 'nimbusrom1024', text: PROSE[2], x: 30, y: 60 }, { font: 'nimbusrom1024', text: 'see page 17 for the list of items', x: 30, y: 90 },
    { font: 'dejavuserif786', text: PROSE[0], x: 30, y: 140 }, { font: 'dejavuserif786', text: PROSE[1], x: 30, y: 170 }]);
  const p = c.page, n = p.w * p.h; p.converted = new Uint8Array(n); p.bandLo = new Uint8Array(n); p.bandHi = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const v = p.gray[i]; if (v === 255) continue;
    const [lo, hi] = v >= 240 ? [v, v] : (i < 115 * p.w ? cuts(5, 0) : cuts(7, 3))(v);
    p.converted[i] = 1; p.bandLo[i] = lo; p.bandHi[i] = hi; p.gray[i] = lo ? (lo + hi) >> 1 : 0;
  }
  return c;
}

/**
 * A `K` under a redaction bar, its last pixel column showing. The reader takes
 * a clipped letter if no other character of its POOL fits; of two fonts none
 * does, of all fonts of the size several do (EFTA00539915 p1: a letter claimed
 * from two pixels). `pool` = the two fonts of the page.
 */
export function underBar() {
  const c = draw([...runs([['nimbusrombd1024', 'From:']], 60, 68), { font: 'nimbusrom1024', text: 'K', x: 150, y: 68 }, { font: 'nimbusrom1024', text: '<office>', x: 180, y: 68 },
    { font: 'nimbusrom1024', text: PROSE[2], x: 60, y: 110 }, { font: 'nimbusrombd1024', text: 'Subject: the list', x: 60, y: 140 }]);
  const g = freeSet('nimbusrom1024').byPhy.get(0).find(q => q.ch === 'K' && q.phx === 0), right = 150 + g.dx + g.w - 1;
  for (let y = 54; y < 72; y++) c.page.gray.fill(0, y * c.page.w + 110, y * c.page.w + right);
  return { ...c, row: 68, pool: ['nimbusrom1024', 'nimbusrombd1024'] };
}

/**
 * Under a bar the last column of Arial's `î` and of Nimbus Roman Italic's `ã`
 * are the same pixels: which of the two was drawn (`other`) cannot be seen. The
 * row of `+` above (`above`) changes no pixel of it, only the phase it is read
 * in, and the italic has no pictures at that phase. Needs licensed sets.
 */
export function eitherLetter({ other = false, above = false, sets }) {
  const [font, text, phase] = other ? ['nimbusromilin1024', 'ã', 0.25] : ['arial16', 'î', 0.75], right = 157;
  const g = sets(font).byPhy.get(0).find(q => q.ch === text && q.phx === phase);
  const c = draw([...(above ? [{ font: 'arial16', text: '+++++', x: 30, y: 40 }] : []), { font: 'arial16', text: 'From:', x: 12, y: 68 },
    { font, text, x: right - g.dx - g.w + 1 + phase, y: 68 }, { font: 'arial16', text: 'office text', x: 180, y: 68 }], { w: 330, h: 120, sets });
  for (let y = 50; y < 77; y++) c.page.gray.fill(0, y * c.page.w + 85, y * c.page.w + right);
  return c;
}

/** A bold `t` with 25 of its 97 ink pixels beside a black bar, the rest under it. */
export function mostlyHidden() {
  const c = draw([{ font: 'nimbussansbdlin1536', text: 't', x: 150.75, y: 68 }], { w: 350, h: 130 });
  for (let y = 42; y < 78; y++) c.page.gray.fill(0, y * c.page.w + 80, y * c.page.w + 156);
  return c;
}

/**
 * Two columns whose rows stand 9 pixels apart. How far above a line the reader
 * looks is set by the tallest letter of the pool; with this font alone it
 * leaves four marks, with 2 pixels more none (EFTA00347949 p2).
 */
export const closeRows = () => draw([['Expiration', 100, 213], ['08/16', 199, 222], ['Date:', 100, 231], ['Approval', 100, 254], ['108918', 199, 263], ['Code:', 100, 272]]
  .map(([text, x, y]) => ({ font: 'nimbussanslin1023', text, x, y })));

export const baselineReport = () => { const f = join(REPO, 'docs', 'lookup', 'baseline.json'); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; };
