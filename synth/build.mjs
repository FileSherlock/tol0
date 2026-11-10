// synth/build.mjs — example PDFs whose every answer is known, drawn the way
// the corpus was drawn.
//
//   node synth/build.mjs                  # every spec in synth/specs/ → synth/out/
//   node synth/build.mjs email shapes     # only these
//   node synth/build.mjs --check          # rebuild in memory; exit 1 if synth/out/ differs
//
// The gate's documents are real government PDFs, never committed, so a fresh
// clone reads none of them (tools/gate.mjs). These pages come at that from
// the other side: everything on them is known because this file put it
// there. A spec (synth/specs/<name>.json — the format is in synth/README.md)
// says what a page carries: lines of text in a face and size, redaction bars
// over words, and the dark things that are no bars — a logo, a plate of
// white lettering, a thick rule, a band along the page's edge. This file
// draws them with mupdf onto a 96-dpi gray pixmap, in the order given — the
// text through fillText at float pens, as a producer's text run reaches it,
// the shapes as filled paths, a bar after the text it hides (LAWS §8) — and
// embeds that pixmap as the page's only image: the shape of every corpus
// document, so the reader takes it exactly as it takes those
// (rasterize-mupdf decodes the image; nothing is rendered, LAWS §7).
//
// Text is read only in a free face at a size a committed glyph set has
// (fonts/, PROVENANCE src 'free', no linear law, black ink): mupdf's
// fillText is what those sets were certified against (ftclone/
// certify-render.mjs, Nimbus Mono PS at em64 791), so the reader must read
// such a page byte-exactly, and a page that does not is a reader bug, not a
// fixture to re-record. Anything else — white lettering, a logo's initials —
// is drawn and kept out of the transcript.
//
// The answer is computed, never typed: a glyph whose ink lies wholly under a
// bar is hidden, and each line's shown glyphs — at the ¼-px pens mupdf put
// them on, with their set's advances — go through the reader's own
// withSpaces with the page's Engine.spaceCalib, so a bar between two words
// is the one space the reader writes there and a table's gaps are the spaces
// it will count. A spec whose answer would be a guess is refused rather than
// built — a character its set lacks, a bar that covers part of a glyph's
// ink, a dark mark that touches ink the transcript counts on, ink off the page.
//
// Outputs — committed: no corpus pixel, only the free faces in fonts/:
//   synth/out/<name>.pdf          one embedded 8-bit gray image per page
//   synth/out/<name>.truth.txt    the transcript the reader must write, row for row
//   synth/out/<name>.answer.json  how to read it, and where every line, bar and
//                                 shape is (px), with what barShapes must say of it
// --check rebuilds all three in memory and compares bytes, which is also how
// a mupdf upgrade that draws differently shows itself (like certify:ftclone).
import * as mupdf from 'mupdf';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROVENANCE, SETS, POOLS, poolSetNames } from '../tools/glyph-registry.mjs';
import { materializeSet } from '../tools/glyph-bundle.mjs';
import { withSpaces } from '../tools/read-core.mjs';
import Engine from '../engine/ocr-engine.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
export const SPECS = join(HERE, 'specs');
export const OUT = join(HERE, 'out');
const MUPDF_VERSION = JSON.parse(readFileSync(join(REPO, 'node_modules', 'mupdf', 'package.json'), 'utf8')).version;

// the faces a spec may name: the free files in fonts/ (LICENSES.md). `roman`
// is the 1.12.0 build, the one the standard-law Nimbus Roman set was made from
export const FACES = {
  mono: 'NimbusMonoPS-Regular.cff',
  roman: 'NimbusRoman-Regular-1.12.0.cff',
  'roman-bold': 'NimbusRoman-Bold.cff',
  'roman-italic': 'NimbusRoman-Italic.cff',
  sans: 'NimbusSans-Regular.cff',
  'sans-bold': 'NimbusSans-Bold.cff',
  'dejavu-serif': 'DejaVuSerif.ttf',
  'dejavu-mono': 'DejaVuSansMono.ttf',
  carlito: 'Carlito-Regular.ttf',
};
const DEFAULT_EM64 = { mono: 791, 'dejavu-serif': 786 };      // the sizes the free sets have; 1024 otherwise

