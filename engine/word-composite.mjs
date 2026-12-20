// Optional 96 dpi Word PDF profile for render.js. Model a transparency
// group on white. A linear glyph's alpha array stores the raw white
// background byte. Accumulate opacity in the group, then composite once
// onto the page. No change to the ordinary reader or its tolerance.
export function over(opacity, raw) {
  const effective = 255 - raw;
  return (255 * effective + opacity * (256 - effective)) >> 8;
}

export function onWhite(opacity) {
  return 255 - (opacity + (opacity >> 7));
}

export function renderWordLine(R, set, glyphs, baseline, phy = 0) {
  if (!set.linear || glyphs.some(g => g.set && g.set !== set))
    throw Error('Expected a single linear glyph dictionary');
  const r = R.renderLine(set, glyphs, baseline, { phy });
  if (!r.hits.some(n => n > 1)) return r;
  const index = R.glyphIndex(set, phy), opacity = new Uint8Array(r.gray.length);
  for (const { ch, pen } of glyphs) {
    const x = R.snapX(pen), phase = Math.round(x * 4) & 3;
    const rec = index.get(ch + '|' + phase);
    if (!rec) continue; // already in r.missing
    const x0 = Math.floor(x) + rec.dx - r.x0, y0 = r.baseline + rec.dy - r.y0;
    for (const k of rec.ink) {
      const i = (y0 + Math.floor(k / rec.w)) * r.w + x0 + k % rec.w;
      if (r.hits[i] > 1) opacity[i] = over(opacity[i], rec.alpha[k]);
    }
  }
  for (let i = 0; i < r.gray.length; i++) if (r.hits[i] > 1) r.gray[i] = onWhite(opacity[i]);
  return r;
}
