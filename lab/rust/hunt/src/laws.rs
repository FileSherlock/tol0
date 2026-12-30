// Map coverage to page bytes. Keep the order of LAW_NAMES in
// lab/families.mjs. Certification compares hits in sweep order.
//
//   fz       MuPDF blends black over white (docs/LAWS.md §2).
//   src      Source over without the >>7 correction.
//   fzLin    fz plus the producer's +1 adjustment on light bytes (§4).
//   srcLin   src with the same adjustment.
//
// fzLin254 and mid match fzLin at all 256 coverages. Keep the names in
// the family records but skip duplicate searches.
//
// Use each table's cov_min to measure bounds. It is the first coverage
// with output below pgm.INK (250). Counting the 250–254 fringe can
// widen a glyph by 1–2 px and reject it before byte comparison.

pub const N_LAWS: usize = 4;
pub const LAW_NAMES: [&str; N_LAWS] = ["fz", "src", "fzLin", "srcLin"];

pub struct Laws {
    pub luts: [[u8; 256]; N_LAWS],
    pub cov_min: [u8; N_LAWS],
}

fn lin(v: i32) -> i32 { if (128..=254).contains(&v) { v + 1 } else { v } }

pub fn build() -> Laws {
    let fz = |c: i32| (255 * (256 - (c + (c >> 7)))) >> 8;
    let fns: [&dyn Fn(i32) -> i32; N_LAWS] = [
        &fz,
        &|c| 255 - c,
        &|c| lin(fz(c)),
        &|c| lin(255 - c),
    ];
    let mut luts = [[0u8; 256]; N_LAWS];
    let mut cov_min = [0u8; N_LAWS];
    for (li, f) in fns.iter().enumerate() {
        for c in 0..256 { luts[li][c] = f(c as i32) as u8; }
        let mut c = 0usize;
        while c < 256 && luts[li][c] >= 250 { c += 1; }
        cov_min[li] = c as u8;
    }
    Laws { luts, cov_min }
}