// default verdict per kind of mark: what barShapes (or detectObjects' type)
// must say of it. A spec overrides with "expect".
const EXPECT = { bar: 'bar', rect: 'bar', band: 'page edge', plate: 'dark shape', disc: 'dark shape', poly: 'dark shape' };
export const VERDICTS = ['bar', 'bars', 'dark shape', 'lone rule', 'page edge', 'sliver', 'rule', 'none', 'any'];

const sha16 = b => createHash('sha256').update(b).digest('hex').slice(0, 16);

// the set that reads `file` at `em64` in black under the plain blend law, or null
function setFor(file, em64) {
  for (const [name, p] of Object.entries(PROVENANCE))
    if (p.src === 'free' && p.font === file && p.em64 === em64 && !p.linear && p.ink === undefined &&
        SETS.some(([n, npz]) => n === name && existsSync(join(REPO, 'assets', 'fonts', npz)))) return name;
  return null;
}
// a set's characters and advances, from its committed .npz (no bundle needed)
const SET_INFO = new Map();
function setInfo(set) {
  if (!SET_INFO.has(set)) {
    const npz = SETS.find(([n]) => n === set)[1];
    const s = materializeSet(join(REPO, 'assets', 'fonts', npz));
    const adv = new Map();
    for (const g of [...s.byPhy.values()].flat()) if (!adv.has(g.ch)) adv.set(g.ch, g.adv);
    SET_INFO.set(set, { adv });
  }
  return SET_INFO.get(set);
}

// the pen lattice (LAWS §1, engine/render.js): x to the nearest ¼ px, y to
// the nearest whole px, both on mupdf's float32 pen
const snapX = x => Math.floor(Math.fround(x) * 4 + 0.5) / 4;
const snapY = y => Math.floor(Math.fround(y) + 0.5);

