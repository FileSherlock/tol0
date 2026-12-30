# The laws

Every read this toolkit certifies is a claim that a re-rendered glyph equals the
page's pixels. That claim rests entirely on the handful of laws below. They were
measured, not read off a specification, and each one names how to measure it
again — because a written constant is a copy, and copies go stale.

## 1. The pen lattice

mupdf's `fillText` cannot place a pen anywhere. Sweeping one whole pixel of pen
travel in 1/64 steps and counting **distinct rasters** (Carlito `m` at 16 px,
mupdf 1.28, 2026-07-26):

| axis | distinct rasters over 1 px | means |
|---|---:|---|
| x | 5 | snaps to the nearest **¼ px** — 4 phases, and the 5th image is phase 0 one pixel over |
| y | 2 | rounds to the nearest **whole pixel** — no subpixel y at all |

SAD against the on-integer render, same glyph:

| offset | +⅛ | +¼ | +½ | +¾ | +1 |
|---|---:|---:|---:|---:|---:|
| x | 2856 | 2856 | 5774 | 8239 | 9978 |
| y | — | **0** | 4538 | 4538 | 4538 |

y = 28.5 is byte-identical to y = 29 (SAD 0) and differs from y = 28. The
asymmetry is real, and it **supersedes the "8 snap phases" this project worked
from for months: it is 4.**

Consequences that are load-bearing elsewhere: `fontgen --phases-y 0` is the
producer-certified setting (see [FONTS.md](FONTS.md) for what a legacy
`0,0.5` set is, and why it will not regenerate); the `y-phase 32/64` row of the
cert is *expected* to differ, and the day it stops, mupdf changed.

FTClone has no such limit — it places pens on any 1/64, which is the whole
reason it exists: a real search over pen lattices is impossible through
`fillText`.

**Re-measure:** `npm run certify:ftclone` prints the lattice on every run
(`probeLattice` in [../ftclone/certify.mjs](../ftclone/certify.mjs)) and names
any pair other than 5 / 2 as UNEXPECTED.

## 2. Coverage → alpha → page byte

The FreeType smooth rasterizer produces 8-bit coverage per pixel; mupdf
composites black over the canvas in integer math:

```
e   = cov + (cov >> 7)         // 0..256 — the >>7 is what makes cov=255 opaque
dst = (dst * (256 - e)) >> 8
```

That is the whole blend law. It is certified rather than believed:
`npm run certify:ftclone` renders **1,128 glyphs per pipeline** — TTF against
mupdf and CFF against mupdf's builtin Courier — with **0 differing bytes**.

Two properties the reader depends on:

- **Repeated draws just apply it again.** Measured 12/12 exact over 4 glyphs × 1,
  2, 3 draws. This is what lets the scanner blend an accepted glyph into its
  canvas and keep matching against real composites.
- **It is monotone in `dst`.** A pixel that stays under the dark threshold for
  every possible canvas state can be settled without knowing what comes next.

## 3. The law, read backwards

Reading is that law inverted, one glyph at a time, left to right:

> at the leftmost unexplained ink column, try every (glyph, ¼-px x-phase) whose
> first ink column lands there; `predicted = blend(explained canvas, coverage)`;
> accept only if `predicted == page byte` **exactly**, on every ink pixel of the
> glyph. Pixels a later glyph may darken are held *pending* and settled when it
> is blended in. Accept whichever candidate explains the most ink.

The pen positions come out on the ¼-px lattice for free — nobody tells the
reader §1; it falls out of the search. A line is **CLEAN** when every non-object
ink pixel in its band was explained this way: `fails.length === 0` and
`residual === 0`. That is the certificate, and it is the only thing this project
sells.

`TOL` relaxes the compare to `|Δ| ≤ TOL`, and to `2 × TOL` on composite pixels,
where two curves' rasterizer deviations compound. It defaults to 0. It is part
of the proof and not a knob — see [METHOD.md](METHOD.md) rule 5.

## 4. Producer post-laws

The blend law is the producer's rasterizer. Some producers then do one more
thing to the page, and the reader has to model it or nothing matches.

**Linear (the eDiscovery producer).** Glyph raw alpha bytes composite
multiplicatively in 255-space with floor, and the page byte carries **+1 per
contributing light pixel** — light iff the raw byte ∈ [128, 254]. Sets that need
it are tagged `linear` in the registry and baked at generation time
(`fontgen --linear`); the scanner keeps a per-pixel shift count so raw space
stays recoverable from page space.

**Palette quantization.** Some pages (v4, `email` P1) are palettized at the end:
the page byte is the **nearest available gray** to the ideal render, ties toward
darker. The available set is read off the page itself — every actual page byte
is in it by construction, so palette grays are fixpoints. Scan canvases stay in
original space, because the producer quantized *once, at the end*, and every
prediction-vs-page compare goes through the map.

### The palette step is libimagequant

*Nearest entry* is right for black text and nearly right for everything else.
What is left over is one pixel here and there, and it was the most common reason
why an e-mail in Times 12 pt was not certified: 176 of the 380 open lines in
documents short by one or two, nearly all underlined blue links (2026-12-27).

**The underline has nothing to do with it.** One footer, `… e-mail to
jeevacation@gmail.com, and`, is printed at the same pens in hundreds of
documents, so the same ideal pixels went through many palettes. Of its some 960 blue
pixels all are exact in 433 prints of 601, and in the others nearly always all but one,
mostly in one of two places:

| place | ideal | page | when the palette has … | then | otherwise |
|---|---|---|---|---:|---:|
| left of the `i`-dot's last row | 255,255,255 | 254,254,254 | 208 and 213, nothing between | 94 of 102 prints | 3 of 499 |
| the `v`'s stem | 14,14,238 | 10,10,237 | 10 and 18, nothing between | 63 of 65 | 4 of 536 |

Both are what **libimagequant** does, the library in pngquant:

- **Entries are compared in a gamma space**, each channel as
  `(v/255)^(0.5499/0.45455)`, all three weighted alike. By plain distance
  14,14,238 is nearer to 18,18,238 (32 against 33); there it is nearer to
  10,10,237. For grays one apart the two agree, *ties toward darker* included.
- **What an entry misses a pixel by is handed on** to the neighbours: 7/16 ahead,
  3, 5 and 1/16 in the next row, row by row in zig-zag, the page's even rows from
  left to right. Error diffusion, but damped twice: by 15/16 and a contrast map
  (little at edges, more in a long run of one entry), and an incoming error whose
  squares sum to less than 2/65536 (3.1 · 10⁻⁵) is dropped. The `i`-dot's 211 goes to
  213; with a share from the row above, 3.2 to 6.2 · 10⁻⁵ reach the white pixel beside
  it, and it comes out as 254.
- **Black text passes nothing on.** A palette has 170 to 180 grays, so a gray is
  one off at most. A blue ramp has entries 3 to 5 apart. That is why it was
  always the links.

| prints of the footer (601, in 484 documents) | reproduced to the last pixel |
|---|---:|
| nearest entry by plain distance | 433 |
| nearest entry in gamma space | 488 |
| … errors handed on, without the contrast map | 0 |
| … with the map, but not its second step (long runs) | 464 |
| the whole step | **598** |

The three left differ in one pixel each, at the edge of the window that was
redrawn. Nothing was fitted: the constants are the library's. Two variants are
ruled out by the same prints: weights per channel (as in its later versions) break
36 footers that are right without them, and running the rows the other way breaks
all of them.

**What the reader does with it** (`producerPalette`, `redrawLine`, `settleLine`).
The strict scan stays as it is and is asked first. Only a line it leaves open, on a
page of at most 256 colours, comes here:

1. the glyphs read, or those a looser scan *proposes*, are drawn in their pens'
   colours, and the rows go through the palette step;
2. a pixel that comes out exactly as the page has it may take its ideal byte;
3. the **strict** scan reads the line again. The result stands if the line is then
   certified (or gaps are filled and nothing else moved) and if its own redrawing
   still gives every pixel it leaned on.

**A line the strict scan cannot even start** (2026-12-28). In coloured text the step moves pixels everywhere, so
no letter is exact, no baseline is found, and the line never came to the redrawing: `More for your
amusement:` (EFTA00104754). On the second look at the inks (§9) a loose probe (2, then 4 levels) may name font and
baseline, loose scans propose letters, each helped by the pixels the redrawing has shown so far, and steps 1 to 3
decide as before. Only the whole line counts here. The loose scan's word is never taken: a line of which one pixel is not given by the
step stays unread.

A pixel off by one that the step does not produce stays unexplained: this is no
tolerance. Lines that needed it carry `dithered`, the number of such pixels, and
`moved`, which they are: `[x, y, lo, hi]`, the ideal bytes each may stand for. The
app's pixel view compares by them.
`tools/bulk.mjs compare --lines` and `tools/lookup/runs-diff.mjs` count them.

**Limits.** The palette is read off the page, so an entry no pixel uses is not
known. Ink the reader did not read (another line, a picture) goes in as the page
shows it. Pages of the linear producer have another palette step and are left alone.
A page whose colours were read or taken off and are not at hand (`rgb` missing) has no
palette here: its grays are not all of its entries. The app passes its colours since
2026-12-28 (`BlindOCR.whitenColored`), on pages of at most 256 colours.

