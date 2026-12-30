// Compress glyph positions without losing information. In blind-read JSON,
// glyphs accounted for about 90% of the bytes. Use the grid in LAWS §1.
//
//   g   characters joined into a string
//   p   differences between successive positions in quarter pixels
//   c   { index: px } for glyphs clipped by a redaction
//
// Keep glyphs intact for lines with positions off the grid or characters
// that span multiple code points. test/bulk.test.js checks that expandPage
// restores pageResult's keys, order and values.
export function slimLine(L) {
  if (!L.glyphs) return L;
  const { glyphs, ...rest } = L;
  const p = [], c = {};
  let g = '', prev = 0, fits = true;
  for (let i = 0; i < glyphs.length && fits; i++) {
    const [ch, pen, clip] = glyphs[i], q = pen * 4;
    if (typeof ch !== 'string' || Array.from(ch).length !== 1 || !Number.isInteger(q)) { fits = false; break; }
    g += ch; p.push(q - prev); prev = q;
    if (glyphs[i].length > 2) c[i] = clip;
  }
  if (!fits) return L;
  return { ...rest, g, p, ...(Object.keys(c).length ? { c } : {}) };
}

export function expandLine(S) {
  if (S.g === undefined) return S;
  const { g, p, c, ...rest } = S;
  let q = 0;
  const glyphs = Array.from(g).map((ch, i) => { q += p[i]; return c && i in c ? [ch, q / 4, c[i]] : [ch, q / 4]; });
  return { ...rest, glyphs };
}

export const slimPage = P => ({ ...P, lines: P.lines.map(slimLine) });
export const expandPage = P => (P.lines ? { ...P, lines: P.lines.map(expandLine) } : P);
