// jpeg.mjs — a strict baseline-JPEG entropy decoder that says WHERE a file
// stops making sense. Pixels are not reconstructed; every MCU's Huffman codes
// are walked, and the first impossibility is reported with its byte offset:
// a bit pattern no table holds, a coefficient run past 63, a restart marker
// out of turn or missing, a marker before the last MCU, data after it.
//
// JPEG carries no checksum, so this is the next best oracle for a decoded
// body read with less than certainty: a wrong base64 character flips 6 bits of
// entropy-coded data, and the Huffman walk derails within a few bytes of it.
// `walk(bytes).errorAt` is how far a candidate reading stays consistent — the
// reading that gets furthest is the one to keep (repair.mjs, the R1 reader).
//
//   walk(bytes) → { ok, kind: 'baseline'|'progressive'|…, w, h, mcus, decoded, errorAt, why }
export function walk(b) {
  const r = { ok: false, kind: null, w: 0, h: 0, mcus: 0, decoded: 0, errorAt: 0, why: '' };
  const fail = (at, why) => Object.assign(r, { errorAt: at, why });
  if (b[0] !== 0xFF || b[1] !== 0xD8) return fail(0, 'no SOI');
  const dc = [], ac = [];                      // Huffman tables: Map(code length·code → value) per id
  let comps = null, ri = 0, hmax = 1, vmax = 1, o = 2;
  const u16 = i => (b[i] << 8) | b[i + 1];
  while (o < b.length) {
    if (b[o] !== 0xFF) return fail(o, 'expected a marker');
    let m = b[o + 1];
    while (m === 0xFF) { o++; m = b[o + 1]; }   // fill bytes
    o += 2;
    if (m === 0xD8 || (m >= 0xD0 && m <= 0xD7) || m === 0x01) continue;
    if (m === 0xD9) return fail(o, 'EOI before a scan');
    const len = u16(o);
    if (o + len > b.length) return fail(o, 'segment past the end');
    const seg = o + 2, end = o + len;
    if (m === 0xC0 || m === 0xC1) {
      r.kind = 'baseline';
      r.h = u16(seg + 1); r.w = u16(seg + 3);
      const n = b[seg + 5];
      comps = [];
      for (let k = 0; k < n; k++) { const id = b[seg + 6 + 3 * k], hv = b[seg + 7 + 3 * k]; comps.push({ id, h: hv >> 4, v: hv & 15 }); }
      hmax = Math.max(...comps.map(c => c.h)); vmax = Math.max(...comps.map(c => c.v));
    } else if (m >= 0xC2 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
      r.kind = m === 0xC2 ? 'progressive' : `SOF${m - 0xC0}`;
      return fail(o, `${r.kind} is not walked`);
    } else if (m === 0xC4) {
      let p = seg;
      while (p < end) {
        const tc = b[p] >> 4, th = b[p] & 15, counts = b.subarray(p + 1, p + 17);
        let n = 0; for (const c of counts) n += c;
        const vals = b.subarray(p + 17, p + 17 + n), map = new Map();
        let code = 0, vi = 0;
        for (let l = 1; l <= 16; l++) { for (let k = 0; k < counts[l - 1]; k++) map.set((l << 16) | code++, vals[vi++]); code <<= 1; }
        (tc ? ac : dc)[th] = map;
        p += 17 + n;
      }
    } else if (m === 0xDD) ri = u16(seg);
    else if (m === 0xDA) {
      if (!comps) return fail(o, 'SOS before SOF');
      const ns = b[seg], sc = [];
      for (let k = 0; k < ns; k++) { const id = b[seg + 1 + 2 * k], t = b[seg + 2 + 2 * k]; const c = comps.find(x => x.id === id); if (!c) return fail(seg, 'scan component unknown'); sc.push({ ...c, td: t >> 4, ta: t & 15 }); }
      return scan(end, sc);
    }
    o = end;
  }
  return fail(o, 'no scan');

  function scan(p, sc) {
    const single = sc.length === 1;
    const mcux = single ? Math.ceil(r.w * sc[0].h / hmax / 8) : Math.ceil(r.w / (8 * hmax));
    const mcuy = single ? Math.ceil(r.h * sc[0].v / vmax / 8) : Math.ceil(r.h / (8 * vmax));
    r.mcus = mcux * mcuy;
    let acc = 0, nbits = 0, pos = p, marker = 0;
    const bit = () => {
      if (!nbits) {
        if (marker) return -1;
        if (pos >= b.length) return -1;
        let v = b[pos++];
        if (v === 0xFF) { const n = b[pos]; if (n === 0) pos++; else { marker = n; pos--; return -1; } }
        acc = v; nbits = 8;
      }
      nbits--; return (acc >> nbits) & 1;
    };
    const huff = map => {
      let code = 0;
      for (let l = 1; l <= 16; l++) { const x = bit(); if (x < 0) return -2; code = (code << 1) | x; const v = map.get((l << 16) | code); if (v !== undefined) return v; }
      return -1;
    };
    const bits = n => { let v = 0; for (let k = 0; k < n; k++) { const x = bit(); if (x < 0) return -1; v = (v << 1) | x; } return v; };
    let rst = 0;
    for (let mcu = 0; mcu < r.mcus; mcu++) {
      if (ri && mcu && mcu % ri === 0) {
        // byte-align, expect RSTn
        nbits = 0;
        if (!marker) { if (b[pos] === 0xFF && b[pos + 1] >= 0xD0 && b[pos + 1] <= 0xD7) marker = b[pos + 1]; else return fail(pos, `restart marker missing before MCU ${mcu}`); }
        if (marker !== 0xD0 + (rst & 7)) return fail(pos, `restart marker out of turn before MCU ${mcu}`);
        pos += 2; marker = 0; rst++;
      }
      for (const c of sc) {
        const nb = single ? 1 : c.h * c.v;
        for (let k = 0; k < nb; k++) {
          const s = huff(dc[c.td]); if (s < 0) return fail(pos, s === -2 ? `data ends in MCU ${mcu}` : `no DC code in MCU ${mcu}`);
          if (s > 11 || bits(s) < 0) return fail(pos, `bad DC in MCU ${mcu}`);
          for (let i = 1; i < 64;) {
            const rs = huff(ac[c.ta]); if (rs < 0) return fail(pos, rs === -2 ? `data ends in MCU ${mcu}` : `no AC code in MCU ${mcu}`);
            const run = rs >> 4, sz = rs & 15;
            if (!sz) { if (run === 15) { i += 16; continue; } break; }
            i += run;
            if (i > 63) return fail(pos, `coefficient past 63 in MCU ${mcu}`);
            if (bits(sz) < 0) return fail(pos, `data ends in MCU ${mcu}`);
            i++;
          }
        }
      }
      r.decoded = mcu + 1;
    }
    // after the last MCU: padding bits, then a marker (EOI, or another scan in odd files)
    let q = pos; while (q < b.length && b[q] !== 0xFF) q++;
    if (q - pos > 2) return fail(pos, 'data after the last MCU');
    r.ok = true; r.errorAt = b.length;
    return r;
  }
}
