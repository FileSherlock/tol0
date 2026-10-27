// ccitt.mjs — a strict CCITT Group 4 (T.6) decoder used as an oracle: does
// this stream decode to exactly `rows` rows of exactly `cols` pixels and stop
// at its end-of-facsimile-block? Pixels are tracked as change positions only.
//
// G4 carries no checksum, but it is unforgiving: every row is coded against
// the row above, every run must land inside the row, every row must end at
// `cols`. A wrong base64 character flips 6 bits of a page's code stream and
// the walk derails within a few rows — the candidate that decodes the whole
// page is the sender's (repair.mjs; a repair stands only when ONE does).
//
//   g4(bytes, cols, rows) → { ok, rows: decoded, errorAt: byte offset, why,
//                             eofb: the end-of-facsimile-block follows the last row,
//                             end: the byte offset just past it }

// terminating + make-up codes: [bits, run]
const WHITE = [['00110101', 0], ['000111', 1], ['0111', 2], ['1000', 3], ['1011', 4], ['1100', 5], ['1110', 6], ['1111', 7], ['10011', 8], ['10100', 9],
  ['00111', 10], ['01000', 11], ['001000', 12], ['000011', 13], ['110100', 14], ['110101', 15], ['101010', 16], ['101011', 17], ['0100111', 18],
  ['0001100', 19], ['0001000', 20], ['0010111', 21], ['0000011', 22], ['0000100', 23], ['0101000', 24], ['0101011', 25], ['0010011', 26],
  ['0100100', 27], ['0011000', 28], ['00000010', 29], ['00000011', 30], ['00011010', 31], ['00011011', 32], ['00010010', 33], ['00010011', 34],
  ['00010100', 35], ['00010101', 36], ['00010110', 37], ['00010111', 38], ['00101000', 39], ['00101001', 40], ['00101010', 41], ['00101011', 42],
  ['00101100', 43], ['00101101', 44], ['00000100', 45], ['00000101', 46], ['00001010', 47], ['00001011', 48], ['01010010', 49], ['01010011', 50],
  ['01010100', 51], ['01010101', 52], ['00100100', 53], ['00100101', 54], ['01011000', 55], ['01011001', 56], ['01011010', 57], ['01011011', 58],
  ['01001010', 59], ['01001011', 60], ['00110010', 61], ['00110011', 62], ['00110100', 63],
  ['11011', 64], ['10010', 128], ['010111', 192], ['0110111', 256], ['00110110', 320], ['00110111', 384], ['01100100', 448], ['01100101', 512],
  ['01101000', 576], ['01100111', 640], ['011001100', 704], ['011001101', 768], ['011010010', 832], ['011010011', 896], ['011010100', 960],
  ['011010101', 1024], ['011010110', 1088], ['011010111', 1152], ['011011000', 1216], ['011011001', 1280], ['011011010', 1344], ['011011011', 1408],
  ['010011000', 1472], ['010011001', 1536], ['010011010', 1600], ['011000', 1664], ['010011011', 1728]];
const BLACK = [['0000110111', 0], ['010', 1], ['11', 2], ['10', 3], ['011', 4], ['0011', 5], ['0010', 6], ['00011', 7], ['000101', 8], ['000100', 9],
  ['0000100', 10], ['0000101', 11], ['0000111', 12], ['00000100', 13], ['00000111', 14], ['000011000', 15], ['0000010111', 16], ['0000011000', 17],
  ['0000001000', 18], ['00001100111', 19], ['00001101000', 20], ['00001101100', 21], ['00000110111', 22], ['00000101000', 23], ['00000010111', 24],
  ['00000011000', 25], ['000011001010', 26], ['000011001011', 27], ['000011001100', 28], ['000011001101', 29], ['000001101000', 30],
  ['000001101001', 31], ['000001101010', 32], ['000001101011', 33], ['000011010010', 34], ['000011010011', 35], ['000011010100', 36],
  ['000011010101', 37], ['000011010110', 38], ['000011010111', 39], ['000001101100', 40], ['000001101101', 41], ['000011011010', 42],
  ['000011011011', 43], ['000001010100', 44], ['000001010101', 45], ['000001010110', 46], ['000001010111', 47], ['000001100100', 48],
  ['000001100101', 49], ['000001010010', 50], ['000001010011', 51], ['000000100100', 52], ['000000110111', 53], ['000000111000', 54],
  ['000000100111', 55], ['000000101000', 56], ['000001011000', 57], ['000001011001', 58], ['000000101011', 59], ['000000101100', 60],
  ['000001011010', 61], ['000001100110', 62], ['000001100111', 63],
  ['0000001111', 64], ['000011001000', 128], ['000011001001', 192], ['000001011011', 256], ['000000110011', 320], ['000000110100', 384],
  ['000000110101', 448], ['0000001101100', 512], ['0000001101101', 576], ['0000001001010', 640], ['0000001001011', 704], ['0000001001100', 768],
  ['0000001001101', 832], ['0000001110010', 896], ['0000001110011', 960], ['0000001110100', 1024], ['0000001110101', 1088], ['0000001110110', 1152],
  ['0000001110111', 1216], ['0000001010010', 1280], ['0000001010011', 1344], ['0000001010100', 1408], ['0000001010101', 1472], ['0000001011010', 1536],
  ['0000001011011', 1600], ['0000001100100', 1664], ['0000001100101', 1728]];