**Re-measure:** `node test/engine.test.js` ("producerPalette", "a pixel the palette
step moved"). The entries in those tests are the corpus's, the rasters made up.

## 5. Colour, and why the raster mode is not a detail

The certificate only means something over ink the producer drew in neutral
black, so colour is whitened away before band-finding. How well that works is
decided by the raster the cache holds:

| mode | payload | colour test |
|---|---|---|
| 1 | u8 gray | none needed |
| 3 | u16 R+G+B sums **+ u8 per-pixel channel spread** | real colour = spread ≥ 4; the whitening flood then spreads only through spread ≥ 1 pixels (coloured AA fringes); spread 1–3 is channel jitter and rounds back to neutral. **Read, no longer written** since §9 |
| 4 | u8 R, G, B per pixel | §9: coloured text is read as coverage through its pen; the rest is whitened by the mode-3 rule |
| 2 | u16 sums only | forces the legacy test *neutral iff sum ≡ 0 (mod 3)* |

Mode 2 is not merely coarser. On the `nimbusrom` gate document it floods whole
letters white: **38 □ became 472 □**, and 13,034 glyphs became 4,957. That is
why `rasterize-mupdf.mjs` emits **mode 3 for any multi-component image**, and
why this is written down instead of left as a constant in the writer.

## 6. Size, em64, and advances are two numbers

The raster matrix is 26.6 fixed point: `em64 = trunc(size × 64)`. The advances
are **not** bound to that truncation, and collapsing them was a real bug.

`report.pdf`'s body is 8 pt at 96 dpi = 10.6666… px. The matrix truncates to
em64 **682**; every advance is a multiple of 10.6666…. Deriving `SIZE_PX =
EM64/64` made all 107 advances wrong by up to 0.011 px — small, and fatal by the
end of a line. `fontgen --size` keeps the size it is given and truncates only
the matrix.

## 7. The page is decoded, never rendered

`tools/rasterize-mupdf.mjs` decodes the producer's **own embedded page image**.
Rendering the PDF would invent pixels with a rasterizer that is not the
producer's, and there would be nothing left to certify against. This is why a
`--pdf` must be in the raster cache before it can be read, and why the reader
has no rendering path at all.

## 8. Redaction boxes: a black body, and edges that keep the glyph

A redaction box is a filled **black** rectangle drawn **last**, over the text.
Boxes overlap and connect into other shapes, but the body is always black and
only the boundary lines carry the box's partial alpha. Measured on
EFTA00434905 p1 and on `report`'s page (2026-09-03):

| zone | what the page byte is | evidence |
|---|---|---|
| body | 0 | none — the ink under it is destroyed |
| edge line (near-constant, ≥ 160) | `(gb · k) >> 8`, with `(255 · k) >> 8 = edge` | a composite of the glyph's own byte `gb` and the bar's alpha complement `k` |
| open page beside the box | `gb` | the glyph's ink, 0–2 columns of it when the box was placed a pixel short |

The order matters at the byte level: predicting the glyph drawn *over* the bar,
`(edge · (256 − e)) >> 8`, is 1 off on about half the bytes (the `>` against
EFTA00434905's right bar reads exact under bar-last and fails under glyph-last).
Under the linear law the composite is a product with one shift per light
contributor and reads the same either way — verified byte for byte on the
clipped `S` of `report`, where the bar's 196 edge over the S's second column
gives 171 / 24 / 38 / 0 / 24 / 177 … exactly.

What the reader does with it (`detectObjects`' EDGE MODEL, `scanLine`): edge
cells are prior ink the scan composites against, never anchors and never
residual; a glyph mostly under a body is accepted **only** when every visible
pixel is byte-exact, none is pending, at least one complete ink column of its
own lies on the open page, it accounts for every unexplained pixel of its
anchor column, and it is the *only character in the pool* that fits — 4,516
candidates were tried against `report`'s S and one fitted. Edge composites
support a read but never make a glyph *visible*: a `.` whose whole body sits
in an edge column is not a visible period. If two characters in the pool fit,
the reader refuses the reading.

**A clipped character with fewer than three open pixels is unproven.** A
small pool can leave just one match even when only one pixel shows. Keep the
character in the transcript and flag it, including punctuation. On a clipped
glyph, `exact` includes matches through the edge, `visible` counts only
matches on the open page, and `unproven` is true when `visible < 3`. A
false flag only means the character cleared this floor. Neither that nor
a pixel-clean line proves identity.

The app's reader exposes these counts as `clip` (hidden) and `visible`
alongside `unproven` on the entry. Saved reads keep the existing
`[character, pen, hidden]` tuples. A line's `barEvidence` lists
`{index, visible, unproven}` for each clipped character. The zero-based
index refers to `glyphs`, before spaces are added or ligatures expanded.
An older clipped tuple without this field needs a fresh read to tell.

The claim tester leaves a width unknown if either neighbour is unproven.
It can still use the other neighbour to place a pixel test. Skipping the
doubtful character and measuring to the next one would change the gap.

**Dark edges are body.** An edge byte under 160 means the bar covers the
column by 40 % or more; the glyph survives compressed into 0..edge, and there
the box compositor's rounding is not the glyph compositor's — a Courier `J`
under a 150 edge predicts 147 where the page holds 148, a Times-bold `g`
under a 101 top row predicts 40 for a 41. One byte in a 0..74 range is a large
error, so dark edges carry no evidence by default — for a single glyph; a
list of names is judged there with that byte of slack (below).

**Colour under an edge is under the bar** (2026-12-27). Of 93 open lines beside a
bar, 57 had every letter and 7 to 20 pixels over. They were not remnants of
letters: they were the bar's own soft edge, a whole column (165 on every row) or its
last row (153), which `detectObjects` had not taken for one. In each case the bar
hides a **link**. Drawn last, the bar lets blue ink show through its edge as a tint,
`91,91,148` where the edge is 153; no pen explains a tint, so `colourInk` wiped it to
white, and an edge with two white holes in 19 rows misses the vote (nine cells in ten
are ink). Three rules, all of them *the bar is drawn last* carried through:

- a cell that lost a colour counts as **ink** in the edge's vote. The edge must
  still show its one byte on a third of its rows (a column) or 60 % (a row). For the
  scan such a cell is no evidence, like the body.
- **black with a tint stays black** beside black: `0,0,4`, in the row where the bar
  covers a link by 98 %. Wiped to white it cut that row off the bar.
- an **underline that ends at a bar** (`mailto:████`) stays an underline outside it.
  The two are one dark run, and the bar's object took the run whole.

**The edge's own byte went through the palette too.** A soft side is a multiple of
15 and a soft top or bottom one of 17 (§11's 17 × 15 grid): 165, 180, 195, 210 …; 153,
187. A palette without a 195 shows 194, and the reader, taking 194 for the edge,
predicted every glyph cell under it one too dark (188, 137, 173 for the page's 189,
138, 174). It now asks every k the page would show as that byte, and **one** k has to
give all the cells the glyph has on it. That read the `<` or `>` right at the bar on
12 of 14 lines. Those lines had certified *without* it before: a narrow blot that
touches a bar was a *fragment* of the hidden word and did not count against a line. Now
it is one only if it can be the rest of a hidden letter, by the rule below; `boxFrags`
lists them.
Coloured ink under an edge is not judged by this at all (the edge scales its colour, not
its coverage): such cells are no evidence for a glyph read through a pen. That goes for the ones that look too dark as well (2026-12-29):
they waited for a later letter to explain them, and a letter cut by a bar may wait for nothing, so the `$` of `███$3000` was never read (EFTA00842046).

Ink that is not the edge's is what it was: a □, leftover, or a fragment. **Re-measure:**
`node test/engine.test.js` (the tests on a bar over a link and on its palette edge).

**A fragment lies on the bar's own rows** (2026-12-27). A blot under 13 px wide beside
a bar is the rest of the redacted word, destroyed by the document and not unread. The
test took any bar within three rows, also the bar of the *next line*, and a whole letter
standing on that bar's top went uncounted: `jeevacat on@gma l com` certified without its
`i`, `i` and `.`. A fragment now has to be one of these, and everything else is a □:

- ink within the rows of a bar it touches, three more above and below for the tips, and
  reaching the bar: with white paper between, it is text;
- ink under the baseline that hangs from this line's own bar, the tail of a hidden `g`;
- a table's line, at most three pixels wide and running through the whole window or from
  one object into the next, which no letter does.

**And it is the rest of a letter most of which is hidden** (2026-12-27, later). The rule above asks
where a blot lies, not what it is, so a `>` in plain sight whose first column is under the
bar passed as a remnant and its line certified without it (EFTA00381241). Of 737 certified lines
with a blot 208 had one that was no remnant: `Cohen <`, `fa` for `fax`, `(`, an emoji. A blot
of three open pixels or more is now held against every letter of the pool. It is a remnant if
one fits all its open pixels with more than half of its ink hidden, and none fits with less.
What fits nothing, or fits a sign half in sight or more, is a □. Two things need no letter:
fewer than three open pixels, which prove nothing, and a strip one pixel thick that lies
against the bar with every pixel, its own border.

*Hidden is what the bar's body covers* (2026-12-29). Every masked cell had counted as hidden, and the mask is wider than the bar: a margin of two
pixels round each slice, and once a box over two bars and the paper between them. `From:` passed as `From`, five of the colon's cells in a margin and
each with its own byte. A cell that shows the letter's byte and is no part of a black run of five pixels both ways is in sight. Of 38
places known to lack a sign beside a bar 37 are open since, on their line or on a row of their own (§18); the last, a `|` two pixels off its bar, is named in `boxFrags`.

Three reasons why such signs had not been read are gone as well:

- *The window ended at the bar.* A line's window is its ink and 4 pixels, and a `p` with its stem in
  sight did not fit into it. It now goes on under the bar by the width of a letter.
- *A gray wiped as colour.* 248,248,249 is a palette's entry for the gray 248. In the tip of a `<` it
  touches the blue that shows through the bar's edge, was taken off the page with it, and white
  paper refuted the sign. A pixel with hardly a colour of its own (spread under 4) that touches
  neutral ink stays.
- *An edge a byte lighter than predicted.* 1,405 signs beside a bar have 5,070 neutral cells on its soft
  edge. The composite above, cut off and not rounded, gives 5,002 of them. The rest are mostly a byte
  or two off, most of them in a `>` after a hidden link: the link's colour under the edge is unknown, and so is
  what the palette step (§4) carried over from it. Such a sign is **read, and its line is not
  certified**: its open part must be exact, half of it and 12 pixels at least, and the cells on
  the edge count as ink left over, unless the palette step explains them.

**The corner of a bar is the product of its two sides.** 187 on the top row and 135 on the
right side leave 223 where they meet (255 − 68 · 120 / 255), and 187 with 180 leave 235, as
the page has them. The mask gave the corner the byte of the row, so a `g`, `p`, `y` or
`l` that ends at a corner was refused with every other pixel right (`Au 11, 2019`,
`p ease`), and the old fragment rule hid it. A corner is now no evidence. So is the end
of a row in two shades, 137 over one bar and 187 over the next, that is nobody's edge.

**A rule inside a bar is the bar's own row.** The soft top row can be listed a second time,
as a rule, and a rule is padded by two rows on each side. Over the next line's bar
these hid the body of a comma or a full stop (`New York  NY 10022`). It has no pad now,
if the row beside it is black: the border of a gray table head keeps its pad.
The other way round, a link's underline with white paper between it and a bar *is* an
underline: only a rule that touches a bar counts as its slice, and the `.` of
`gmail.com` is read there as well. And rows of a bar with a sign glued to its side,
listed as a rule as wide as both, are none: what sticks out by less than 16 px is
no line. As a rule it hid the `"` of `" Mary ███"`.

**A bar under the letters' feet excuses nothing above them** (2026-12-30). The bar of the next row can begin right under a row's
baseline, and a comma or a full stop that runs into it was then taken for the rest of a hidden letter: `Matthew I  Menchel`,
`New York  NY`, `August 18  2017`, certified (five lines in three documents of 140 with such a bar). A bar that begins at or under the
baseline is no reason any more for two open pixels or more above it, and a rest that hangs on a bar between two letters of a certified line opens that line, if it
reaches from above the baseline to within three rows of it. What lies wholly within 2 px of the bar still proves nothing.

**A rule adds ink and takes none.** The rows of an underline are masked, and a masked
cell was no evidence at all, so a `ç` could be read for a `c`: its hook lies on those
rows. White paper there now refutes a glyph that needs dark ink.

**A bar covers no paper** (2026-12-27). Bars of two lines that touch are fused into one
object, and the pass that corrects its width knew one left and one right end for each
row. Where a row has two or three bars, the white between them went under the mask,
with whatever stands on it: `To: lvjet <███>, ███ <███>, Brice Gordon <███` was read
without the first `>,` and the second `<` (EFTA00434817 p2 y387), and nothing said so,
because masked ink is no leftover. An object with five rows or more of the same
gap (3 px and up) is now cut there first, if the gap is paper: white on half its cells. White
lettering on a dark band is a gap in the dark runs too, but 0 to 23 % white; between bars,
letters and all, it is 62 to 100 % (70 gaps on those pages). The cut
may uncover paper and nothing else: solid black that the object covered (a stroke of 16 px
and more) stays covered, whichever part its rows went to. On 26 of 521 pages (the first 400 documents
of a random 1,499, at most three pages each) the cut changes an object.
Certified lines on such pages could lack a word.

**Shadow-only reads are opt-in** (`--shadow`, `opts.shadow`): a glyph with
no ink on the open page, read from its shadow alone (at least 3 deviating
pixels, unique, and dark edges then count). On the synthetic benchmark below
they are never wrong; on the gate's *real* boxes they read one `m` right and
a `0`, a `.` and a `|` wrong — a redacted `client-ip=` beginning with `c`
came back as `0`, and a Times `m`'s serif tip in a 3-pixel shadow came back
as `.` — so the default refuses them. `report`'s second box hides the same
`S` with nothing but its shadow in a 74 edge; the reader says no to it by
default and reads it under `--shadow`.

**Re-measure:** `node test/engine.test.js` builds a page exactly this way (an
`A` mostly under a box with a 187 edge) and asserts the read, the refusals and
the exactness of a glyph merely touching the edge. `tools/clip-bench.mjs`
paints boxes over one known glyph per line of a certified page, bar-last
through the law, and counts right / wrong / refused per amount of leak
(2026-09-03, edges 196 · 165 · 119 · 74 · 52, `open` = leaked columns):

| page | open 0 (shadow only) | open 1 | open 2 |
|---|---|---|---|
| `EFTA00751637` p1, Courier 12.36 px, 75 glyphs × 5 edges | 0 right · 0 wrong · 375 refused | 15 · 0 · 360 | 23 · 0 · 352 |
| `v3` p2, Times 16 px, 54 glyphs × 5 edges | 0 · 0 · 270 | 29 · 0 · 241 | 91 · 0 · 179 |

Refusal is the common verdict and the point: the reader reads a leaked glyph
when the leak is enough and says nothing when it is not.

**A glyph glued to a bar keeps its columns.** `detectObjects` clips a box's
rows inward to the columns dark on 8 of its rows — more than an x-height glyph
pressed against the bar can be — so a quote or a `<` bridged into a row's run
stays outside the mask. A *tall* glyph passes that floor: a `(` against a
Calibri 12 pt bar (recto-eval's synthetic seams page, 2026-10-11) has two
columns dark on 9 of the bar's 19 rows, and went under the mask with the bar
in five slices; its line certified as `The clerk ) kept`. A run of such
columns narrower than any bar (< 5 px; a one-character redaction is 9) within
two columns of a real bar's edge — a wide run holding five columns dark on
every body row — and cut off from it by a column that is not the bar's is a
glyph's. A wider stacked box's protrusion and a skewed scan's edge are
contiguous with the body and stay; columns further out (a table's vertical
line, another cell's letters) hold a crossing border's row extent as before;
a shaded cell (light rules around dark letters, no full column) keeps the old
rule — applied to it, fbimemo's 29 header cells changed. Objects change on 3
of 700 pages of recto-eval's corpus, each a glyph against a bar; gate
byte-identical.

### String hypotheses under a bar (`engine/hypothesis.js`)

The same law run the other way round, over a *short list*: given names that
already fit a bar by width, each is drawn in full where the hidden name sits
(the line's set, baseline, y-phase, the ¼-px lattice), the bar is composited
over it bar-last, and every page byte outside the body judges it —
`consistent`, `contradicted`, or `no-evidence` when the bar left nothing (a
body with no shadow in its edges).
Nothing identifies a sliver; two consistent names are a tie, and the tie is
the answer. Rules that came out of measuring it, all in the file:

- **The producer's metrics come from the page, not the set.** The set's
  advances are the generating font's; a document set in another build of the
  same face draws the same outlines at other advances, and kern pairs are
  1–2 px (Times "AT" −1.75, "WA" −0.88, "Tr" −0.50 at 16 px). `pageMetrics`
  (render.js) takes the median of next.pen − pen per glyph and per pair over
  the page's certified lines; a pair kerns at ≥ ⅜ px. Advances measured this
  way changed v3 p2's decoy list from 68 to 61 strings tying the truth's width.
- **Pens are searched, not assumed.** The first glyph within 1¼ px of the
  space estimate on the lattice, the last glyph within 1¼ px of the
  accumulated advance; a pen the set cannot draw never beats a judged one.
- **Only the bar's edge COLUMNS judge**, over the box's own rows, with the
  bar's byte taken as the column's maximum corroborated by a second row (a
  uniform stem shadows the mode, and the second unshadowed row may hold the
  bar over a glyph's 254: a `d` stem left 196 once and 194 once); its top and
  bottom rows carry the neighbouring lines' descenders and the corners where
  two bars meet.
- **Dark edges judge too, with one byte of slack.** The reader refuses a dark
  edge as evidence for a single glyph because box compositors slip a byte
  there; over a list the slip is harmless. The user's rule, measured on the
  reference bar (edge byte 74, no leak at all): strip the column's own value,
  and the nine darker pixels are the hidden name's first column — SARAH
  KELLEN hits 9 of 9 within a byte, the four other names of the width tie hit
  1 or 2 and leave 7–9 pixels unexplained. The evidence floor is 2 pixels for
  the same reason: the contradictions do the guarding.
- **What flattening does to an edge** (2026-12-22). On 1,217 bars painted over
  known text (recto-eval's school-1 pages; widths exact) the test contradicted
  the *right* text on 151 of the 387 whose edges showed anything. Not one of
  the causes was a letter:
  - *Rounding.* A light edge had no slack; programs round where the law cuts
    (182 for 181). Every edge has the byte now (`edgeRange`).
  - *The palette.* A page saved with one shows the nearest grey it has, of the
    composite **and** of the bar's own byte, so the edge's alpha is a range too.
  - *Seams.* Where two bars meet, up to two rows lie under both and are darker
    than either byte with nothing written there: destroyed (`underTwo`).
  - *Whitened colour.* A cell lighter than the bar is no composite; it is
    colour the reader took off the page (a link's underline) and neither
    judges nor votes for the bar's byte (it used to win: 255).
  - *Links.* An address under a bar is drawn underlined and blue more often
    than not, and the candidate does not say so. For a text with an `@`, `://`
    or `www.` ink in the underline's rows is not unexplained, a palette page
    may show the mean of blue's channels (46 where black leaves 38), and white
    beside the bar is no missing letter. Any other text is judged as before.
  Now 16 of 304, addresses 0 (they were 75); on the half of the pages kept
  apart while the causes were looked for 76 → 11. Where the old test had the
  right text right, other texts of the width are contradicted as before
  (34.8 → 32.2 %). What is left: the
  letter after the bar cut by it and not read, so its ink has no owner (8), a
  gap wider than a space taken for an overrun (3), and five single cases.
- **Bars cut to the text** (2026-12-23). Most bars of the big archive are the
  text's box, no padding: 24,231 of them beside a read line have their last row
  3 px below the baseline (16 px type; grey 153 in four of five), through the
  letters' tails. Bars painted that way (recto-eval `--look archive`) show
  something at 129 of 230 instead of one in four, and three causes came out
  that padded bars had hidden:
  - *The start within a quarter.* Every pen is rounded to its own quarter, so a
    text that starts between two of them has other letters rounded up than one
    that starts on either. A text few pixels speak against is laid again from
    the sixteenths around its best start.
  - *A letter nobody read*, cut by the edge the text ends on (a `>`): what
    darkens the edge and goes on outside the bar is that letter's (`goesOn`).
  - *A palette of nearly every grey*, which the reader takes for none: a grey
    the page has nowhere stands for the next one it has.
  Right texts contradicted 13 → 3 of 230 on these bars, 4 → 1 of 317 on padded
  ones; other texts of the width contradicted as before (71.8 → 71.4 %,
  22.9 → 22.4 %).
- **Two clue pixels name a letter.** Strip the bar's own byte from an edge
  column and what is left is the compositor's rounding (a byte, the slack)
  or the hidden name's overhang: on the Calibri memos the only clues are
  the last glyph's — an r's arm under a 151 edge (71 and 39), an f's hook
  under a 211 edge (172 and 192), an A's diagonal under the left edge. Two
  pixels, and every decoy that survives with the truth shares the letter
  (r-names on the Wexner bar, "Andre Assaf" on the Groff bar, A-names on
  the Mucinska bar); within ½ px of width the truth is alone on two of the
  three. A floor of 6 threw them away; at 2 the benches keep their zero
  truth contradictions, Courier's truth is consistent in 325 settings
  instead of 235 against 37 more ties.
- **An edge too dark to hold two levels is body.** The edge byte is the
  shadow's whole range (white under it is the byte, black is 0); one that
  cannot separate two levels by more than the acceptance width — edge ≤
  4·(tol + slack) — judges nothing. A 1..3 column beside a Calibri stem
  matched every name on the page, and a 7 contradicted the true one on a
  byte of JPEG ringing.
- **A match is evidence only where the page shows a shadow.** A glyph's
  faint pixel over the bar's own byte is not a measurement (the user's rule:
  strip the column's lightest pixels, judge the rest). SARAH KELLEN's 8
  "edge" pixels on the Calibri memo were 1; the reference bar keeps its 9.
- **The gap to a neighbour is a space unless the neighbour touches**
  (`line.gapLeft` / `gapRight`: 0 before a comma, after a bracket). The memo's
  lists put every bar before a comma; a space assumed there put the truth
  3 px off.
- **A name that overruns its right neighbour is contradicted** (reason
  `width`: its end plus the gap passes the neighbour's pen by over 1¼ px);
  one that ends early is not — a wider gap is a double space or a justified
  line (v3's `Seats:` sits 1.6 px before its value). Ten S-names of loose
  width on the reference bar share the S column and hide their overrun
  under the body; the width is what separates them, and it is a page
  measurement too. The fit is reported (`penFit`) for the matcher's own
  policy on names that end early.
- **Tolerance pages keep the set's metrics.** `pageMetrics` measures pens the
  reader certified byte-exactly; at tol 2 (Calibri 1.02) the pens gave
  "Lesley Groff" 76.08 px on one page and 77.91 on another where the set says
  77.24 and the bars are 77 wide.
- **The bar's own top and bottom rows judge where they are this line's**:
  strictly inside the box's columns (a corner composites two edges), within
  the reader's band rows, never where a neighbouring line inks the cell,
  and only when the row's byte holds the majority of the row (a descender
  row is ink on a fifth of its columns; the cap-top row of an all-caps word
  is a shadow end to end). A bar padded a row below the baseline shadows a
  `g` or a `y` there. Measured: every real bar seen so far (the reference,
  the two memos) is padded past the descenders, so the rows carried
  nothing; on the bench the rows added 15 decoy contradictions on the
  Courier page at no cost to the truth. A bar drawn TIGHT to its text
  (`hypothesis-bench.mjs --rows tight`) is the unsupported case: the reader
  fragments its box (`UNITED` came back nine columns wide) and a column
  shadowed on every row but one has no corroborated byte — 6 and 26 truth
  contradictions on the two pages, rows judged or not.
- **Black under an edge is destroyed**, as are the rows and columns flush to
  a box body that the reader's constancy vote did not pad (a bar no taller
  than its text): the alpha there was never measured.
- **Unexplained ink is judged in the reader's band rows**, with the neighbour
  words and the neighbouring lines' glyphs drawn as explained.

`tools/hypothesis-bench.mjs` paints a box over one certified word per line,
bar-last, with leaks of 0 / 1 / 2 columns each side and edges 196 · 165 ·
119 · 74 · 52, and tests the truth plus every word on the page whose advance
ties it within ¼ px. The gate is *truth contradicted = 0* (2026-09-05):

| page | truth consistent · contradicted · no-evidence | decoys contradicted · ties |
|---|---|---|
| `EFTA00751637` p1, Courier 12.36 px, 22 words × 15 settings | 235 · **0** · 95 | 1,942 of 2,055 · 20 |
| `v3` p2, Times 16 px, 42 words × 15 settings (2026-12-22: 595 · **0** · 35, decoys 898 · 13) | 469 · **0** · 161 | 890 of 915 · 13 |

The ties are the premise measured: `-0800` against `-0000`, `01:13:54`
against `01:12:12`, `Re:` against `To:` two columns in, `Departs:` against
`Locator:` under a dark edge — the difference is under the body. Judging the
dark edges (119 and under) doubled the truth's evidence: before it those
settings were no-evidence for every word (Courier 113 consistent, Times 168).

`tools/hypothesis-truth.mjs` runs the tester on REAL bars whose text is
known — a memo whose un-redacted source exists (`EFTA00038617`,
`EFTA01649149`: Calibri 1.02 at tol 2, 18 bars): every bar's truth and every
name of the width from Recto's list. Measured 2026-09-05: the bars are the
names' advance boxes, so the side bearings sit inside the body and the edge
columns carry the bar's own byte — except where the last glyph overhangs
its advance (an r, an f) or the first one leans out (an A): two clue pixels,
enough at a floor of 2 to make Lex Wexner and Lesley Groff consistent and,
within ½ px of width, alone. Elsewhere no name gets evidence, the truth is
never contradicted, and where the list holds it the truth is the one name
the page did not contradict (Sarah Kellen on the first memo: 9 of 9 others
contradicted, by the first column and the width). That is what the pixels
say on a bar drawn to the advance box.

**Which dark boxes are bars** (`barShapes`, 2026-11-09). `detectObjects`
types by height alone, so a logo's strokes, the black plate of a banner or a
table heading, a bullet, a thick rule and a page's border all arrive as
boxes beside the redactions — about one box in ten on a random corpus
sample. The shape tells them apart before any line is read: a bar is a
filled rectangle on paper, bounded by paper, by the text it did not cover,
or by another bar. Its solid core — what stays dark 2 px in from every side,
where glyph strokes and soft rims fall away — is a rectangle, or rectangles
stacked where bars of consecutive lines touch. A logo's or a letter's core
runs on past the box or slides along a curve; a plate's closes round its
white lettering; a lone thick rule (5–8 rows) has no text at it, where a
bar that thin shows the text it covers — the glyphs cut at its edge, the
words of its line beside it (EFTA01987274's 39 × 7 bar over an 8-pt name).
A thin box resting on a taller one is a slice of a stack and takes the
stack's verdict (2026-11-10): the black between a seal's two white letters,
cut off from the seal's core by the letters themselves, rested on a taller
piece of the seal and was a bar of its own (`synth/specs/memo.json`). On
2,617 corpus pages that turns 25 boxes from bar to dark shape — slices of
white-lettered plates, of grey panels of small text, of a photograph, the
feet of a bold headline — and no bar.
The verdict is for consumers asking where the redactions are; the reader's
mask is unchanged by it.

## 9. Coloured ink is coverage

mupdf composites a coloured pen over white per channel, in the same integer
arithmetic as §2:

```
page_c = (65280 − (255 − C_c) · e) >> 8        e = cov + (cov >> 7), C = the pen
```

so a blue glyph is the *same coverage* as its black twin, seen through the pen.
Measured on EFTA00009865 p1 (2026-09-03): the blue body pen (31, 73, 124)
reproduces **13,624 of 17,525** coloured pixels exactly, the rest ±1 per channel
(the page image's JPEG jitter), and 95 % of them have a unique black-ink byte
`(255 · (256 − e)) >> 8` — which is the byte every glyph set already holds.
The reader therefore recovers `e` from the channel with the most contrast and
reads coloured text with the sets it has (`colourInk` in
[../engine/ocr-engine.js](../engine/ocr-engine.js), shared by the CLI's
`readGray` and the app's `whitenColored`), instead of whitening it away.

What is *not* a pen's ramp is still whitened, because the certificate means
nothing over it. The pens are the page's own — dark, saturated colours that
occur fully covered at least 12 times (20 until 2026-10-11: a short
light-blue word showed its pen on 18 pixels and was whitened; over
recto-eval's 90 colour pages the lower floor changes that page alone, and
below ~10 a thin Courier link's partial coverage, repeated 9 times, becomes a
wrong pen) — and a coloured component (the same
seeds-and-flood set the whitening always took) is text when one pen explains
three quarters of its **dark** pixels within ±1. Judged on the dark core on
purpose: near white every ramp converges and any pen fits, so a halo of JPEG
chroma noise around black text would pass as text under whatever pen the page
has — it did, on `email`, until the core rule. Measured bimodal: 0.87–1.0 on
every text component of three documents, 0.15 on the DOJ seal.

Two consequences the reader lives with:

- **Rasters carry channels now.** `rasterize-mupdf.mjs` writes mode 4 (u8 RGB)
  for any colour page; the retired mode 3 (sum + spread) could whiten colour but
  not read it. Old caches still read the old way.
- **Palette pages quantize the ramp — so a coverage is a RANGE, not a byte.**
  The producer composited the pen over white and *then* quantized the page in
  colour. Several coverages share the surviving colour, so recovering one byte
  is a guess, and comparing against that guess is why the links first came back
  as `http //v sacentral com`. The reader instead asks which coverages the
  colour admits: per pen, walk the ramp e = 0…256, quantize each predicted
  colour to the page's own colour set (every colour on the page is an entry by
  construction — quantMap's argument for grays), and group the coverages that
  land on the observed colour. The group is contiguous and becomes a range of
  black-ink bytes, `page.bandLo/bandHi`, which ONE predicate — `acceptor` —
  applies to every compare, the unexplained accounting and the fail flood.
  Measured band widths, 2026-09-04:

  | page | converted px | mean width | max |
  |---|---:|---:|---:|
  | `email` p1 | 6,002 | 3.7 | 6 |
  | EFTA00382173 p1 | 7,761 | 3.5 | 7 |
  | `nimbusrom` p2 | 39,525 | 1.9 | 4 |
  | EFTA00009865 p1 | 18,183 | 3.0 | 9 |

  **The honest caveat:** the page's colour set is a *subset* of the producer's
  palette (only the entries that occur), so the band can be wider than the true
  one — never narrower. It can therefore admit a candidate the true palette
  would have refused; it can never lose a read. Where the page's own colours
  are dense along the ramp — an ordinary anti-aliased page — the band collapses
  to a single byte and nothing is loosened at all.
- **A prefilter may only drop what the compare would.** The scanner's row masks
  (which rows of a column are dark) were taken from the recovered byte, not from its
  band. A `j` that needs 96 in its tail was thrown out for a page byte of 98, on a
  pixel whose band is 95 to 100, and links lost their `j`, `t` or `/` before a single
  pixel had been compared (2026-12-27; `email` 4 □ → 0). The masks now take the darkest
  byte the pixel accepts.
- **The lower bar of an `=` is ink.** In a blue pen it is 164 at its darkest: no dark
  core, so it was wiped as a halo and `?id=3` kept half a sign. A pale component of up to
  24 pixels beside converted ink, with real ink in it (≤ 200 in some channel), is held to
  that pen like a dot.
- **A dot is text.** The dark-core rule that separates coloured text from
  emblem residue needs four dark pixels; the dot of an `i`, a period and a
  colon carry one or two, so they were whitened while their own word was read.
  A component of ≤ 12 px beside converted ink is that ink, and takes its
  neighbour's pen when it fits that pen — the same argument the dust rule
  makes. Without it `visacentral.com` reads `v sacentral com`.
- What still does not read is an honest □, counted apart in the summary as
  *coloured ink* so a document's neutral-text □ stays comparable. On `email`
  there were 14: periods and commas that sit inside an underline's ±2-row
  padding — the blanket pad rules keep on purpose
  ([§8](#8-redaction-boxes-a-black-body-and-edges-that-keep-the-glyph) made it
  adaptive for boxes only; link rows regressed when rules went adaptive, and
  did again in 2026-09: a pad shrunk to the rows that vote as the rule's AA
  read the dots and broke 12 corpus lines of 10,000, two of them clean — on
  some pages the row over an underline IS a composite zone).
- **Whitened text is lost ink, not paper.** A component whitened for want
  of a pen but shaped like text — a dark core of four pixels or more, which
  a JPEG halo never has — was simply gone, and its line could certify
  without it: a Courier e-mail's whole blue underlined URL, too thin to show
  its pen fully covered, read `The schedule is posted at for everyone.`,
  clean. `colourInk` returns those cores as `lost`; `scanLine` counts the
  ones between a line's first and last glyph, on its band and not under a
  detected object (a redaction bar's first column can carry a tint — email-2010
  p1's (1,1,10) — and is the bar's), as residual. The
  line reads as before and does not certify (2026-10-11; gate
  byte-identical).
  **Right beside the line counts too** (2026-12-28): `A. Kellerhals` was
  certified without its dark blue `Erika`, and lines ending in an emoji
  without it. Counted are the letters' own rows (ten above the baseline), up
  to 30 px from the first and the last letter. Not counted is a component
  30 px tall or more, `lost` 2: a logo, a frame, a coloured quote bar. Of 155,124
  certified lines in four samples 245 have such ink within 30 px; 190 of them
  stand beside something tall. Three dark pixels are enough there: the arm
  of a `+` before a bar. Inside the line it takes four, or three round a corner on
  the letters' own rows: the `:` of a `mailto:` that a bar cuts, and not the tail of
  a `g` hidden under a bar.
- **A whole row of it is an open row.** Where no line stands there was nobody to count the lost
  ink: `On Friday, … wrote:` in violet was wiped, left no band, and two pages were certified
  without it (EFTA00465885, EFTA00554361). `wipedRows` reports such a row as unread, just as one of black ink
  that no font reads. Not reported *here*: a stroke at most two rows high and 16 px or
  longer, a shape 30 px tall or more and what stands inside its extent (which can be text in a frame or on a panel, EFTA00487735 p1),
  a row paler than gray 191 (it has no dark core), whatever an object covers, all of which the account says since 29 December (§18); and
  what lies wholly in a bar's halo, or is one row coming out of it (the end of a hidden link's underline):
  that is the bar's, as it is for black ink. The same goes for a piece on a
  line's rows but more than 30 px from its letters: the blue full stop behind a bar (EFTA00472614). Of 2,674
  certified documents in four samples 7 lost their certificate, each rightly (2026-12-28). In the gate's
  FBI memo it brought six headings to light, `Financial Information` on a tinted panel.
- **A coloured dot or hyphen belongs to the text of its colour on its rows.**
  It is too small to choose a pen by itself, and takes the pen of the coloured ink
  near it if every pixel fits. Near was 3 px: right for the dot of an `i`,
  too little for a sign between two spaces. `arrive - about` and `Credit - 1294`
  were certified without the hyphen, `PHONE :` without the colon. With a dark pixel
  to fit by, it is 12 px along the rows (2026-12-28).
- **What survives whitening inside an emblem is the emblem's.** A seal or a
  logo is colours no pen explains — whitened — with black parts inside (an
  eagle, a ring's lettering) that survive as components no set can read and
  that share their rows with the letterhead's text: one agency seal was
  2,700 of a 69-page memo's 5,598 □ (EFTA00173953, 2026-09-23). `colourInk`
  now hands `detectObjects` its `whitened` map, and a big component whose
  padded bbox is ≥ 15 % whitened colour is masked as graphic residue. Text on
  paper has 0 % — a blue link is CONVERTED, not whitened, and keeps every
  pixel; `nimbusrom` 161 □ → 155, 17 gate documents byte-identical. What it
  does not catch: an emblem's colours that DO convert through some pen (the
  same seal converts 21 k pixels through 28 pens) — those stay □ for now.
- **A pad is don't-care, not blind.** The pad stays. But a byte that sits in a
  lone rule's pad *exactly as the glyph would leave it on white paper* is
  evidence for that glyph: the rule has no ink there, or the byte would not be
  the glyph's. `detectObjects` marks a rule's pad rows apart from its own
  (mask 4, and only for a rule with no box over, under or across it — a
  redaction's thin slice is typed `rule` too); `scanLine` counts such bytes
  for a candidate that touches no box, no bar edge, no absorbed or foreign
  cell, and leaves every other pad byte what it was. A `.` on a link's
  underline has 7 of its 9 pixels in the pad and was refused for want of
  evidence; it reads now. Fenced because it must be: unfenced, the same
  evidence tipped the clipped-glyph test into reading a `)` under a redaction
  bar. `email` 14 □ → 7, four lines gaining their dots and nothing else, 17
  gate documents byte-identical; 300 random corpus documents: 272 lines
  better, none that read clean lost, 307 dots gained, no glyph lost.

**An underline under one short word is a rule too.** The run rule wants
40 px; `not` underlined in Times 12 pt is 20, so its stroke was ink no glyph
explains (`will □not`). A strict dark run of 9–39 px is an underline when it
sits on 1–3 flat rows (each one byte ±8 along the run), the rows just above
and below are white but where a descender crosses (ink on both sides), and
the underlined word's feet are in the two rows over the clean one — not when
it is a piece of a long underline a descender broke (12 px from a rule on its
rows: masking the `htt` of an underlined `http://` moved that line's
baseline decomposition from 915/0 to 914/½, exact as read either way). Eight
rows up instead of two took the top bar of `=` signs under a redaction bar.
On recto-eval's corpus it finds fbimemo's form-field underlines (16 pages)
and nothing else real; gate byte-identical. Two rows were not enough either
(2026-11-10): a Times 12 pt `=` at pen phase 0 is two bars three rows apart,
so its top bar lies in exactly the rows a word's feet would, and the sign
went under the mask (`synth/specs/memo.json`: `56789:; ?@`). The word
must also rise from its feet — ink 5–6 rows over the stroke on a fifth of
its columns, where an `=` has paper. On 2,617 corpus pages that removes 22
short "rules" on 6 pages — pieces of a QR code and a barcode, an `ff`'s
crossbar, a table line's fragment — and leaves every read but one □ as it was.

**A pad hides no glyph.** The pad stays don't-care for reading, but not for
the certificate. A glyph mostly inside a lone rule's pad that no candidate
reads left a pixel or two outside it — absorbed — and its line certified
without it: recto-eval's synthetic `Tuesday, May 8`, underlined, lost its
comma (best pen one byte off at one pixel, at every tolerance) and read
clean. `scanLine`'s final scan now notes the pad cells each accepted glyph's
ink lies on; dark pad ink (< 160) on none of them, on the line's own
underline rows (from 3 rows over the baseline down) whose free pad cells are
white (≥ 60 % ≥ 240 — not the rule's own anti-aliasing), is residual. The
line reads as before and does not certify. Over recto-eval's 43 documents
exactly that one line changes; gate byte-identical.

An underline crosses every descender of the words it underlines, so once a
blue link is ink its underline is pieces of 1–17 px that no glyph explains;
rules of 1–2 rows are extended over the raw ink runs on their own rows within
3 px of their ends (never a box's thin slice — that moved the space-across-a-box
rule on six gate documents).

**The underline is broken where a descender crosses it, and what is left
between two breaks is still the underline.** A browser skips ink around every
descender; between the break for `@` and the break for `g` of `…@gmail.com` a
sliver survives — one pixel at 3 % coverage on the rule's row, touching the
`g`. It looked like a glyph question (a pixel where the tail of `@` meets `g`,
page 247, predicted 255) and was not: a pen sweep over all 64 sub-pixel
positions with the rasterizer clone put both glyphs exactly on the ¼ lattice
(`@` 127 of 129 pixels inside the palette band, `g` 66 of 67; one 64th either
way, half of that) and left two pixels over, both on the underline's row at the
two ends of the gap — and the same address on the same page, NOT underlined,
reads with no □. At fail time the sliver's component is the still-unread `g`
— tall, so not a rule's piece — and it was recorded. `scanLine` judges each
record again when the line is done, by its dead survivors: survivors that lie
on a rule's **own** rows (not the ±1 the fail-time test allows — the row over
an underline is the baseline row, and a glyph's unexplained foot must stay a
□), within a skip-ink gap's reach (24 px) of that rule, are the rule's.
`email` 7 □ → 4 with its transcript untouched; 300 random corpus documents:
**documents right at tolerance 0 55 → 99 (18.3 % → 33.0 %)**, 161 lines
better, none worse, no text changed, no glyph gained or lost.

### What a pen's byte can be

The colours of these pages were web or Office colours, written into a PDF with four
decimals and turned back into bytes by cutting off:

    byte = trunc(round(v / 255, 4) · 255)          (penByte)

`#888888` is 135 on the page, not 136; `#808080` stays 128; Word's `#1F497D` is 31,73,125. 55 of the
256 values cannot occur, never two in a row. 254 of 268 rows read exactly had the pen of a known web or Office
colour by this rule; with three decimals it is 214, with five 181, and no pen that reads has one of the
55 values (2026-12-28).

### The second look: gray, pale and mistaken pens

`colourInk` finds its pens before a letter is read. Three kinds of text escape it, and their rows stayed open:

- **Neutral gray.** It has no colour to start from and was compared with black letters. `#888888`, the ink of a
  signature block, stood in open rows of 100 of the 3,016 Times 16 e-mails of the four samples.
- **Colour too pale for a pen** (less than 128 below white): the violet and light blue rows that were wiped.
- **A pen taken from the palette.** The darkest entry is the mean of its cluster, often a level or two lighter than the
  pen: 129 for 128, 32,74,126 for 31,73,125. And `colourInk` asks for the nearest entry by plain distance, the producer in its gamma
  space (§4).

`otherInks` (engine) and `otherLook` (lookup) take only the rows still open, put nothing else on the page, and read
them again. So nothing that is read can change. On these rows:

1. **The pen belongs to the word.** `When  Tue Nov 13  Eastern Time` is gray, almost black (33) and gray again. A word
   shows its pen where its darkest gray comes back three times; a shorter or thinner one takes the pen of
   the nearest such word of its row.
2. **The candidates** are the values a pen can have (`penByte`) whose nearest entry, in gamma space, is that darkest
   entry; known web and Office colours first. The first one is right in 19 rows of 20.
3. **The ramp** goes through the palette in gamma space, and gives each entry its range of black-ink bytes. A
   colour the ramp cannot give gets a range no byte is in. Without a palette in the PDF the colour has to be there to the byte.
4. The strict scan reads. Where it leaves a row open on a palette page, a loose one may propose (§4).

**A pen has to be proven.** With the pen free, a dot or a dash fits some gray by itself. A pen counts once
the lines certified with it hold three letters of three kinds, anywhere on the page. `G` alone on its row is certified if a
sentence elsewhere has proven its gray, and stays open if not. A letter counts for the pen that most of its dark pixels have
(2026-12-29). Before, one pixel in its middle column was enough: the tinted edges of black letters made a group too, and 112 black
letters had proven the gray 84,84,84 (EFTA01140206 p1). A group that no letter has for its pen needs none, if the pens of the letters it
lies under give each of its pixels, or the redrawn palette step does; and it is not named.

**A wrong pen reads nothing.** 705 gray rows read again: with the right pens 705 certified, with their pens 1, 2, 3, 8, 20 and 40 levels
off, up and down, 0 of 8,460.

**Held to the page's own colours.** 8,221 certified lines were drawn again from their letters, in their pens, through the palette step (29 December,
995 pages). 7,877 are the page to the pixel, 130 need a tie (below), 209 have pixels that the redrawn step moves to just where the page has them. Three have
one to three pixels with another reason: the soft top edge of a bar over the tail of a `g` (EFTA00834067 p1), the end of an underline where it is
broken for a `g` or a `)` (EFTA00148318 p16, EFTA00551189 p2). Two (EFTA00090648 p4 and p6) have one pixel each that the reader's own redrawing gives and this one does not.
This says that the letters are right, not that none is missing. For that there is §18.

**What the cleanup had taken for debris comes back** (2026-12-29). "Nothing is passed over" stood here before, and was wrong: another check found
twelve lines certified without a sign in plain sight, `373-33  3` for `373-3313`, `Conn e` for `Connie`, `Per ETC  the`. The cleanup had
masked them before the second look began, for one of three reasons: a letter stood among letters that had been taken off as colour (15 % of its
surroundings, the rule for the rest of a picture); a comma had been given back its colour, but the mark "taken off" still counted; and a full
stop in `#888888` has 161 as its darkest pixel, where dust begins at 160. So `detectObjects` keeps a list of what it masked that is no object
(`mask._debris`), and the second look takes it back as ink, up to 30 px from the row's own ink and up to a line's height.
A grayish crumb that touches a letter taken off, and is no darker, goes through that letter's pen.

**And what no letter covers opens the line** (`uncovered`, lookup). Counted is the page's own ink on the letters' rows, from the highest one down to
the baseline, between the letters and 12 px beside them (where a bar begins there, on to 3 px behind it: the comma of `Dear ███,`, EFTA00359627), in pixels of the row's palest pen; 0.8 is too much. Only an object covers ink: neither debris
nor a pad does, and no earlier reading of the row, which had the very letter this one lacks. Not counted is a coloured line of a table, which runs on above
and below, and what another line of the row has as a □. A piece that lies against a bar with all its dark pixels is the rim of what the bar hides (§8) and is marked in `boxFrags`:
the first column of a digit after `Phone:`. A line opened this way goes on proving its pen: its letters are exact.

**A tie can go either way.** For the ideal `f4f4f5` the entries `f4f4f4` and `f4f5f5` are equally near, to the last bit, and the producer's
search takes either. The ramp gives such an ideal to both, but never
beyond a gap: a tie at 249 and one at 251 say nothing for 250. The choice is no
accident: of 13 such colours on ten pages 12 always go to the same entry, up to 584 times on a page, and one 111 times of 116. One pixel of this kind kept `Stephen Hanson` open (EFTA00399448) and nothing else kept 13 lines of
EFTA01136829; 122 certified lines on 995 pages need one.

**The check that found this asks the reader for nothing.** It knows bars, frames, underlines and pictures by their shape alone, and lists every other
piece of ink on a certified line's rows that no letter of the final text covers. The numbers are in the [report](lookup/REPORT.md#gray-pale-and-small-text).

Not read here: rows on a panel (their paper is no white), stretches of one flat colour, rows taller than 60 px. Text a rule runs through is
left out by the reader, and its line has no certificate (§14). A line read here carries `inks`, the pens of its row, and `moved`, every
pixel that stands for other bytes than the page's own, those in an underline's margin too since 29 December. (Neither list is saved.)

**Re-measure:** `node test/engine.test.js` draws "ABC" in blue and in black
through this law and asserts the converted bytes equal the black twin's, a
three-colour blob is whitened, a neutral page passes through untouched, a
quantized ramp yields a band that holds the true byte while a dense ramp
yields none, and a dot beside converted ink is adopted while a colour no pen
explains is not; and a dot resting on an underline, most of it in the rule's
pad, is read when its pad bytes are its own and refused when they are not;
and a sliver of underline left against a descender is no □ once the descender
is read, and is one where no rule runs.

## 10. The producer's law: advances, size and kerning are per document

A certified line fixes the face, the size and every pen. It does not say how
the producer arrived at the pens, and three producers of one corpus laid the
same face three ways (measured in Recto's `lab/`, 2026-09-15, every line
re-laid from every start the snap allows — `render.js solveStart`):

| document | set's hmtx advances | advances at 1/1000 em | + laid size | kerned |
|---|---|---|---|---|
| Courier New 13 px, 300 lines | 10 lines exact | **300** | 300 (s = 0.99978) | no |
| Calibri 1.02 16 px, 35 lines | 30 | **35** | 32 | no |
| Nimbus Mono 12.359 px, 154 lines | 135 | 135 | **154** at 12.36 px | no |
| Times 16 px e-mail header, 4 lines | 0 | 0 | 0 | **yes** — 4/4 with `times.ttf`'s table |
| Times 16 px affidavit, 32 lines | 10 | 10 | 13 | no — Word-made, see below |

So: a PDF carries its advances at **1/1000 em** (`/Widths`), not the font's
1/2048 hmtx the sets were generated from — Courier New at 7.8 px against
7.80127 is one lattice step by the 30th glyph; the advance size is **not**
`em64 / 64` (§6 — Nimbus Mono at 12.36 px against the set's 12.359375); and
**kerning is a property of the producer, not the face**: the same font's
table is applied on one document and not on the next, and a body may differ
from its own header. None of it is a per-glyph table — a writer who has only
the pairs the page shows cannot lay `Yo` on a page that never wrote it — so
`render.js producerMetrics` learns the law as structure (quantization, scale,
kerned-or-not, against the font's own kern table from HarfBuzz) from a page's
certified pens, choosing the hypothesis that writes the most pens back and,
on a tie, the least assumption (the PDF's quantization, no kerning, the
scale nearest 1). `layoutLine` then lays every glyph and pair the set and the
table know under that law. `test/render.test.js` tells the hypotheses apart
on synthetic pens.

**Word pages have no per-word law.** The affidavit (Times New Roman 12 pt,
justified) was written in Word, and Word does not lay the same word the same
way twice: on that page 31 of 36 repeated words come back at different pens
(`(“Subject` five ways at five starts), and a Word 365 export of the same
text, read from its exact glyph origins, does the same (26 of 38 — the PDF
carries one `TJ` per line with integer adjustments of ±3..11 thousandths of
an em after individual glyphs, and the same word gets different adjustments
at different starts). An exact solver with every character's advance and
every word's start free (Recto `lab/law-solve.py`, an LP over the ¼-px
intervals) is infeasible for the page by 0.016 px; per-word scale or
tracking, every position or advance grid from 1/2 to 1/40 px, hinted widths
at every ppem 8–400, and the font's kern table all fail; the character
advances the lattice split reads off the pens (`lab/effadv.py`) differ from
hmtx by up to 5/1000 em (`m`) and from Word 365's own table in a different
pattern. So the positions are a function of the producer's layout state, not
of the text, and a writer that has only the page cannot lay a new word
pen-exact on such a page — the producer itself would not. The law learned
here (1/1000 em, the scale, kerned or not) writes 98 % of the page's pens and
is the deterministic part; the rest is Word's rounding, ≤ one lattice step on
~2 % of glyphs. Measured 2026-09-15 with Recto's `lab/source-compare.py`,
`lab/repeats.py`, `lab/word-fit.py` on the user's own Word exports rendered
through mupdf at 96 dpi (which the reader certifies 28/33 lines of, so the
corpus pipeline is that one).

**How the pens come about: `engine/producer-rule.js`** (2026-12-19/20). The law
above says what a producer's advances are. It does not say where the rounding
goes, and laid as one run with rounded pairs a page comes back for 92.5 % of
its stretches and 43 % of the pages whole (1,341 pages this reader reads
perfectly, laid again from their text: `../recto-eval`, `recreate.mjs`). The
pages hold more:

- **Two layers** (the corpus's e-mail pages, a browser printing to PDF by the
  look of it: layout in 1/64 px, a new text position wherever a glyph does not
  stand where the widths put it). The *layout* is exact — the font's advances
  and kern pairs in font units, pairs with a space included. The *pen* moves by
  the PDF's whole-number widths and is put back at the exact place, unrounded,
  at every kerned pair. A new *run* — a link (an address, a URL), the text
  after one, another face — starts where the run before it started plus that
  run's exact width, to 1/64 px. So the rounding adds up only between two such
  places. Rules `pairs` and `links`; `plain`, `words`, `rounded` are the
  one-run ways above.
- **A pen that is not rounded** (`exact`, `kerned`): a word processor writing
  every glyph where its layout has it — the pages read in the linear sets.
- **A justified line has a space of its own**: every space of the line as wide
  as every other, and nothing else about the line changes. It comes back with
  one start *and one space* (`back`, `spaceFit`).
- A page **votes** for the rule that lays most of its stretches with the face's
  space (`choose`); stretches laid by a space of their own only part a tie, for
  a free space takes up what a wrong rule's rounding adds along a line.

With the rule each page votes for, 99.5 % of the stretches and 95.4 % of the
pages come back whole; a stretch the vote has not seen, 99.4 %. What it is for:
a text that is NOT on the page — under a redaction bar — is laid into its line
by the page's rule (`hole`), and it fits when one start puts every visible
letter on both sides of the bar on its pen. The rule's tests are
`test/producer-rule.test.mjs`; Recto's seams (`hypothesis-view.js`) and its
guide (`guide/plugins/ocr-tool/README.md`) hold the rest. `render.js
layoutLine` still lays one run with rounded pairs: writing a line back by the
page's rule is the next step there.

**"Word pages have no per-word law", read again.** What was said above stands
for the affidavit as measured then. Two things are known since:

- The eight pages of the linear sets among those 1,341 are laid **exactly** —
  the font's advances unrounded, a justified line by its own space: 122 of
  their 128 stretches come back so, 66 under any rounded rule.
- Word 365's "Save as PDF" is another producer again, and its rule is known
  exactly since 2026-12-20 (`../recto-eval/probes/word/FINDINGS.md`; as pure
  functions in `engine/word-layout.mjs`, tests `test/word-layout.test.mjs`).
  Word lays a line twice. The reference layout is exact. The device layout is
  in whole units of 1/600 in: each glyph has the width Windows gives it at the
  size *written* (DirectWrite's GDI-compatible natural advance; 10 pt is
  written as 9.96), and it follows the reference lazily — a glyph moves one
  unit only when its end would stand more than 1½ units off, and every 1024
  units the two meet again. A justified line's slack is shared on a grid of
  1/4096 pt (older modes give the remainder to the first spaces, mode 15
  truncates the running share), and mode 15 takes one more word where the
  spaces shrink by no more than a quarter and by less than half the stretch
  that leaving it out would cost (the whole rule, in the numbers Word uses:
  "Where a justified line breaks" below). The PDF's 1/1000-em widths are put right by
  a `TJ` number once 3/1000 em is owed, cut towards zero — which is why the
  same word gets different adjustments at different starts, and why the file's
  pen lags the layout by up to a pixel at a line's end. Every advance and
  every break of Word's exports of the probes, and of a set made after the
  rules were fixed (78,620 of 78,620 advances; 360 of 360 paragraphs).
  An earlier line here ("every advance rounded to 1/600 in") was wrong.
- **That is not the corpus's rule.** Laid by it, 22 of the 128 stretches on
  the eight linear pages come back (90 with exact advances), and no setting of
  Word 365 gives the affidavit's `m` of 0.773 em. Which producer laid those
  pages is open; the mechanism — device widths following an exact layout — is
  the thing to try with other widths and resolutions.

- **What Word saved can be taken back to Word** (2026-12-22,
  `../recto-eval/probes/word/SOURCE.md`). The rule above is complete now for
  plain text: the line goes into the file in pieces, and each piece starts on
  the device layout again. A piece starts where the style changes, at tabs and
  hyphens, every 256 characters of a run ([where that count
  starts](#words-count)), and wherever two editing sessions of
  the document meet, a seam the page does not show. `engine/word-line.mjs`
  lays whole paragraphs so, mixed styles, indents, tabs and pictures in the line
  included: every letter of 57 generated documents to the file's last digit
  (113,902 letters). `engine/word-rows.mjs` and `word-source.mjs` run it
  backwards from the pens of a read page: a printer grid, a start and at most a
  few seams have to explain seventy letters, and the wrong grid explains none.
  Out come the writer, the margins, the paragraphs and every letter's place,
  finer than the lattice shows it; `word-docx.mjs` writes them as a Word file,
  from which Word saves the same page again. An older Word is the same rule with
  the widths Windows gave then (also in `word-tables.mjs`). So a page of Word's
  has a law after all, and new text can be laid by it, line breaks included.
  Of the archive's own Word pages two are laid that way back whole, a third by an
  older Word for the most part.
- **What Word printed has the same layout and another writer** (2026-12-22,
  `../recto-eval/probes/word/PRINTED.md`). The affidavit EFTA00018586, which no
  rule here laid until now, is Word at 1200 dpi with Windows' classic widths, put into the PDF
  by Adobe's Distiller with a two-byte font: 63 letters at a time (127 bytes),
  and a blank is a letter like any other. 205 of its 223 lines come back; before,
  none did. Asked of 15,000 random documents: nine are of this kind, nine more
  were printed through a driver that puts every letter on the printer's grid
  (300, 600 or 1200 dpi, either width table). `word-line.mjs` has them all as
  `WRITERS`, `word-source.mjs` tells them apart. One page's lines say it: with 62
  letters for 63, or 1194 dpi for 1200, they are gone.
- **A page may have been scaled or moved after it was laid.** The affidavit is
  1.0001 times itself: its letters drift by 0.06 px along every line. A
  document of 53 pages stands a sixth of a pixel to the left. `whoPrinted`
  reads both off the lines.
- **A paragraph is a second point for a bar at the end of its line**
  (2026-12-22). A filled line of a justified paragraph ends at its edge, so the
  stretch of its visible blanks measures a hidden text that has no letter behind
  it; a line starts where its paragraph's lines do. `lineEnds` says when a
  paragraph bears that out (several lines, two others of the document back letter
  for letter at that edge or start), `tryBar` then lays the line: the hidden words
  fit on 99.7 % of 378 filled lines and 99.2 % of 483 starts, about 1 % of names
  do. A ragged line has no such edge, and asked all the same it is wrong more often
  than right.
- <a id="words-count"></a>**Where Word's count of 256 starts** (2026-12-23,
  `../recto-eval/probes/word/BREAKS.md`). Besides a new run and a tab: behind a line break
  made by hand, behind a number Word sets by itself, which is no text of the paragraph (a
  typed one is), and at the top of a page. The cuts at every 512th letter stay where they
  are. On fresh probes 121 of 126 telling lines come back so, 73 without the break.
  `countRuns` counts by it. Typed or not, the page shows a number by where the text behind
  it is cut, one letter apart (`numbered`).
- **A hidden text has a width only between two places that are known** (2026-12-23).
  `tryBar` takes letters for one only right beside the black and not behind a tab, an edge
  or a start only if the black reaches it, and says why it does not answer otherwise.
  With them it asks first whether any text at all leaves every letter where it is
  (`hasRoom`, below), and lays the line with
  the cuts of the paragraph's count, hidden letters included. On 28 Word documents nobody
  had seen, bars painted on: 516 of 549 answered (417 before), the hidden word fits on
  all of them and about 1 % of others; with one place none of 353 is answered (140 before).
- **Second checks on Word pages** (2026-12-25). A sample of justified
  lines can miss the edge when the first lines of paragraphs start at
  the margin and most others are indented. For a leading 600 dpi Word
  layout with some support, `whoWrote` can check twice as many lines
  and include the indented ones in the vote. It still needs four exact
  lines and two in five. `paragraphEdge` checks small indents against
  open lines only. In older Word, adding the rounded kerning adjustment
  to the measured printer width explained four more visible lines in
  one paragraph where modern rounded widths failed. `classicKerning`
  needs two more exact lines in the paragraph and cannot lose one.

  Trying PDF breaks on every synthetic width proved too permissive.
  With letters shifted .24 pt, the check answered 78 of 114 generated
  questions. It now requires two open lines that each need at least
  two extra breaks in the paragraph layout. It rechecks up to 64 likely
  roundings on lines with letters on both sides, preserving their weights,
  the minimum room and the original per-letter limit. Tests in
  `test/word-source.test.mjs` and `test/word-breaks.test.mjs` cover the
  edited and continuous layouts, shifted letters and automatic cuts.
- **A list number can end less than one blank before its text** (2026-12-25).
  A 12 pt Times New Roman number with two digits and a period takes 15 pt.
  With a 16.75 pt hanging indent, treating its tab as a 3 pt blank adds
  1.25 pt to the width. For a covered start, `listStop` requires at least
  two agreeing visible items with the same kind of label in the same column.
  It keeps the measured position for the width check, since several printer
  units may share a quarter pixel. Once the line has passed `hasRoom`, a
  failed continuous layout may also be checked with `findEdits` at the
  same advances and tolerance as an open row, if the document shows a
  seam elsewhere ("A seam may lie under the bar", below). The three list cases that
  missed by 1.172 to 1.336 pt came within 0.097 pt. The synthetic controls
  are in `test/word-source.test.mjs` and Recto's `tests/plugins/word_source/pages.test.mjs`.
- **No text proves its own line** (2026-12-24). For a day a filled line that no made-up row
  held was taken on the word of the texts asked about: then in a list of names one that fits
  by chance proves the line and is the one that fits, and a name asked alone can get another
  answer than in the list. Now such a line is not asked, and what is said of a text does not
  depend on the others. Simulated lines with the edge known, 480 made-up names: 411 of 462
  answered, the hidden name fits on all of them; 12 of the others had been proven by a
  stranger alone.
- **What a hidden text leaves its line is three numbers** (2026-12-24): how wide it is, by
  how many units the grid has rounded it, and how many letters it has. Two texts with the
  same three leave the same line. So whether a line can be measured by is calculated, and
  no letters are drawn at random for it (`hasRoom` in `word-rows.mjs`, `word-gap.mjs`):
  1. Go through the widths around the gap in even steps (.005 pt; Distiller .02), and for each through
     the likely roundings and counts. Lay the line with each by the writer's own rule, the hidden
     letters all alike but for their rounding.
  2. Where every letter in sight stands where the page has it, that width is possible.
  3. Add the possible widths up, each for as much as rows of letters have it. Letters come
     in steps (Times: 1/18 em, .67 pt at 12 pt), so not every width is as likely:
     `p(w) = sum over the letters c of frequency(c) * p(w - width(c))`, `p(0) = 1`.
  4. The line is asked if the sum, the room for a text, is at least .0003 pt.

  Without a printer's grid only the width is left. There the line's start and what
  each blank is wider are the only two unknowns, each letter keeps them between two straight
  lines, and the line is asked if a piece of the plane is left (`plainHolds`).
  Distiller spaces the letters before the bar by the hidden ones too, and a single unit more can
  change that a lot. Some rounding then holds by luck in nearly every line, so there it takes
  more room: .003 pt inside a line, .008 pt at its end.

  31,882 bars painted on lines of the archive whose text is known, random rows → calculated:

  | | bars | asked | hidden text fits | others fit | ms a bar |
  |---|---|---|---|---|---|
  | no grid | 24,556 | 21,086 → 21,088 | 20,878 → 20,880 | 1.01 → 1.01 % | 5.9 → 2.6 |
  | printer grid | 5,582 | 4,776 → 4,768 | 4,627 → 4,635 | .74 → .74 % | 15.2 → 13.0 |
  | Distiller | 1,744 | 1,464 → 1,470 | 1,424 → 1,429 | .86 → .85 % | 26 → 75 |

  A line whose letters or edge are a little wrong is asked no more often: with the letters behind
  the bar .24 pt off 45 → 46 of 430 filled lines on a grid, with .4 pt 7 → 8; with the edge .3 pt
  off 895 → 891 of 1,464 lines on a grid, with .6 pt 894 → 873. (Distiller's filled lines by
  themselves: 65 → 78 and 75 → 65 of 238.) An edge .3 pt off cannot be seen where the
  bar ends the line: it looks like a text that much wider.

  **Steps of .005 pt on a printer's grid** (2026-12-24, the same evening). With .02, as in the table
  above, narrow rooms were passed over: of the 549 bars on Word's own files 499 were answered, 516 with
  the random rows. With .005 it is 514, the hidden word fits on all, and none of 353 with one place is
  answered. On the archive's grid lines (15 documents; random rows → .02 → .005): the hidden word fits on
  642 → 635 → 642 of 762 bars; made wrong by .24 or .4 pt behind the bar 508 → 364 → 361 of 1,290 are
  asked, by an edge .3 or .6 pt off 202 → 176 → 176 of 234. 4.0 → 7.8 ms a bar; the longest, on a line that
  is wrong, .4 s. Repeat: recto-eval `tools/word-room.mjs`, `word-justified.mjs anchors --against`.

  **A seam may lie under the bar** (2026-12-25). Where a text was edited Word starts a new piece, and
  the pen goes back to the grid: the letters behind it stand up to two units elsewhere. The page's own lines
  were always read so (`findEdits`; 41 to 69 % of the lines of the files Word saved itself need one),
  a line with a bar was not, and a right text was refused for what the seam did. Now a text
  may have seams in its line, as many as an open line may (`SEAMS`), in a document that shows
  one elsewhere (`margins.seams`), and none in any other.
  With one seam, up to the first letter behind the bar: the 157 documents of `word`,
  `word-1200`, `classic` and `classic-1200`, bars inside the line: the hidden words fit on 583 → 633 of
  657 (88.7 → 96.3 %), others .66 → .80 %. Chosen on one half of them, the other half says the same
  (87.2 → 95.4 %). A second seam brought nothing there. It hid in the mean of all writers, 98.5 %: look at
  each writer by itself.
  On 14 PDFs of the difficult list more than one does matter, a word hidden in the middle of 258 open lines, 179 answered:
  the hidden word fits on 111 with one seam, on 151 with up to four, others .80 → 1.16 %. Several of them
  were used to find the rules above, so this compares the two and is no estimate. Without the condition,
  up to four in every document, nothing more is found and others fit more often where no seam is in
  sight (7 of 1,700 instead of 5, few documents).
  **Earlier measurements with extra rounding** (2026-12-25, evening). `findEdits` takes only seams that bring
  every letter within the slack, and says nothing of one that leaves a letter a hair over it. The page's own
  rounding (.0375 pt, then added by the matcher) let that one pass, so with `findEdits` alone 20 right texts of the
  157 documents were refused that one seam had won. Both together: 707 of 733, none lost, others .77 %.
- **Where the lines do not come back, a refusal proves less** (2026-12-25). Of the right texts still refused on
  the 157 documents, all but three list items stood in lines that do not come back even open, most by .14
  to .30 pt: something moves those letters that is not known. In a document where fewer than three open lines in five come
  back (`margins.loose`) a text was given twice the slack, a quarter of a pixel. Whether the line was asked was
  still decided at the strict one. 707 → 722 of 733, others .77 → .88 %. One half of the documents
  97.7 → 99.0 %, the other 95.6 → 98.1 %. The same for every document would bring 2 more and take others
  to 1.05 %. Only for a printer's grid in a file Word saved itself.
- **An edit can change the spacing before it.** Word decides whether to use constant
  letter spacing from the first seven advances, excluding the last glyph. A short
  piece may qualify where a long one did not. `findEdits` checks both sets of pens
  and counts natural boundaries as free. On 6,000 generated lines with two edits
  the earlier search missed six and returned two placements outside the limit.
  The corrected search reproduced all 6,000. Run
  `node --test --test-name-pattern="short PDF pieces" test/word-source.test.mjs`.
  In recto-eval, `node tools/word/edit-check.mjs` compares against exhaustive
  search on shorter synthetic lines, including lines with no valid placement.
- **One limit for a Word grid** (2026-12-25, strict matching). For a PDF saved by Word on a 600 or
  1,200 dpi grid, `tryBar` marks its result `strict`. The visible letters must be within
  `EIGHTH` (0.10125 pt). The projected pens already account for rounding and the panel adds
  nothing. Each reading must span both gaps
  with its own spaces. A missing measurement cannot be replaced by the font's plain width.
  The local comparison is in recto-eval, `node tools/word/strict-matches.mjs`.
- **Count the letters that are off, not only the worst one** (2026-12-26). Held to the worst letter, the strict limit
  refused 75 right texts on the 157 documents that had fitted before (722 → 647 of 733). None of their lines
  comes back whole even with nothing covered. The errors of 1,997 open lines of `word` and `classic` say why: they lie evenly
  between ∓.094 pt, the reader's step of a quarter pixel, and about one letter in a hundred stands in the step next to its own,
  .10 to .14 pt off. No shift of the page explains it (tried from −.06 to +.06 pt). A line has some sixty letters. A text of
  the wrong width moves every letter behind the bar. So on either side of it one letter, and one more for
  every twelve or so (`astray`), may be up to .0375 pt further off (`NEXT_STEP`), and the text is judged by the others.
  Where fewer than three open lines in five come back (`margins.loose`) the limit is twice as wide, as before the
  strict one; the result says `loose`.
- **Plain widths look like a very fine grid** (2026-12-26). With a seam allowed in every line, 1,200 dpi brings back
  most lines laid by the font's own widths, and `whoWrote` took it for the writer. A real grid needs few seams: of
  the 87 documents called `word-1200`, 81 come back at least as well by plain widths without any.
  So the lines that need no seam are counted (`clean`), and plain widths win where they have as many. Where such lines do not start
  on Word's rulers, nothing says who wrote them: `source: null, why: 'plain'`, and `plain: 'exact'` names the layout, by which a bar is still measured.
  Plain widths are tried kerned too (`LOOKS`, with the fonts' tables): half of these documents are, and unkerned a hidden
  "Yo" or "To" made the right text .65 pt too wide.
  Where no grid was the writer before, plain widths have to lay three lines in five, and a printer that explains the page
  goes first (`doubt`): without that 45 printed or Distiller documents were lost to them. 280 of the 3,863 documents that are read and not set aside
  have a known layout now that had none.
- **Both together** (2026-12-26), without and with the fonts' tables (as the app asks them), bars inside the line:

  | Documents | Before (tol0 `31b19b8`): right / answered / asked, others | Now |
  |---|---|---|
  | the 157, no tables | 722 / 733 / 1,049, .88 % | 787 / 802 / 1,049, .83 % |
  | the 157, tables | 577 / 587 / 795, .82 % | 645 / 655 / 795, .77 % |
  | sample of 150, tables | 574 / 578 / 648, .85 % | 601 / 605 / 648, .83 % |
  | the 407 set aside, tables | 1,168 / 1,183 / 1,376, .93 % | 1,238 / 1,245 / 1,376, .91 % |

  The limits were chosen on the 157. Repeat: recto-eval, `tools/word-printed.mjs hide … --fonts`, see `probes/word/DOCUMENTS.md`.
- **A writer only the second look finds may be a printer's** (2026-12-25). EFTA00024230 is `word-printed`, 21 of 23 lines;
  looked at with more seams `word` reached 10 of 16 and was taken before the printers were asked. Now both
  are asked, and the one that explains more lines is taken.

  Tried, and no use: asking only whether ANY width, rounding and spacing would do, all cuts
  through the plane of the two worked out exactly. It loses no right line, but with the letters
  .24 pt off it takes 105 of 133 Distiller lines (3 with the random rows) and 61 of 280 printed
  ones (40): that something is possible says little, how much room there is says it. Bounds on
  Distiller's spacing, on how far its pen runs off, and on where its pieces end do not mend that.
  One count in place of nine loses 33 of 789 right lines, finer widths bring none of them back.
  The .015 pt beside the page's own tolerance (`SURE`) stays: without it 1,342 right lines go.
- **What the line's own blanks are wide is no tab** (2026-12-24). In a narrow justified column
  a blank can be 40 pt wide. The gap beside a black is held against the blanks in sight, not
  against the font's; where a filled line shows none it is not asked.
- **Without a grid the lines of one document start up to .045 pt apart** (converters
  write them so), and end where they end: over 1,868 filled lines the two do not move
  together (correlation -.08). So a start is taken from the lines' own starts, and a bar
  that opens a line may start so far off.
- **A layout without a grid fills a line by the STATED widths.** Where every
  letter stands by the font's own advance (`exact`), the blanks of a justified
  line take what the widths in 1/1000 em leave, not the advances at the size:
  2,614 of 3,559 justified lines come back so, 99 the other way.
- **Where the text ends, on a justified page** (2026-12-23): a filled line comes back
  only once the edge is known, so the lines that come back first are the last ones of
  the paragraphs, and no two of them follow each other. Then all lines are asked for the
  edge. In a filing's numbered paragraph the number stands indented and the lines after it
  start at the margin; only the blanks behind the number's tab are stretched, so a bar in
  its first line is measured from the tab. A page of such paragraphs: 24 of 24 lines
  instead of 5. Of 10,330 documents of the bulk read 10 come back with more lines
  (+121), 2 with fewer (2 each), none under another writer.

- **Before mode 15 nothing is kerned with a hyphen or a dash** (2026-12-24, `kernedIn` in
  `word-line.mjs`; `../recto-eval/probes/word/w3b-hyphen.txt`). Word itself was asked, every letter and
  figure before and behind a mark at 36 pt: of the 88 pairs the fonts have with `-`, `–` and `—`
  none is kerned in mode 14, all are in mode 15; a stop, a slash, an apostrophe, a blank, a letter are
  kerned in both. On 20 documents nobody had seen, mode 14: 118 lines of 1,295 kerned ones do not come
  back, 168 before; 361 of 389 painted bars are answered, 346 before, the hidden word fits on all. No
  line and no bar is lost, nothing changes in mode 15 or on the archive's 11,603 documents.
  While it is still asked who wrote a page its mode is not known, and pairs are kerned as in
  mode 15: a page with such a hyphen in most of its lines would not be recognised (made up; none seen).
  Not laid yet: a no-break space, which Word kerns in neither mode.

- **Where a justified line breaks** (2026-12-23, `../recto-eval/probes/word/BREAKS.md`).
  Word squeezes one word more into a line in mode 15 if a quarter of its blanks holds
  what is lacking, and if the share of that quarter it uses is at most the share of half
  the blanks it would have to stretch without the word. Both shares are whole thousandths,
  the widths whole numbers of 1/4096 pt, and a tie takes the word (`takesWord`). Every
  plainer reading fails on some of 220 unseen lines at the tipping point; this one on none,
  nor on 1,080 unseen paragraphs. In older modes a line is never wider than its column.
  So the breaks say which mode a page has, and they are asked: a layout without a printer
  grid used to be taken for mode 15 because nothing else was tried.
- **Kerned text and ligatures are laid too.** Word's new documents have both since 2023.
  The pairs are the font's (GPOS once ligatures are on and the font has it, else the `kern`
  table), a ligature is one glyph, and on the grid such text goes by plainly rounded design
  widths, no longer by Windows'. The fonts stay outside: a caller brings `faces`.
- **Margin and indent go on the printer grid each by itself** (`placeUnits`): 479 of 479 line
  starts and 80 of 80 tab stops. Their sum is a unit off wherever neither is a whole unit, as
  with 2.5 cm margins and 1.25 cm indents.

**Re-measure:** `node lab/write-test.mjs lab/out/<doc>.read.json` in Recto —
the `engine` row is this learner; `stock` is the set's hmtx. The rule:
`node recreate.mjs` in `../recto-eval` (seconds, from kept reads).

## 11. Filled rectangles are another rasterizer

An underline or a strikethrough is not a glyph: producers write it as a
filled rectangle (`re f`), and mupdf antialiases paths with its own scan
converter, not FreeType's. Measured against mupdf 1.28 `fillPath`
(2026-09-18): every pixel is a **17 × 15 sub-sample grid** (`fz_aa` level 8).
An edge at x covers sub-columns from `floor(x·17)`, an edge at y sub-rows from
`floor(y·15)`, both in float32; a pixel's coverage is sub-columns × sub-rows
(255 when full), and that coverage goes through the same blend law as a glyph
(§2). A rectangle thinner than one sub-sample still inks one — mupdf never
drops a hairline.

`engine/ftraster.js rectCoverage` is that law; `render.js renderLine` takes
the rectangles as `opts.rects` and blends them after the glyphs. The
rectangle itself comes from the face: `post.underlinePosition` /
`underlineThickness` and `OS/2.yStrikeoutPosition` / `yStrikeoutSize`, both
positions read as the **top** edge (the OpenType convention) — a convention,
not a measurement: the corpus has no underlined run to measure a producer's
rule against yet.

**Re-measure:** `npm run certify:rect` — 0 differing bytes over 4,384
rectangles (every 1/64 phase of each edge, hairlines, random floats).

## 12. A glyph set can be made when it is needed

`engine/ftraster.js` is `ftclone/` moved into the engine: the certified port
of mupdf's glyph pipeline, fed font **bytes** through a small big-endian view
instead of paths through node's Buffer, so a browser runs exactly what
`npm run certify:ftclone` certifies (the `ftclone/*.mjs` files are wrappers
over it now). On top of it `loadFace(bytes)` reads any sfnt — TrueType, or
OpenType around a CFF table — with its cmap (format 4 or 12), hmtx and
decoration metrics, and `makeSet(face, {sizePx})` is a set in the reader's
in-memory shape whose records are rasterized on demand (`set.ensure(text)`:
rasters at `em64 = trunc(sizePx·64)`, advances at `sizePx`, §6). A set made
this way is **byte-identical** to the one `tools/fontgen.mjs` generated —
`test/ftraster.test.js` compares every record of `dejavuserif786` (TrueType)
and `nimbus791` (CFF in an .otf) — so a writer is no longer limited to the
families, styles and sizes somebody generated in advance.

## 13. A band is rows; a baseline is a cell's

The reader cuts a page into **bands** — maximal runs of rows that carry ink
outside the object mask — and reads each band at one baseline with one set,
peeling stacked lines off bottom-first when a band holds more than one
(`readPage`). That model has a hole a table falls through: a row of cells is
one band, and its cells sit on their own baselines — a two-line agency name
beside a vertically centred date, a count column a few rows up. The band's
pick reads whichever cell the probe anchor fell in, and everything else in
the row fails at *that* baseline, though every set in the pool reads it at
its own. EFTA00173953 (2026-09-24): ~900 of the memo's 1,105 black-text □
were the date and count columns of pages 20–26.

**Side lines.** After a band's line is scanned, each *wide* run of its fails
— two or more, or ≥ 14 px — is re-probed on its own x-window over the
baselines its ink rows allow (bottom ink row + 1, up to `maxDesc` higher),
every set and phase, and read as a line of its own when a probe reads and
the scan over the run leaves fewer □ than the run had. Two guards, from a
300-document corpus A/B: a run among the line's own glyphs is that line's
(a missing dot, an underline sliver, the regular words of a line a bold-only
rung read the label of), and a baseline within two rows of the line's own
is not a cell's but another set's y-phase convention — without them the
app's ladder had a wrong-set rung re-read "To: Epstein Jeffrey <…>" as
three fragments and outscore the union rung that read it whole. One glyph
is not a cell, measured: letting a lone glyph-sized fail qualify read the
memo's count columns (p24 49 □ → 17) and cost the same A/B two documents,
twice — the probes pushed an expensive page past the ladder's 120-s CPU
budget and the union rung that used to read it whole never ran. The run's
fails leave the line that failed them, so nothing is counted twice; a run
nothing reads keeps its □ and costs a few probes; a run touching a
redaction halo is the box's own and is left alone. A cell that straddles a
stacked split fails in both segments and is read from the lower one, where
its bottom ink row is. p24: 335 □ → 49.

**One □ stands for a run, and has the pixels of the whole run** (2026-12-29). A band is scanned column by column, and an unreadable piece that begins under the
last one's right end belongs to the same □. Its pixels were not kept with it. They then counted as *explained*, so the line did not
report them, and no other did: `Non-stop` was a □ for the `N` and a line `-stop`, certified, with `on` in neither (EFTA00293855 p3); `Apr 02, 2011` lost
its commas (EFTA00561361). The tops of the next row make such runs, under any table with narrow rows. Now every piece whose pixels no □ has yet goes to
the □ of its run; the number of □ stays. What follows from it for the cells:

- *A run can hold two rows*, `12` over the tops of `10:00:00`. It is tried whole, then row by row, cut where a row of pixels is blank.
- *A cell takes over only the rows it has judged.* `US` had taken the row above along, `Brooklyn, New York 11238`, and it was reported nowhere (EFTA00772670).
  What is left stays the line's □, within its band; beyond it the next band reports.
- *A cell counts* if it leaves fewer □ than the run had, or has four letters to each □: one □ can stand for a whole cell.
- *Nothing is said twice.* What one line has as its □ another does not repeat.

The memo: 3,027 □ → 2,918, with `Jeffrey Edward`, `Deutsche Bank` and whole account numbers.

**Crossing rules.** The other half of the same page: the table's horizontal
borders (650 px, dark) cross a redacted column (116 px, 800 rows). Each border
row joins the box object by overlap, the box-extent segmentation (§8) keeps
the box's own extent — rightly, the box is whole — and the border vanishes:
no rule, no mask, and every cell row ends in □s at its stub. `detectObjects`
now keeps such a row as a rule of its own, judged on RAW extents before the
bar clip: a thin run of rows (< 5) more than twice as wide as the box
segments above and below it, which must agree with each other. Two stacked
redactions' fused rows (`big` p339) have different boxes above and below and
are not this. (Refusing the row merge upstream instead — a row within 2× of
its object — cut those fused rows away from the upper box, whose body rows
vouched for their columns, and a 13-px sliver went unmasked: `big` 0 □ → 1.
Rule 2 of METHOD.md, in one afternoon.)

Both are held by synthetic tests (`test/engine.test.js`: "cells of a table
row", "a rule crossing a redaction box") and by the `fbimemo` gate entry.


## 14. A rule on the cap line is the capitals'

`detectObjects` calls any dark horizontal run of 40 px or more (≤ 1-px gaps
bridged, ≤ 4 rows) a rule, and a rule's rows ± 2 become don't-care. Text
can make one: capitals whose tops are flat — T E F Z 5 7 — stand side by
side in base64 (`+7Tf7TFR`, `7TTTTBAy…`) and in all-caps banners (`SIFIED`
of "SENSITIVE BUT UNCLASSIFIED"), and their bars touch. Two things then went
wrong, both silently. The scan read the line with the bar's rows masked, and
the strike-through test (a rule between baseline −10 and −2 voids the span
under it) threw the span away — at 12 px the cap line is inside that window;
eight certified characters gone, `fails 0`, no □. And a line that OPENS with
such a run could not be pinned at all: the probe's first glyphs sat under the
mask, and the whole line was an unread band.

A rule is now read again as ink when **every one of its rows is a row where
the line's set draws the top bar of T E F Z 5 or 7** (`capRows`: a raster row
among a glyph's first three ink rows whose pixels darker than 160 span half
its ink width — the rule detector's own threshold): the line is re-scanned
with that rule unmasked, and the re-scan is kept only when it reads at least
as many glyphs with no more fails, so it is certified on the bar's rows too.
A band no probe pins and with a rule in its top rows gets one more probe with
those rules unmasked, the pick kept only when the rule then lies on the picked
line's cap line. A real border the text touches leaves its own ink
unexplained in the re-scan, which loses, and nothing changes. Measured
2026-10-19: EFTA01150379 (2,427 pages of base64) 232 corrupted lines → 0 and
9 lost lines → 0; `fbimemo` every banner reads to its end (+578 glyphs, and
17 □ of red banner that the voided span used to hide); a 299-document corpus
A/B 298 identical, 1 better, 0 worse, CPU ×1.02.

**A strike runs through ink** (2026-12-27). In a table the text of the next column can sit
nine rows higher, and the border under it then lies at the height of this line's letters.
It counted as a strike and took every □ in its columns with it: `12/19/2013 $0 $21,150`
vanished from a row that then looked complete (EFTA00173953 p25). A rule voids a span only
if some column of it is dark right above *and* right below. And it is **one stroke**: where no
letter crosses it, its own byte is the lightest of its row. The tops of bold or narrow
letters join to a dark run of 40 px as well, but with lighter seams, and `transaction`
went that way (EFTA01252255). Counted at the light end of the row, at most 15 % of
such a run has one byte, of a drawn line 43 % and more (57 rules in 32 documents,
nothing between). In 3,000 random documents 156 certified
lines had a span struck out; 6 have now.

*…and at the height of a stroke* (2026-12-29). The window was ten rows, a whole em of small print, and reached the underline or the frame of the row
above: `View t` and a whole line `Bob Hoover. 93 (famous pilot)` were gone, and `Subject:` read `Subjec`. It is half an em now (real strokes run at 0.19 to 0.44), a
letter is struck if the stroke covers more than half of it, and an em dash of two dozen pixels that touches a bar is no underline. **Text that is
struck out stays out of the transcript, and its line has no certificate**: it is there and legible, and the transcript lacks it.

**A row of signs is no rule** (2026-12-29). `----------`, `*****`, `=====` and `______` join to a dark run of 40 px as well, whole or across
gaps of one pixel. They went under the mask with not a word: 119 of 3,619 documents certified in full lacked such a row, most of them the dashes round `Forwarded
message`. A drawn line holds one byte (within 6) for 16 px somewhere; theirs changes every few. If the run also stands on paper, a sign high, it is ink. A dotted
line, single pixels of one byte, stays a rule. The rows are then read like any text, a row of underscores with its
baseline above it and together with the line it stands on (`Name: ______`, `______/`). A photograph's dark rows and bold print fused solid do not stand on paper, and stay what they were.

**Typed signs that join have seams at an even step, a drawn line has none** (2026-12-29, `typedStroke`). Underscores are the hard case: one stroke, changed only where a sign ends and the
next begins. In Times 16 on a mail's left margin it is two rows, 204 over 140, with seams of 198 and 131 every 8 px. The rule above asked dark runs only: the pale row became a rule, its two
rows of margin took the dark one, and 28 documents certified in full lacked such a row without a word, after this section had said that all were found. So a stroke is judged by its seams: two levels or more from
its commonest byte, three pixels wide at most, each within 1.25 px of one step of 4 to 16.5 px, from end to end. One in three may be missing: in Times 13.33 px each third is one level deep (EFTA00676772 p3).
What is longer than a seam cuts the stroke, the foot of a `/` for one, and what a bar hides of it is not missing. A drawn separator may swing between 120 and 142 all along, but at no such
step (EFTA01256069 p1). *Not seen:* a row whose seams are one level deep or none, or whose signs are wider than 16.5 px. It is a line to the reader, and nothing says so. Drawn in all 551 sets
at four pens: 67 of 5,592 rows of underscores (21 sets, most of them the smallest sizes) and 748 of 5,876 rows of em dashes (121 sets, Arial's among them).


## 15. A short gray stroke is a quote bar when it is all a bar is

A mail program draws a gray bar beside a quoted mail: one pixel wide, one byte (204, in
some documents 203), as tall as the quote. From 40 px on its length proves it a rule. Beside
one or two lines of Times 12 pt it is 18 or 36 px tall. It was left as ink, and the line beside it
kept a □. Since 2026-12-27 `detectObjects` masks it too, before a row is searched. Under 40 px a
gray upright stroke is a rule when all of this holds:

| condition | why it is needed |
|---|---|
| 15 px or more | an `l` of the common sizes is shorter |
| one byte from end to end | a letter's stroke fades out at its ends |
| white directly left and right of every row | a serif, the soft edge of a picture |
| above and below it paper, or something that lies right across it or begins there and is 30 px wide | the same soft ends; and a redaction over the margin cuts a long bar into pieces (EFTA00846727 p2, EFTA00837128) |
| no ink 10 px to the left and 5 px to the right | a letter's neighbours are closer; at a bar the text starts 7 px off or more |
| no letter within 40 px on its first two rows | a bar is a line box high, a letter less |

**Bars side by side**, a quote in a quote, are 12 px apart or more. Each is judged alone. Ink
that goes on for 15 rows is no letter, so an inner bar does not speak against the outer one.
The mask covers just the stroke's own rows, without the two pad rows of other rules.

**Measured on pages:** in 13,826 rendered pages of 5,771 random documents it masks 241
strokes: 188 in the gray of quote bars (203 or 204), and 53 lines of tables, drawings and scanned
frames. The 44 on the last sample, which no rule had seen, were all looked at, and each is a
quote bar. One was left open there, a stub of 12 px under a redaction, with no text beside it.

**Measured on letters:** `|`, `l`, `I`, `1` and `¶` in all 491 sets and eight grays, alone and in lines with
other letters. None is hidden. If the faint end rows of the letters are rounded to white, as a
palette might do, 18 pictures of `|` are: in pale gray, at 22 px and up, with nothing close beside them.
Without any one of the conditions it is 27 to 180. Each condition has a test that fails without it.

**Not covered:** bars two pixels wide in blue or dark gray, as some mail programs draw
them (EFTA00562609, EFTA00211199): 3 of 1,913 random documents have a short one.

## 16. The browser's icon for a missing picture is one picture

A mail printed from a browser shows a small icon where a picture could not be loaded: 16 × 16, a gray
outline, light blue sky, a green hill. It is no text, and the user decided to take it off the page in
the cleanup (2026-12-27). It differs from page to page: against the original 61 to 216 of its 256 pixels are
others, by up to 28.

**The original is on the pages themselves.** A page with fewer than 256 colours needs no palette step, so
nothing on it was changed. On 12 such documents the icon stands 58 times with the same bytes:
`MISSING_PICTURE` in `engine/ocr-engine.js`.

**Everywhere else it is the palette step (§4) of that original.** Of 1,142 icons in 276 documents (four random
samples, up to 12 pages each) 828 come out at every one of the 256 pixels when the original is sent through
the page's own palette. That is also the condition: `detectObjects` masks an icon if all its 256 pixels are the
original's or the step's, and none if one is not.

| | icons | documents |
|---|---:|---:|
| the original, byte for byte | 58 | 12 |
| the palette step of it, byte for byte | 828 | 229 |
| *left open:* one to four pixels off, no reason found | 121 | 57 |
| *left open:* on coloured ground, which shows through its transparent corner | 92 | 37 |
| *left open:* another version of the original, a shade lighter along the fold | 43 | 8 |

Neither 32-bit arithmetic, as the library has, nor the other icons of the page in their original colours
changes the 121. **It comes off before the colours are looked at.** The text in the frame starts right at the icon, and a blue
letter that touches it is one blob of colour with it. No pen explains the blob, so the colour step (§9) wiped the letter
off the page together with the icon: `Build.com` read `uild.com`, and with the icon masked nothing said so any
more (EFTA00434221 p2, found by ChatGPT Astra copying certified lines blind). `colourInk` is therefore told where the
icons are and leaves their cells out.

**Masked is the icon and nothing else:** the text in the frame stays, and so does the frame, except a thin one
round a small icon (its area at most 198 cells ÷ 15 %) that no text touches. A line or bar found inside the icon
is dropped. It is listed among the page's objects as `picture`, and `pageResult` counts it,
so that a certified page says it has one. A page without the green hill costs 1 ms.

## 17. A black stroke of one space is an underlined blank

A mail's underlined line that holds one space is drawn as its underline alone: a black stroke one row high, 4 px
long, with nothing near it. It stood open on 14 e-mails of the four samples, as an unread row on a page
otherwise read. What it is follows from its length: the space of Times 12 pt is a quarter of 16 px. `0 0 0 0` is
that stroke starting on a pixel, `210 0 0 0 44` the same between two (LAWS §11: a filled rectangle's edge
pixels carry the part they cover), and both cover 4.00 px. `detectObjects` takes it off as a rule named `underlined
blank` if

- it is one row, black from end to end but for the two end pixels, and covers 4.00 px, give or take 0.02;
- there is no ink 16 px beside it, 14 rows above and 6 below.

It cannot be a letter: of 339,693 glyph pictures in the library, all characters, phases and sizes, none is one black row
that covers 4 px (2026-12-28). Strokes of 3.53, 4.65 and 4.71 px occur too, the space of some other
face; they stay open. **Re-measure:** `node test/engine.test.js` ("underlined blank").

## 18. A certificate stands on an account of all ink

Until 29 December 2026 a line was certified if the reader had nothing left over. But what the reader looks at is what the cleanup leaves it,
and what the cleanup masks was gone without a word: commas, rows of dashes, bullets, a name between two bars. Another check counted 137 of 3,619 documents
certified in full that leave out something in plain sight.

So the last step of a page is an **account** (`Engine.account`). It asks neither the cleanup's mask nor its bars, only the page's own colours and the
finished lines. Ink is explained if

1. a letter of the lines covers it, or a □ they still have stands for it (not one a cell has taken over);
2. it lies in a block of one colour, 5 × 5 px or more: a bar, a panel;
3. it lies on an unbroken line of one colour, 16 px or longer, which letters and blocks may cross, unless its seams say that it is typed (§14): then it has to be read or said, under a bar too. With its soft ends, its corners, the seams of
   its pieces, and the bits of an underline that stand between two descenders. Dots of one colour, a pixel apart, are a line too;
4. it lies within 2 px of a block: that proves nothing (§8). But not in a gap of 4 to 8 px between two bars, where a `/` or a `,` has no other place, and not if it is darker than the block in red, green or blue: a yellow panel hides no letter, though the blue in it is as dark as black. Or it hangs on one and reaches no more than 4 px beyond it (6 below): the tail
   of a hidden `g`, the end of a hidden link's underline. This is *named*, as a rest at a bar (`boxFrags`);
5. it belongs to something the page's objects name: a missing picture (§16), a blank (§17), a quote bar one line high (§15).

What is left counts if it is a quarter of a black pixel of ink and 1.25 pixels of its own darkest colour. Among a line's letters, up to 12 px beyond, the second
condition falls: in 63 of the 551 sets a full stop is one dark pixel with next to nothing round it. **It is said**: on the line on whose rows it stands, among its letters or up to 30 px beside them, which is
then open (`unsaid`, its columns), or as an open row of its own. Of two cells on one row it is the nearer one's; more than 2 px from both it may be either's, `$      300`, and both are open. A photograph or a logo is such a row. The account changes no letter and no □. It ends every read of a page with a certified line,
of the lookup, the command line and the app; in the app's ladder a row it adds does not count, since no rung brings it back.

**A □ is one line's, and need not be the right one's.** Where two rows stand close, the reader gives a sign on the baseline of the upper row to the lower one as a □, and the
upper one came out certified without it (68 of 140 drawn pages, in black text long before this branch; `Email` for `E-mail` in one real cell). So each piece of a □ is asked on whose rows it stands. A clean line is opened by the □ of another

- if the piece stands right between two of its letters, or right beside one, up to 0.75 em over its baseline;
- if it lies within 12 px of its letters and the other line stands 0.6 em away or more: of the upper row if it begins 0.6 em or more over the lower one's baseline, a blank too, which begins under its own;
  of the lower row if it begins no higher than 0.2 em over the upper one's. There a comma of the upper row hangs just where the quotes of `"so"` do, and nothing tells them apart: both lines are open;
- if the rows are closer than that, cells side by side: if it stands nearer to this line's letters than to the other's;
- and never if its own letters cover the ink, if it lies flat under them as an underline does, or if it is a bar's soft edge.

The same holds for a row nobody read: what lies on it between the letters of a certified line, or up to 8 px beside them, opens that line too.

**A letter made of another line's ink is none.** Two full stops were read from the stems of `Departure` in the next cell (EFTA00562460 p1). A clean line is opened by a small letter all of
whose dark pixels a bigger letter of another line has, and by a narrow sign its two neighbours leave no room for (`P'rice`, drawn).

Drawn at random, cells with quotes and blanks in them, rows 9 to 18 px apart: 110 of 34,064 pages have a certified line without a sign that was drawn (838 of 34,804 before both rows were asked), 96 of them for a
blank that runs into the letters of the row below. On the 1,142 real documents these rules can reach they open one line, rightly (`Women s`).

It found the 137, and not all: rows of underscores were a line to it as well, as a last review showed on 28 documents (§14). With the rows of signs read, 3,592 of the 3,619 are whole again. 19 of the
27 open ones are of the 137, and at each of the other eight something is in sight that the text lacks: a comma between two bars (three), a row of underscores half under a bar (three), half a `j` at a bar, `______` in
blue. **Re-measure:** `node test/engine.test.js` ("account", "withAccount").

*What it does not see:* a sign that is all within 2 px of a bar (the `[` of `Gmax [`, EFTA00579422 p1); a letter of which a bar leaves one column in sight (`is` certified as `s`, EFTA00076001 p1); white words
on a coloured cell; typed rows without seams (§14); `|` under `|` in four tight rows or more, which join and are a drawn line (EFTA00524160 p107, `GujaratiMT-Bold Bold` for `GujaratiMT-Bold|Bold`: one document
in some 8,100. The seams of §14 turned upright find them, but free the borders of real tables on 195 pages, EFTA00620955 for one); a picture with smooth shading; ink paler than 24 levels; a stroke that is itself a line of 16 px, an em
dash of a large font for one; and a wrong letter that covers the ink of the right one, which is §3's matter. And two very pale dots: a `:` alone on its row is said nowhere in 4 of 50 drawn cases (five fonts, grays 135 to 204).

## Word spacing for added text in Recto

The portable entry point is `engine/word-text.mjs`. The caller supplies the
loaded face's nominal advances in ems, the requested size, line start and
frame width in points. It returns each line's text offsets, glyph origins
and written size. Pass the previous Distiller state between paragraphs of
one box. Text with combining marks or complex shaping belongs to the normal
shaper. Recto retains the vertical layout.

- Word's 600 dpi model uses measured DirectWrite widths where the supplied
  font agrees, else estimates by rounding at the written size. The pens are
  those of Word's Save as PDF, read off its exports: a line starts 0.024 pt
  right of the layout, and an array after the line's first chunk of 1024
  units another 0.024 pt per chunk; a hyphen or dash is an array of its own;
  an array's start has five significant digits; an array whose glyphs owe
  the same (Courier New, a row of one letter) carries that as letter
  spacing; and a PDF width passes through one decimal (Calibri's i and l
  are 230, not 229). `test/word-save-lines.json` holds 15 paragraphs of
  Word's own positions, and the test holds the model to them.
- At 1200 dpi the older model needs compatible Times New Roman, Arial or
  Courier New at 8, 9, 10, 10.5, 11, 12, 13 or 14 pt. Only regular Times New
  Roman at 12 pt was held to old files; the result says `uncalibrated` for
  the rest, and `directUnits` is refused there.
  Justification uses either the reference rule with classic widths or
  `directUnits`. The latter is an empirical distribution for pre-broken
  lines. Its wrapping is an estimate. The Distiller XI writer uses measured
  position corrections at 12 pt. They hold for lines starting before 122.88 pt;
  further right a last digit can differ and the result says `uncalibrated`.
  Its limits (5 and 20 thousandths of the size, 127 glyphs at a time) hold
  for the other faces and sizes too, checked against Distiller itself. Away
  from 12 pt there is no rounding table: 10,946 of 12,469 lines had the same
  instructions, 4,826 of 4,844 where nothing came near a rounding step.
- The frozen numeric inputs in `word-tables.mjs` come from recto-eval's
  `probes/word/{directwrite,device-widths-resolutions,distiller-x1200}.json`.
  Its `classic` table (classic Windows' printer widths at 1200 dpi) is
  written by recto-eval's `tools/word-widths` from the font files and equals
  what Windows answers on all 9,984 values. No font file
  or native runtime is included. The static Recto sync copies four modules
  to the text tool. The default layout does not load them.

In recto-eval, `test/word-text.test.mjs` checks the synced source, the
measurements, both justification rules and the separate probe pipeline.
The local XI recordings reproduce 1,040 of 1,040 printer advance arrays
and 18,114 of 18,114 writer results given the original inputs. Checked
again on 2026-12-22 against the programs themselves: the old mode on 1,118
of 1,118 generated lines, and with one rounding table for every line
start on 10,404 of 10,404 starting before 122.88 pt, against Distiller XI
(the other faces and styles at 12 pt: 6,767 of 6,767), and the modern
mode against Word 365's exports of the probe documents in four faces at
8 to 14 pt: all 936 paragraphs break as Word breaks them, 1,350 of 1,440
lines have every letter within 0.0006 pt, 96,647 of 99,792 letters. What
is left is at most 0.12 pt: a number where what is owed is exactly 3
thousandths goes either way in Word, and arrays where between a third and
four fifths of the glyphs owe the same are not read yet. These
figures do not measure paragraph recovery. The 14 gate transcripts were
byte-identical and both the 26- and 43-document comparisons had zero
changed verdicts when the modes were introduced.
