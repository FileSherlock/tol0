// compare.mjs — two reads of one page, line against line. Used by the baseline
// capture, the tests, the comparison report and the bulk comparison job.
import { createHash } from 'node:crypto';
import { withSpaces } from '../read-core.mjs';
import Engine from '../../engine/ocr-engine.js';

const h = s => createHash('sha256').update(s).digest('hex').slice(0, 16);

/** The row a line stands on. A half-row phase raster is the whole-row raster
 *  one row further down (test/lookup.test.mjs proves it on every set that has
 *  both), so baseline 233 at phase ½ and baseline 234 at phase 0 are the same
 *  pixels. */
export const rowOf = l => l.baseline + (l.phy ? 1 : 0);

/** Engine.readPage's lines as plain records, in reading order. */
export function records(lines) {
  const spaceAdv = Engine.spaceCalib(lines);
  return lines.filter(L => L.set || !L.fragOnly).map(L => (!L.set
    ? { unread: true, top: L.top, bot: L.bot, x: L.fails[0] ?? null, colour: !!L.colour, fails: L.fails.length, glyphs: [], ink: 0, text: '' }
    : { baseline: L.baseline, phy: L.phy, top: L.top, bot: L.bot, font: L.font, side: !!L.side,
      text: withSpaces(L, spaceAdv).text, fails: L.fails.length, failCols: [...L.fails], residual: L.residual,
      clean: L.clean, colourFails: (L.colourFails ?? []).length,
      clipped: L.glyphs.filter(g => g.clip).length, frags: (L.frags ?? []).length,
      ink: L.glyphs.reduce((n, g) => n + g.exact, 0),
      glyphs: L.glyphs.map(g => [g.ch, g.pen, g.src ?? L.font]) }));
}

/** the numbers of a read; `complete` = every line clean, no band unread, something read */
export function score(recs) {
  const s = { lines: 0, clean: 0, unread: 0, glyphs: 0, fails: 0, colour: 0, ink: 0, residual: 0, clipped: 0 };
  for (const r of recs) {
    if (r.unread) { s.unread++; s.fails++; if (r.colour) s.colour++; continue; }
    s.lines++; s.glyphs += r.glyphs.length; s.fails += r.fails; s.colour += r.colourFails; s.ink += r.ink;
    s.residual += r.residual; s.clipped += r.clipped; if (r.clean) s.clean++;
  }
  s.complete = s.glyphs > 0 && !s.unread && s.clean === s.lines;
  return s;
}

const letters = r => r.glyphs.map(g => g[0]).join('');
const pens = r => r.glyphs.map(g => g[0] + '@' + g[1]).join(' ');
/** what identifies a read without repeating its text (the committed reports hold these, never corpus text) */
export const digest = recs => ({
  text: h(recs.map(r => r.text).join('\n')),
  letters: h(recs.map(letters).join('\n')),
  pens: h(recs.map(r => (r.unread ? `unread ${r.top}` : rowOf(r) + ' ' + pens(r))).join('\n')),
  fails: h(recs.map(r => (r.unread ? `unread ${r.top}` : rowOf(r) + ' ' + r.failCols.join(','))).join('\n')),
  certificate: h(recs.map(r => (r.unread ? `unread ${r.top}` : `${rowOf(r)} ${r.residual} ${r.clean ? 'clean' : 'open'}`)).join('\n')),
});

/**
 * diff(a, b): what changed from read a to read b, per line. Lines are paired by
 * the row they stand on, and by their first pen where a row holds several.
 * { same, changes: [{ kind, row, was, now }], lost, gained, … }
 *   lost      a line clean in `a` whose letters `b` does not have, clean, on that row
 *   gained    a line clean in `b` that `a` did not have clean
 *   worse / better   the pair has more / fewer unread marks
 *   letters / spacing / pens / font / baseline   what else differs, first that applies
 */
export function diff(a, b) {
  const byRow = new Map();
  b.forEach((r, i) => { if (r.unread) return; const k = rowOf(r); if (!byRow.has(k)) byRow.set(k, []); byRow.get(k).push(i); });
  const used = new Set(), changes = [], n = { same: 0, lost: 0, gained: 0, worse: 0, better: 0, letters: 0, spacing: 0, pens: 0, font: 0, baseline: 0 };
  const note = (kind, row, was, now) => { n[kind]++; changes.push({ kind, row, was, now }); };
  const brief = r => r && { text: r.text, fails: r.fails, residual: r.residual, font: r.font, baseline: r.baseline, phy: r.phy, clean: r.clean };
  for (const r of a) {
    if (r.unread) continue;
    const row = rowOf(r), at = (byRow.get(row) ?? []).filter(i => !used.has(i));
    const first = r.glyphs[0]?.[1] ?? 0;
    at.sort((i, j) => Math.abs((b[i].glyphs[0]?.[1] ?? 0) - first) - Math.abs((b[j].glyphs[0]?.[1] ?? 0) - first));
    const m = at.length ? b[at[0]] : null;
    if (!m) { note(r.clean ? 'lost' : 'worse', row, brief(r), null); continue; }
    used.add(at[0]);
    const sameLetters = letters(r) === letters(m);
    if (r.clean && !(m.clean && sameLetters)) {
      // the same clean line with more on it (a neighbour in another font now read) is no loss
      if (m.clean && pens(m).includes(pens(r))) note('gained', row, brief(r), brief(m));
      else note('lost', row, brief(r), brief(m));
    } else if (!r.clean && m.clean) note('gained', row, brief(r), brief(m));
    else if (m.fails > r.fails) note('worse', row, brief(r), brief(m));
    else if (m.fails < r.fails) note('better', row, brief(r), brief(m));
    else if (!sameLetters) note('letters', row, brief(r), brief(m));
    else if (pens(r) !== pens(m)) note('pens', row, brief(r), brief(m));
    else if (r.text !== m.text) note('spacing', row, brief(r), brief(m));
    else if (r.font !== m.font) note('font', row, brief(r), brief(m));
    else if (r.baseline !== m.baseline) note('baseline', row, brief(r), brief(m));
    else n.same++;
  }
  b.forEach((r, i) => { if (!r.unread && !used.has(i)) note(r.clean ? 'gained' : 'better', rowOf(r), null, brief(r)); });
  return { ...n, unreadWas: a.filter(r => r.unread).length, unreadNow: b.filter(r => r.unread).length, changes };
}
