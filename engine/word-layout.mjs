// Optional Word Save-as-PDF model. Pure functions, no PDF reader, font files
// or Windows APIs. A device unit is 1/600 inch. See recto-eval's Word probes.
// The scale is empirical. Always validate against the target page.
export const referenceScale = 1.00008;

export function layoutUnits(glyphs, { limit = 1024, tolerance = 1.5, scale = referenceScale, deviceCuts = false } = {}) {
  const s = [], cuts = [];
  for (let i = 0; i < glyphs.length;) {
    let j = i, width = 0, reference = 0, pen = 0;
    while (j < glyphs.length) {
      const { a, b, cut } = glyphs[j];
      // Reference width predicts the boundary better on independent lines.
      // Keep the earlier device-width rule available as a control.
      if (j > i && (deviceCuts ? width + b : reference + a * scale) > limit) break;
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