// extended make-up codes, shared by both colours
const EXT = [['00000001000', 1792], ['00000001100', 1856], ['00000001101', 1920], ['000000010010', 1984], ['000000010011', 2048], ['000000010100', 2112],
  ['000000010101', 2176], ['000000010110', 2240], ['000000010111', 2304], ['000000011100', 2368], ['000000011101', 2432], ['000000011110', 2496],
  ['000000011111', 2560]];
const table = list => { const m = new Map(); for (const [b, r] of [...list, ...EXT]) m.set((b.length << 16) | parseInt(b, 2), r); return m; };
const TW = table(WHITE), TB = table(BLACK);

export function g4(bytes, cols, rows, onRow = null) {
  let pos = 0, bit = 7;                                   // reading bit `bit` of bytes[pos]
  const fail = (why, r) => ({ ok: false, rows: r, errorAt: pos, why });
  const read = () => { if (pos >= bytes.length) return -1; const v = (bytes[pos] >> bit) & 1; if (--bit < 0) { bit = 7; pos++; } return v; };
  const peekCode = () => { const p0 = pos, b0 = bit; return () => { pos = p0; bit = b0; }; };
  // a run of the given colour: make-up codes then one terminating code
  const run = black => {
    const T = black ? TB : TW;
    let total = 0;
    for (;;) {
      let code = 0, len = 0, r;
      do { const x = read(); if (x < 0) return -1; code = (code << 1) | x; len++; r = T.get((len << 16) | code); } while (r === undefined && len < 13);
      if (r === undefined) return -2;
      total += r;
      if (r < 64) return total;
    }
  };
  let ref = [cols, cols];                                 // changes of the reference row (all white): sentinel pairs
  for (let row = 0; row < rows; row++) {
    const cur = [];
    let a0 = -1, black = false;
    let i = 0;                                            // first change on ref right of a0: only moves right
    while (a0 < cols) {
      // b1: first change on ref right of a0 whose colour starts opposite to a0's colour; b2 the next
      while (i < ref.length && ref[i] <= a0) i++;
      const j = (i & 1) === (black ? 1 : 0) ? i : i + 1;
      const b1 = j < ref.length ? ref[j] : cols, b2 = j + 1 < ref.length ? ref[j + 1] : cols;
      // mode
      let mode = null;
      const restore = peekCode();
      const c1 = read(); if (c1 < 0) return fail('data ends', row);
      if (c1 === 1) mode = 0;                                               // V0
      else {
        const c2 = read(), c3 = read(); if (c3 < 0) return fail('data ends', row);
        if (c2 === 1) mode = c3 ? 1 : -1;                                   // VR1 011 / VL1 010
        else if (c3 === 1) mode = 'H';                                      // 001
        else {
          const c4 = read(); if (c4 < 0) return fail('data ends', row);
          if (c4 === 1) mode = 'P';                                         // 0001
          else {
            const c5 = read(), c6 = read(); if (c6 < 0) return fail('data ends', row);
            if (c5 === 1) mode = c6 ? 2 : -2;                               // 000011 / 000010
            else { const c7 = read(); if (c7 < 0) return fail('data ends', row);
              if (c6 === 1) mode = c7 ? 3 : -3;                             // 0000011 / 0000010
              else { restore(); return fail(`no mode code in row ${row}`, row); } }
          }
        }
      }
      if (mode === 'P') { a0 = b2; continue; }
      if (mode === 'H') {
        const r1 = run(black), r2 = r1 < 0 ? r1 : run(!black);
        if (r1 === -1 || r2 === -1) return fail('data ends', row);
        if (r1 < 0 || r2 < 0) return fail(`bad run in row ${row}`, row);
        const s = a0 < 0 ? 0 : a0, a1 = s + r1, a2 = a1 + r2;
        if (a2 > cols) return fail(`run past the row in row ${row}`, row);
        cur.push(a1, a2); a0 = a2; continue;
      }
      const a1 = b1 + mode;
      if (a1 < 0 || a1 > cols || a1 <= a0 && !(a0 < 0 && a1 === 0)) return fail(`vertical code off the row in row ${row}`, row);
      cur.push(a1); a0 = a1; black = !black;
    }
    // the row ends exactly at cols; its changes become the reference
    const changes = cur.filter(x => x < cols);
    for (let k = 1; k < changes.length; k++) if (changes[k] < changes[k - 1]) return fail(`changes out of order in row ${row}`, row);
    if (onRow) onRow(row, changes);
    ref = [...changes, cols, cols];
  }
  // EOFB (two EOLs: 000000000001 ×2), then padding to the byte
  let eofb = true;
  for (let k = 0; k < 24 && eofb; k++) if (read() !== (k === 11 || k === 23 ? 1 : 0)) eofb = false;
  return { ok: true, rows, errorAt: -1, why: '', eofb, end: bit === 7 ? pos : pos + 1 };
}
