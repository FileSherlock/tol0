// Optional Word Save-as-PDF model. Pure functions, no PDF reader, font files
// or Windows APIs. A device unit is 1/600 inch. See recto-eval's Word probes.
// Hypothesis from threshold probes: convert points with nine fractional
// bits. The bounds support this arithmetic, not a particular implementation.
export const unitsPerPoint = Math.round(512 * 600 / 72) / 512;
export const referenceScale = unitsPerPoint * 0.12;

export function layoutUnits(glyphs, { limit = 1024, tolerance = 1.5, scale = referenceScale, deviceCuts = false } = {}) {
  const s = [], cuts = [];
  for (let i = 0; i < glyphs.length;) {
    let j = i, width = 0, reference = 0, pen = 0;
    while (j < glyphs.length) {
      const { a, b, cut } = glyphs[j];
      // A rounded width of 1024 already starts another chunk.
      const full = deviceCuts ? width + b > limit : Math.round(reference + a * scale) >= limit;
      if (j > i && full) break;
      width += b;
      reference += a * scale;
      if (j > i) {
        const error = pen + b - reference;
        const shift = error > tolerance ? -1 : error < -tolerance ? 1 : 0;
        s[j - 1] += shift;
        pen += shift;
      }
      s[j++] = b;
      pen += b;
      if (cut) break;
    }
    s[j - 1] += Math.floor(reference + 0.5) - pen;
    cuts.push(j);
    i = j;
  }
  return { s, cuts };
}

// A plain, justified run ending at the column edge. Spaces keep their own
// device widths and gain the nearest whole number of units of extra space.
// This is a prediction, including when the space shrinks in mode 15.
export function justifyUnits(glyphs, column, options = {}) {
  const scale = options.scale ?? referenceScale;
  let end = glyphs.length;
  while (end && glyphs[end - 1].c === ' ') end--;
  const body = glyphs.slice(0, end);
  const spaces = body.filter(g => g.c === ' ').length;
  if (!spaces || !(column > 0)) throw Error('Justification needs a column and internal spaces');
  const extra = (column - body.reduce((sum, g) => sum + g.a, 0)) / spaces;
  const adjusted = body.map(g => g.c === ' '
    ? { ...g, a: g.a + extra, b: g.b + Math.round(extra * scale) } : g);
  const { s, cuts } = layoutUnits(adjusted, options);
  // Reconcile independently rounded chunks with the end of the column.
  // A large discrepancy may move the final glyph one more unit.
  const delta = Math.round(column) - s.reduce((a, b) => a + b, 0);
  const shift = Math.abs(s[end - 1] + delta - body[end - 1].b) > 1 ? Math.sign(delta) : 0;
  s[end - 2] += shift;
  s[end - 1] += delta - shift;
  return { s, cuts, extra, delta };
}

// Model a single TJ array with zero character spacing. Accumulate the
// two pens separately in ems. Single precision matters at the threshold.
export function pdfPens(widths, units, ppem, startPt) {
  if (widths.length !== units.length || !(ppem > 0) || !Number.isFinite(startPt))
    throw Error('Expected paired widths and advances, positive ppem and an origin');
  const F = Math.fround, x = [], tj = [], ties = [];
  let pdf = 0, device = 0, advance = 0;
  for (let i = 0; i < widths.length; i++) {
    x.push(startPt + advance * ppem * 0.12 / 1000);
    if (i + 1 === widths.length) break;
    pdf = F(pdf + F(widths[i] / 1000));
    device = F(device + F(units[i] / ppem));
    const owed = (pdf - device) * 1000;
    if (Math.abs(Math.abs(owed) - 3) < 0.001) ties.push(i);
    const adjust = Math.abs(owed) >= 3 ? Math.trunc(owed + 0.5) : 0;
    tj.push(adjust);
    if (adjust) pdf = device = 0;
    advance += widths[i] - adjust;
  }
  return { x, tj, ties };
}

// metrics(c) supplies the design advance in ems and the measured device
// width in whole units at the written size. Refuse missing measurements.
export function plainLine(text, sizePt, metrics, startPt) {
  if (!Number.isFinite(sizePt) || sizePt <= 0) throw Error('Invalid size');
  const ppem = Math.round(sizePt / 0.12), glyphs = [], missing = [];
  for (const [i, c] of [...text].entries()) {
    const m = metrics(c, ppem);
    if (!m || !Number.isFinite(m.em) || !Number.isInteger(m.device)) missing.push(i);
    else glyphs.push({ a: m.em * sizePt / 0.12, b: m.device, w: Math.round(m.em * 1000) });
  }
  if (missing.length) return { status: 'unsupported', missing };
  const { s, cuts } = layoutUnits(glyphs);
  return { status: 'predicted', scale: referenceScale, s, cuts, ppem,
    ...pdfPens(glyphs.map(g => g.w), s, ppem, startPt) };
}