class Drawer {
  constructor(w, h) {
    this.w = w; this.h = h;
    this.pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceGray, [0, 0, w, h], false);
    this.pix.clear(255);
    this.dev = new mupdf.DrawDevice(mupdf.Matrix.identity, this.pix);
    this.fonts = new Map();
    this.inkCache = new Map();
  }
  font(face) {
    const file = FACES[face] ?? face;
    if (!this.fonts.has(file)) {
      const path = join(REPO, 'fonts', file);
      if (!existsSync(path)) throw new Error(`face "${face}": no fonts/${file} (faces: ${Object.keys(FACES).join(', ')})`);
      const bytes = readFileSync(path);
      this.fonts.set(file, { file, sha: sha16(bytes), font: new mupdf.Font(file.replace(/\W/g, ''), bytes) });
    }
    return this.fonts.get(file);
  }
  // the ink box of one glyph at (x, y), from a render of it alone: [x0, y0, x1, y1)
  // in page px, or null for a glyph with no ink. It depends only on the pen's
  // ¼-px phase, so it is cached per phase and moved.
  inkBox(f, em, gid, x, y) {
    const sx = snapX(x), ix = Math.floor(sx), iy = snapY(y);
    const key = `${f.file}|${em}|${gid}|${sx - ix}`;
    let rel = this.inkCache.get(key);
    if (rel === undefined) {
      const r = Math.ceil(em * 2) + 4;
      const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceGray, [ix - r, iy - r, ix + r, iy + r], false);
      pix.clear(255);
      const dev = new mupdf.DrawDevice(mupdf.Matrix.identity, pix);
      const t = new mupdf.Text();
      t.showGlyph(f.font, [em, 0, 0, -em, x, y], gid, 0, 0);
      dev.fillText(t, mupdf.Matrix.identity, mupdf.ColorSpace.DeviceGray, [0], 1);
      dev.close();
      const W = 2 * r, px = pix.getPixels();
      let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
      for (let j = 0; j < W; j++) for (let i = 0; i < W; i++)
        if (px[j * W + i] < 255) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; if (j > y1) y1 = j; }
      rel = x1 < 0 ? null : [x0 - r, y0 - r, x1 + 1 - r, y1 + 1 - r];
      this.inkCache.set(key, rel);
      dev.destroy?.(); t.destroy?.(); pix.destroy?.();
    }
    return rel && [rel[0] + ix, rel[1] + iy, rel[2] + ix, rel[3] + iy];
  }
  // one line of runs at baseline y from pen x; returns its glyphs
  text(runs, x, y, gray) {
    const glyphs = [];
    for (const run of runs) {
      const f = this.font(run.face), em = run.em64 / 64;
      const t = new mupdf.Text();
      for (const ch of run.t) {
        const cp = ch.codePointAt(0), gid = f.font.encodeCharacter(cp);
        if (!gid && ch !== ' ') throw new Error(`"${ch}" has no glyph in ${f.file}`);
        const adv = f.font.advanceGlyph(gid, 0) * em;
        if (ch !== ' ') t.showGlyph(f.font, [em, 0, 0, -em, x, y], gid, cp, 0);
        glyphs.push({ ch, pen: x, adv, run, ink: ch === ' ' ? null : this.inkBox(f, em, gid, x, y) });
        x += adv;
      }
      this.dev.fillText(t, mupdf.Matrix.identity, mupdf.ColorSpace.DeviceGray, [gray / 255], 1);
      t.destroy?.();
    }
    return glyphs;
  }
  path(build, gray) {
    const p = new mupdf.Path();
    build(p);
    this.dev.fillPath(p, false, mupdf.Matrix.identity, mupdf.ColorSpace.DeviceGray, [gray / 255], 1);
    p.destroy?.();
  }
  rect([x0, y0, x1, y1], gray) { this.path(p => p.rect(x0, y0, x1, y1), gray); }
  disc(cx, cy, r, gray) {
    const k = 0.5522847498 * r;
    this.path(p => {
      p.moveTo(cx + r, cy);
      p.curveTo(cx + r, cy + k, cx + k, cy + r, cx, cy + r);
      p.curveTo(cx - k, cy + r, cx - r, cy + k, cx - r, cy);
      p.curveTo(cx - r, cy - k, cx - k, cy - r, cx, cy - r);
      p.curveTo(cx + k, cy - r, cx + r, cy - k, cx + r, cy);
      p.closePath();
    }, gray);
  }
  poly(pts, gray) {
    this.path(p => { p.moveTo(...pts[0]); for (const q of pts.slice(1)) p.lineTo(...q); p.closePath(); }, gray);
  }
  finish() {
    this.dev.close();
    const out = this.pix;
    this.dev.destroy?.();
    for (const f of this.fonts.values()) f.font.destroy?.();
    return out;
  }
}

const within = (a, b) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];
const meets = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const union = boxes => boxes.reduce((u, b) => [Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.max(u[2], b[2]), Math.max(u[3], b[3])]);

// a line given as a string or as runs ([string | {t, face, em64}]) → runs
function runsOf(line, face, em64) {
  const list = typeof line === 'string' ? [line] : line;
  return list.map(r => typeof r === 'string' ? { t: r, face, em64 }
    : { t: r.t, face: r.face ?? face, em64: r.em64 ?? (r.face && r.face !== face ? DEFAULT_EM64[r.face] ?? 1024 : em64) });
}

