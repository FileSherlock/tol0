// Optional Word kerning check. The measured profile is regular Times New
// Roman, 12 pt, 96 dpi, single run, natural spaces. Pair adjustments are
// supplied by the caller's font in ems. There is no text-layer dependency.
import { layoutUnits, pdfPens, plainLine } from './word-layout.mjs';

export function kernedLine(text, metrics, kernEm, mode = 15) {
  if (![11, 12, 14, 15].includes(mode)) throw Error('Unsupported Word compatibility mode');
  const chars = [...text], glyphs = [];
  for (const [i, c] of chars.entries()) {
    const m = metrics(c, 100);
    const extra = i + 1 < chars.length ? 100 * kernEm(c + chars[i + 1]) : 0;
    if (!m || !Number.isFinite(m.em) || !Number.isInteger(m.device) || !Number.isFinite(extra))
      return { status: 'unsupported', index: i };
    const a = m.em * 100 + extra;
    // Only the adjusted glyphs use the new width. The width written
    // in the PDF font dictionary still describes the original glyph.
    const b = !extra ? m.device : mode >= 14 ? Math.round(a) : m.device + Math.round(extra);
    glyphs.push({ a, b, w: Math.round(m.em * 1000) });
  }
  const { s, cuts } = layoutUnits(glyphs);
  return { status: 'predicted', s, cuts, ...pdfPens(glyphs.map(g => g.w), s, 100, 0) };
}

// Compare hypotheses on *exactly the same* observed nonblank pens.
// A line gets one origin for all its words. PR is producer-rule.js.
// Its interval includes both ends of a pixel cell. Keep zero-width
// intersections separate because their rounding direction is unknown.
export function kerningEvidence(text, pens, metrics, kernEm, PR) {
  const unsupported = { verdict: 'unsupported' };
  if (!/^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/.test(text) || /[-/\\]/.test(text)) return unsupported;
  const marks = [];
  let internal = 0, spaces = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== ' ') marks.push({ ch: text[i], i });
    if (i && kernEm(text.slice(i - 1, i + 1))) {
      if (text[i] === ' ' || text[i - 1] === ' ') spaces++;
      else internal++;
    }
  }
  if (marks.length < 2 || marks.length !== pens.length ||
      pens.some((p, i) => !Number.isInteger(p * 4) || (i && p <= pens[i - 1]))) return unsupported;
  const normal = plainLine(text, 12, metrics, 0);
  const modern = kernedLine(text, metrics, kernEm, 15), older = kernedLine(text, metrics, kernEm, 11);
  if (!normal.x || !modern.x || !older.x || !metrics(' ', 100)) return unsupported;
  const fits = [], boundary = [], tracks = [];
  function check(name, track) {
    tracks.push(track);
    const { ok, hi, lo } = PR.interval(pens, track);
    if (ok) (hi - lo > 1e-7 ? fits : boundary).push(name);
  }
  const face = { grid: .016, space: metrics(' ', 100).em * 16,
    adv: g => metrics(g.ch, 100).em * 16, kern: pair => kernEm(pair) * 16 };
  const positions = model => marks.map(g => model.x[g.i] * 4 / 3);
  check('word', positions(normal));
  check('design', PR.tracks(marks, text, () => face, 'exact').P);
  check('thousandths', PR.tracks(marks, text, () => face, 'plain').P);
  const off = fits.length;
  const split = tracks.length;
  check('word14+', positions(modern));
  check('word11/12', positions(older));
  check('design+kern', PR.tracks(marks, text, () => face, 'kerned').P);
  check('thousandths+kern', PR.tracks(marks, text, () => face, 'rounded').P);
  const on = fits.length - off;
  // A space alone is weak evidence. No informative pair means the
  // setting cannot be seen, even when the glyph positions match.
  let verdict = !internal ? (spaces ? 'space-only' : 'no-pairs')
    : boundary.length ? 'boundary' : on && off ? 'ambiguous'
    : on ? 'on' : off ? 'off' : 'unexplained';
  if (verdict === 'on' || verdict === 'off') {
    // Require a word that rules out every competing track even with a
    // free start for that word. Differences across spaces do not count.
    const rivals = on ? tracks.slice(0, split) : tracks.slice(split);
    let witness = false;
    for (let start = 0; start < marks.length;) {
      let end = start + 1, pair = false;
      while (end < marks.length && marks[end].i === marks[end - 1].i + 1) {
        if (kernEm(marks[end - 1].ch + marks[end].ch)) pair = true;
        end++;
      }
      if (pair && rivals.every(t => !PR.interval(pens, t, start, end).ok)) { witness = true; break; }
      start = end;
    }
    if (!witness) verdict = 'ambiguous';
  }
  return { verdict, internal, spaces, fits, boundary };
}

// Repeated copies of a line cannot make a single clue into a consensus.
// Pass the source text only as a local deduplication key. Never return it.
export function kerningSummary(rows) {
  const votes = { on: new Set(), off: new Set() }, counts = {};
  for (const { text, verdict } of rows) {
    counts[verdict] = (counts[verdict] || 0) + 1;
    if ((verdict === 'on' || verdict === 'off') && text) votes[verdict].add(text);
  }
  const on = votes.on.size, off = votes.off.size;
  const status = on && off ? 'conflicting' : on >= 2 ? 'on' : off >= 2 ? 'off' : 'inconclusive';
  return { status, distinct: { on, off }, counts };
}