// the rows a face's tallest and deepest letters reach, against the baseline
// (a bar over words covers the line's whole height, as a redaction tool's does)
function lineBox(d, face, em64) {
  const f = d.font(face), em = em64 / 64;
  let top = 0, bot = 0;
  for (const ch of 'Hbdfhklt|()[]{}gjpqy') {
    const b = d.inkBox(f, em, f.font.encodeCharacter(ch.codePointAt(0)), 0, 0);
    if (b) { top = Math.min(top, b[1]); bot = Math.max(bot, b[3]); }
  }
  return [top, bot];
}

export async function buildSpec(name, spec) {
  const read = spec.read ?? {};
  const readGlyphs = read.pool ? POOLS[read.pool]?.glyphs : read.glyphs;
  if (!readGlyphs) throw new Error(`${name}: "read" needs a pool from tools/glyph-registry.mjs or glyphs`);
  const readSets = new Set(poolSetNames({ glyphs: readGlyphs }));
  const pages = spec.pages ?? [{ items: spec.items }];
  const doc = new mupdf.PDFDocument();
  const answerPages = [], truthRows = [], faces = {}, usedSets = new Set();

  for (const [pi, pg] of pages.entries()) {
    const W = pg.w ?? 816, H = pg.h ?? 1056;                // px at 96 dpi; Letter by default
    const d = new Drawer(W, H);
    const lines = new Map();                                // baseline → { glyphs[], sets }
    const marks = [];
    const where = i => `${name} p${pi + 1} item ${i + 1}`;
    const allGlyphs = () => [...lines.values()].flatMap(L => L.glyphs);

    for (const [ii, it] of (pg.items ?? []).entries()) {
      if (it.text !== undefined || it.lines !== undefined || it.every) {
        const face = it.face ?? 'mono', em64 = it.em64 ?? DEFAULT_EM64[face] ?? 1024;
        const gray = it.gray ?? 0;
        const lead = it.leading ?? Math.round(em64 / 64 * 1.4);
        const [x, y0] = it.at;
        let entries = (it.lines ?? [it.text]).map(line => ({ line, x }));
        if (it.every) {
          // every glyph the face's set has, in groups of ten, wrapped at the
          // item's width and set four times over at pens ¼ px apart: each
          // glyph at each of the lattice's x-phases (LAWS §1)
          const f = d.font(face), set = setFor(f.file, em64);
          if (!set) throw new Error(`${where(ii)}: no free set reads ${f.file} at em64 ${em64}`);
          // (two dashes that touch are one stroke both ways round — `–—` draws
          // what `—–` draws — so a space parts them)
          const chars = [...setInfo(set).adv.keys()].filter(c => c !== ' ')
            .flatMap((c, i, a) => i && '-–—_'.includes(c) && '-–—_'.includes(a[i - 1]) ? [' ', c] : [c]);
          const advPx = s => [...s].reduce((t, c) => t + f.font.advanceGlyph(f.font.encodeCharacter(c.codePointAt(0)), 0) * em64 / 64, 0);
          const width = it.width ?? W - 2 * x, wrapped = [];
          let cur = '';
          for (let i = 0; i < chars.length; i += 10) {
            const group = chars.slice(i, i + 10).join(''), t = cur ? `${cur} ${group}` : group;
            if (cur && advPx(t) > width) { wrapped.push(cur); cur = group; } else cur = t;
          }
          wrapped.push(cur);
          entries = [0, 1, 2, 3].flatMap(q => wrapped.map(line => ({ line, x: x + q / 4 })));
        }
        for (const [k, { line, x: lx }] of entries.entries()) {
          if (line === null || line === '') continue;       // a blank line keeps its place
          const y = y0 + k * lead;
          if (y !== Math.round(y)) throw new Error(`${where(ii)}: baselines are whole px (${y})`);
          const runs = runsOf(line, face, em64);
          const glyphs = d.text(runs, lx, y, gray);
          const read = gray === 0 && it.read !== false;
          if (!read) { for (const g of glyphs) g.decor = true; }
          else for (const r of runs) {
            const f = d.font(r.face), set = setFor(f.file, r.em64);
            if (!set) throw new Error(`${where(ii)}: no free set reads ${f.file} at em64 ${r.em64} — make it "read": false, or use a face/size a set has`);
            if (!readSets.has(set)) throw new Error(`${where(ii)}: ${set} reads "${r.t}", but the spec's read (${readGlyphs}) does not carry it`);
            r.set = set;
            const { adv } = setInfo(set);
            for (const ch of r.t) if (ch !== ' ' && !adv.has(ch)) throw new Error(`${where(ii)}: "${ch}" is not in ${set}`);
            usedSets.add(set);
            faces[r.face] = { file: f.file, sha256: f.sha };
          }
          if (read) for (const g of glyphs)
            if (g.ink && (g.ink[0] < 0 || g.ink[1] < 0 || g.ink[2] > W || g.ink[3] > H))
              throw new Error(`${where(ii)}: "${g.ch}" at ${JSON.stringify(g.ink)} is off the ${W} × ${H} page`);
          // ink the transcript counts on, set onto a mark drawn before it
          if (read && !it.touches) for (const g of glyphs) for (const m of marks)
            if (g.ink && meets(g.ink, m.rect))
              throw new Error(`${where(ii)}: "${g.ch}" at ${JSON.stringify(g.ink)} is set onto the ${m.kind} ${JSON.stringify(m.rect)}`);
          const L = lines.get(y) ?? { glyphs: [], read: false };
          L.glyphs.push(...glyphs); L.read ||= read;
          lines.set(y, L);
        }
        continue;
      }
      const kind = ['bar', 'rect', 'disc', 'poly', 'rule', 'band', 'plate'].find(k => it[k] !== undefined);
      if (!kind) throw new Error(`${where(ii)}: not a text item or a mark (${Object.keys(it).join(', ')})`);
      const gray = it.gray ?? 0;
      let box, draw, over = null;
      if (kind === 'bar' || kind === 'rect') {
        const v = it[kind];
        if (Array.isArray(v)) box = v.map((n, j) => j < 2 ? Math.floor(n) : Math.ceil(n));
        else {
          // over words: the advance boxes of the glyphs it hides, the line's height
          const o = typeof v === 'string' ? { over: v } : v;
          const spans = Array.isArray(o.over) ? o.over : [o.over];
          const [px, py] = o.pad ?? [0, 1];
          const parts = [];
          for (const s of spans) {
            const hits = [];
            for (const [y, L] of [...lines.entries()].sort((a, b) => a[0] - b[0])) {
              const text = L.glyphs.map(g => g.ch).join('');
              for (let at = text.indexOf(s); at >= 0; at = text.indexOf(s, at + 1)) hits.push({ y, L, at });
            }
            const h = hits[(o.nth ?? 1) - 1];
            if (!h) throw new Error(`${where(ii)}: "${s}" is not on the page${o.nth ? ` ${o.nth} times` : ''}`);
            const gs = h.L.glyphs.slice(h.at, h.at + s.length);
            const run = gs.find(g => g.ch !== ' ')?.run ?? gs[0].run;
            const [top, bot] = lineBox(d, run.face, run.em64);
            parts.push([Math.floor(gs[0].pen) - px, h.y + top - py, Math.ceil(gs.at(-1).pen + gs.at(-1).adv) + px, h.y + bot + py]);
          }
          box = union(parts);
          over = spans;
        }
        draw = () => d.rect(box, gray);
      } else if (kind === 'disc') {
        const [cx, cy, r] = it.disc;
        box = [Math.floor(cx - r), Math.floor(cy - r), Math.ceil(cx + r), Math.ceil(cy + r)];
        draw = () => d.disc(cx, cy, r, gray);
      } else if (kind === 'poly') {
        const xs = it.poly.map(p => p[0]), ys = it.poly.map(p => p[1]);
        box = [Math.floor(Math.min(...xs)), Math.floor(Math.min(...ys)), Math.ceil(Math.max(...xs)), Math.ceil(Math.max(...ys))];
        draw = () => d.poly(it.poly, gray);
      } else if (kind === 'rule') {
        const [x0, y, x1] = it.rule, wt = it.weight ?? 1;
        box = [Math.floor(x0), Math.floor(y), Math.ceil(x1), Math.ceil(y + wt)];
        draw = () => d.rect([x0, y, x1, y + wt], gray);
      } else if (kind === 'band') {
        const s = it.size ?? 20;
        box = { top: [0, 0, W, s], bottom: [0, H - s, W, H], left: [0, 0, s, H], right: [W - s, 0, W, H] }[it.band];
        if (!box) throw new Error(`${where(ii)}: band is top, bottom, left or right`);
        draw = () => d.rect(box, gray);
      } else {
        box = it.plate.map((n, j) => j < 2 ? Math.floor(n) : Math.ceil(n));
        draw = () => {
          d.rect(box, gray);
          if (it.label) {
            const face = it.face ?? 'sans-bold', em64 = it.em64 ?? 1024, f = d.font(face);
            const runs = runsOf(it.label, face, em64);
            const wdt = [...it.label].reduce((t, ch) => t + f.font.advanceGlyph(f.font.encodeCharacter(ch.codePointAt(0)), 0) * em64 / 64, 0);
            const [top, bot] = lineBox(d, face, em64);
            const base = Math.round((box[1] + box[3]) / 2 - (top + bot) / 2);
            d.text(runs, (box[0] + box[2]) / 2 - wdt / 2, base, 255);
          }
        };
      }
      const rule = kind === 'rule';
      const expect = it.expect ?? (rule ? (box[3] - box[1] <= 4 ? 'rule' : 'lone rule') : EXPECT[kind]);
      if (!VERDICTS.includes(expect)) throw new Error(`${where(ii)}: expect is one of ${VERDICTS.join(', ')}`);
      // a mark over ink the transcript counts on: a glyph wholly under a bar is
      // hidden (that is what a bar is for); any other contact is refused
      for (const g of allGlyphs()) {
        if (!g.ink || g.decor || !meets(g.ink, box)) continue;
        if ((kind === 'bar' || (kind === 'rect' && expect.startsWith('bar'))) && within(g.ink, box)) { g.hidden = true; continue; }
        if (!it.touches) throw new Error(`${where(ii)}: the ${kind} ${JSON.stringify(box)} touches "${g.ch}" at ${JSON.stringify(g.ink)} without hiding it`);
      }
      draw();
      marks.push({ kind, rect: box, expect, ...(over ? { over } : {}), ...(gray ? { gray } : {}),
        ...(it.residue ? { residue: true } : {}), ...(it.note ? { note: it.note } : {}) });
    }

    // the transcript, as the reader will write it: the glyphs a bar leaves
    // shown, at the pens mupdf put them on (¼ px) with their set's advances,
    // the boxes that cross the line where the reader looks (4 rows over the
    // baseline, widened by 2 px — readPage's lineBoxes), the page's space
    // calibrated from those gaps (Engine.spaceCalib) and the rows assembled
    // by the reader's own withSpaces. A byte-exact read recovers exactly
    // these pens, so the spacing is predicted, not guessed — a table's
    // columns included.
    const boxes = marks.filter(m => m.kind !== 'rule' && m.rect[3] - m.rect[1] > 4);
    const predicted = [];
    for (const [y, L] of [...lines.entries()].sort((a, b) => a[0] - b[0])) {
      if (!L.read) continue;
      const gs = L.glyphs.filter(g => !g.decor).sort((a, b) => a.pen - b.pen);
      const shown = gs.filter(g => g.ch !== ' ' && !g.hidden);
      if (!shown.length) continue;
      predicted.push({ y, gs, glyphs: shown.map(g => ({ ch: g.ch, pen: snapX(g.pen), adv: setInfo(g.run.set).adv.get(g.ch) })),
        boxes: boxes.filter(m => m.rect[1] <= y - 4 && m.rect[3] > y - 4).map(m => [m.rect[0] - 2, m.rect[2] + 2]) });
    }
    const spaceAdv = Engine.spaceCalib(predicted);
    const pageLines = predicted.map(P => {
      const text = withSpaces(P, spaceAdv).text;
      const drawn = P.gs.map(g => g.ch).join('').trim();
      const runs = [...new Set(P.gs.map(g => `${g.run.face}@${g.run.em64}`))];
      truthRows.push(text);
      return { baseline: P.y, x: P.glyphs[0].pen, runs, ...(drawn !== text ? { drawn } : {}), text };
    });

    const pix = d.finish();
    const iref = doc.addImage(new mupdf.Image(pix));
    const ptW = W * 0.75, ptH = H * 0.75;
    doc.insertPage(-1, doc.addPage([0, 0, ptW, ptH], 0, doc.addObject({ XObject: { Im0: iref } }), `q ${ptW} 0 0 ${ptH} 0 0 cm /Im0 Do Q`));
    pix.destroy?.();
    answerPages.push({ page: pi + 1, w: W, h: H, lines: pageLines, marks });
  }
  doc.setMetaData('info:Title', `tol0 synthetic example: ${name}`);
  if (spec.about) doc.setMetaData('info:Subject', spec.about);
  const pdf = doc.saveToBuffer('compress').asUint8Array().slice();
  doc.destroy?.();
  const answer = {
    name, about: spec.about ?? '',
    read: { ...read, sets: [...usedSets].sort() },
    mupdf: MUPDF_VERSION, faces, pdf: sha16(pdf),
    pages: answerPages,
  };
  return { pdf, truth: truthRows.join('\n') + '\n', answer: pretty(answer) + '\n' };
}

// JSON with every array of plain values on one line ([x0, y0, x1, y1])
const pretty = o => JSON.stringify(o, null, 1)
  .replace(/\[\n\s*([^[\]{}]*?)\n\s*\]/g, (m, inner) => `[${inner.split(/,\n\s*/).join(', ')}]`);

export function specNames() {
  return readdirSync(SPECS).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).sort();
}

async function main() {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const names = args.filter(a => !a.startsWith('--'));
  const list = names.length ? names : specNames();
  if (!check) mkdirSync(OUT, { recursive: true });
  let bad = 0;
  for (const n of list) {
    const spec = JSON.parse(readFileSync(join(SPECS, `${n}.json`), 'utf8'));
    const out = await buildSpec(n, spec);
    const files = { [`${n}.pdf`]: out.pdf, [`${n}.truth.txt`]: out.truth, [`${n}.answer.json`]: out.answer };
    if (check) {
      const stale = Object.entries(files).filter(([f, b]) => !existsSync(join(OUT, f)) ||
        !Buffer.from(readFileSync(join(OUT, f))).equals(Buffer.from(b)));
      if (stale.length) bad++;
      console.log(`${stale.length ? 'STALE' : 'same '}  ${n}${stale.length ? `  (${stale.map(s => s[0]).join(', ')}) — run: node synth/build.mjs ${n}` : ''}`);
    } else {
      for (const [f, b] of Object.entries(files)) writeFileSync(join(OUT, f), b);
      const a = JSON.parse(out.answer);
      const rows = a.pages.reduce((t, p) => t + p.lines.length, 0), marks = a.pages.reduce((t, p) => t + p.marks.length, 0);
      console.log(`built  ${n}: ${a.pages.length} page(s), ${rows} lines, ${marks} marks, ${(out.pdf.length / 1024).toFixed(0)} KB — read with ${a.read.pool ?? a.read.glyphs}`);
    }
  }
  if (bad) { console.log(`\n${bad} example(s) differ from synth/out/`); process.exit(1); }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main().catch(e => { console.error(e.message ?? e); process.exit(1); });
