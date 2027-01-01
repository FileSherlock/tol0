# The laws

Use these rules to implement or check a reader for **embedded page images**.
A certificate means the proposed glyphs account for the tested pixels
under the stated rules. Different characters can produce identical
pixels. Check unresolved ink and any warnings beside redactions.

A **glyph** is a character's drawn shape. Its **pen** is its starting
position. **Coverage** is the fraction of a pixel it fills. The
**producer** made the image. Assume these rules only for the tested
producers and builds. Run commands from the repository root.

| If you need to… | Read |
|---|---|
| Reproduce a glyph or diagnose a mismatch | [§§1–7](#1-the-pen-lattice), [§§11–12](#11-filled-rectangles-are-another-rasterizer) |
| Interpret a bar, clipped letter or candidate | [§8](#8-redaction-boxes-a-black-body-and-edges-that-keep-the-glyph) |
| Check coloured text or spacing | [§9](#9-coloured-ink-is-coverage), [§10](#10-the-producers-law-advances-size-and-kerning-are-per-document) and [Word spacing](#word-spacing-for-added-text-in-recto) |
| Distinguish text from rules, bars and icons | [§§13–17](#13-a-band-is-rows-a-baseline-is-a-cells) |
| Check a certificate | [§18](#18-a-certificate-stands-on-an-account-of-all-ink) and [the gate](../fixtures/gate-ref/README.md) |

## 1. The pen lattice

MuPDF 1.28 `fillText` rounds x to the nearest quarter pixel and y to
a whole pixel, with ties up. Use `--phases-y 0` in `tools/fontgen.mjs`.
FTClone can position a pen at any 1/64 px, so [legacy half-pixel
sets](FONTS.md#a-regenerated-legacy-set-will-not-match-the-original-bytes)
can differ even when all integer positions agree.

Run `npm run certify:ftclone`. In `probeLattice`, moving Carlito `m` at
16 px across one pixel in 1/64 px steps must produce five horizontal
images (four phases and the next integer) and two vertical images.

## 2. Coverage → alpha → page byte

For black ink, convert FreeType's 8-bit coverage to opacity and update
the destination byte with integer arithmetic.

```
e   = cov + (cov >> 7)
dst = (dst * (256 - e)) >> 8
```

The extra bit makes 255 fully opaque. Apply the rule again for every
draw, in order. Each draw can only darken the canvas, so a later glyph
cannot fix a pixel that is already too dark. Check single glyphs with
`npm run certify:ftclone` and overlaps with `npm run certify:render`.

## 3. The law, read backwards

At tolerance 0, the scanner works from left to right.

1. Find the first column of unexplained ink.
2. Try each glyph and quarter-pixel phase whose first ink lands there.
3. Predict each byte with `blend(explained canvas, coverage)`.
   If a later glyph could darken a pixel, defer that check until the
   scanner blends the next glyph.
4. Require an exact match for each settled ink pixel. Among candidates
   that match, use the one that accounts for the most ink.

A clean line needs both `fails.length === 0` and `residual === 0`.
The page check in §18 can still reopen the line. For example, cleanup
may have masked punctuation before the scanner saw it.

`TOL` defaults to zero. At higher settings the scanner allows
`|Δ| ≤ TOL`, or `2 × TOL` where two curves overlap and their errors can
add up. Record the tolerance with the result ([METHOD.md](METHOD.md), rule 5).

## 4. Producer post-laws

Keep the canvas in the producer's working space until the final
comparison. Applying the final conversion after each draw changes
overlaps.

- **Linear sets.** Multiply the raw white-background bytes in 255-space
  and round down. Add one to the page value for each contributing
  light byte (128–254). Keep a shift count per pixel so the scanner
  can recover the raw value. Set `linear` in the registry and generate
  with `--linear`.
- **Gray palette.** Map the final prediction to the nearest available
  gray, breaking ties towards darker. Values observed on the page map
  to themselves. Unused entries are unknown.

### The palette step is libimagequant

For coloured links, nearest gray alone can miss a single pixel and
invalidate a line. Reproduce the following steps in `producerPalette`.

1. Compare equally weighted RGB channels after mapping each value to
   `(v/255)^(0.5499/0.45455)`. Raw distances and later versions' unequal
   weights both select wrong entries.
2. Process even rows left to right and odd rows in reverse. Send 7/16
   of the error ahead and 3/16, 5/16 and 1/16 to the next row in scan
   order. Reversing the initial direction breaks the match.
3. Apply both the 15/16 damping and the contrast map, including its
   adjustment for long runs. Drop incoming error with squared magnitude
   below 2/65536. The typical dense gray ramp contributes little error,
   but wider gaps between blue entries can change adjacent white pixels.

Try this only after a strict read leaves a line open, on a non-linear
page with at most 256 colours and the original RGB values. Use the
displayed pixels for unknown content. Missing palette entries and
errors coming from outside the redrawn window can still prevent a match.

`redrawLine` draws proposed glyphs in their ink colours. Restore an
ideal byte only where the palette step predicts the observed pixel
exactly. `settleLine` reruns the strict scan and verifies that the new
drawing still accounts for every restored pixel. Keep a certified line
or a result that fills gaps without moving anything else. If the first
scan found no baseline, the second colour pass may probe at 2 and 4
levels to propose a font, baseline and letters. Require a whole certified
line in that case. A loose proposal alone never qualifies.

`dithered` counts affected pixels. Each record in `moved` gives the
pixel view `[x, y, lo, hi]`, the position and allowed gray range. Repeat with `node test/engine.test.js`
(`producerPalette` and the moved-pixel tests) and the [run comparison](lookup/REPORT.md#measuring-it-again).

## 5. Colour, and why the raster mode is not a detail

`tools/rasterize-mupdf.mjs` writes mode 1 for neutral images and mode 4
if any pixel has unequal channels. Keep RGB because §9 needs the colour
and a sum alone can erase whole letters.

| Mode | Content and interpretation |
|---|---|
| 0 | No image data. |
| 1 | One gray byte per pixel. |
| 2, legacy | A 16-bit channel sum. Treating a sum divisible by three as neutral failed on `nimbusrom`. |
| 3, legacy | Sum plus channel spread (maximum minus minimum). Start colour removal at spread ≥4 and follow connected fringes at ≥1. Isolated spread 1–3 is usually jitter. |
| 4 | Three RGB bytes. Recover text first and remove other colour as in mode 3, subject to the edge protections in §§8–9. |

## 6. Size, em64, and advances are two numbers

Use `em64 = trunc(size × 64)` for the 26.6 fixed-point raster matrix.
Keep the original size for the advance, the distance to the next pen.

For example, 8 pt at 96 dpi in `report` is 10.6666… px. The matrix
uses 682. Using `682/64` for spacing changed all 107 advances by up
to 0.011 px each. The errors accumulate along a line. `fontgen --size`
truncates only the matrix.

## 7. The page is decoded, never rendered

Run `node tools/rasterize-mupdf.mjs --pdf X.pdf` before passing
`--pdf X.pdf` to `tools/blind-read.mjs`. The first command caches
the embedded page image. Rendering the PDF again could change the
pixels you need for the comparison.
The bulk reader decodes the same images directly. With no embedded
image, the tools report a vector page and skip it. They cannot read
or certify it.

## 8. Redaction boxes: a black body, and edges that keep the glyph

A black rectangle is drawn **last**. Its solid body destroys the
underlying pixels. Outside it, use the glyph's page byte `gb`. On a
soft edge, predict `(gb × k) >> 8` where `(255 × k) >> 8` gives the
edge on white. Drawing the glyph last can differ by one byte. Linear
sets use the product and light shifts in §4.

### Locate the bar before testing text

- `detectObjects` finds dark areas. `barShapes` classifies them for
  callers without changing the reader's mask. Look 2 px inside the
  outline for a rectangular core or stacked rectangles. Reject curves,
  strokes that continue outside, white lettering in a plate and lone
  thick rules. A 5–8 row bar needs evidence of adjacent or cut text.
  A thin slice on a taller object inherits its classification because
  a seal can leave a bar-shaped gap.
- Split a joined object at a gap at least 3 px wide repeated over five
  rows if at least half the gap is white. Otherwise a mask can erase
  whole words between bars. The split may expose only paper.
  Solid black strokes 16 px or longer must stay masked.
- Trim each row to columns dark on at least eight rows. Near a core
  with five fully dark columns, keep a detached run under 5 px wide
  within two columns of its edge outside the mask. Tall letters can
  pass the eight-row test. Preserve contiguous skewed or stacked edges,
  distant crossing rules and shaded cells without a solid core.
- An edge needs the same byte on at least a third of a column or 60%
  of a row. Count lost colour as ink in that vote but ignore it when
  judging a glyph. Keep tinted black beside black and allow an underline
  to continue to a bar without extending the bar along it.
- Soft sides follow the 15-level spacing and horizontal edges the
  17-level spacing in §11. On palette pages try all possible `k` values
  mapping to the observed byte. One value must explain the whole glyph
  on that edge. Ignore corners (the two coverages multiply), rows
  with conflicting edge shades and coloured glyph cells under the edge
  (the bar scales colour, not coverage).

### Decide whether to read a clipped glyph

Extend the usual four-pixel margin under the bar by a letter width so
the whole candidate fits. An edge can check a glyph but cannot anchor
it or count as ordinary residual ink. Treat edge bytes below 160 as
body for a single glyph because rounding compresses too much information.

Require an exact match at every visible pixel, no pending checks, a
complete ink column outside the bar, all remaining ink explained in
the anchor column and just one matching character in the pool.
For a sign with a mismatched soft edge, keep a reading only if at least
half the ink and 12 pixels are exact in the open. Leave the line
uncertified unless §4 explains the edge.

- `exact` includes matches through the edge. `visible` counts only open
  pixels and `clip` counts hidden ones. Mark fewer than three open
  pixels `unproven`, even for punctuation. A small pool may hide a tie.
  Keep the letter but use neither its width nor a more distant neighbour
  as a substitute anchor. The opposite side can still place a pixel test.
- Saved tuples remain `[character, pen, hidden]`. Read `barEvidence`
  by zero-based glyph index before inserting spaces or expanding
  ligatures. Reread older files without this evidence.
- Keep `--shadow` (`opts.shadow`) off by default. It allows a unique
  match from at least three deviating edge pixels, including dark edges.
  It passed artificial examples but made three wrong calls in four
  real cases.

### Distinguish fragments from missing text

A mark under 13 px wide can be a fragment if it reaches the bar within
its rows plus three rows for tips, or hangs below the baseline from
that line's bar. A white gap suggests separate text. A table stroke
up to 3 px wide can cross the window or connect two objects.

For at least three open pixels, require a pool glyph matching every
open pixel with **more than half** its ink hidden and no match with
half or more visible. Otherwise report `□`. Smaller marks and a one-pixel
strip entirely against the edge need no glyph. See `boxFrags`. Count
only body as hidden. A pixel that matches the letter outside a five-pixel
black run in both directions can still be visible in the mask margin.

A bar starting at or below the baseline cannot explain two or more
open pixels above it. Recheck a mark between letters that extends from
above the baseline to within three rows of it. Ink entirely within
2 px of the bar may still be ambiguous. Do not mask a soft bar row
again as a rule. White under a rule refutes a dark stroke because
a rule cannot remove ink.

### Read several cut letters together (`engine/cuts.js`)

`readCuts(page, lines, objects, { only })` reads letters the reader leaves open at a
bar, and marks those of its letters that the open pixels do not settle.
The caller names the bars. It takes the stretch
between the last sure letter on each side of a bar as one question.

- A glyph fits if no open pixel is lighter than it says. A darker one waits for a
  neighbour. Those that fit form chains. A chain must explain all open ink. If none
  does, take those that leave the least and ask more. Name a letter only if every chain holds it.
- Do not ask how far apart letters stand. Kerning, tabs and letters that show nothing
  leave any gap, and such a rule loses right letters. In a font of one width the
  pens stand on a ladder: only that tells `i` from `j` when their tops show.
- Leave a letter `unproven` unless enough pixels speak for it that differ from the one
  above and the one before. A pixel under a soft edge counts half. A neighbour does not
  help: a font can change inside a word. Enough is one more than any sliver of another
  font shows that looks like a wrong letter: five in most sets, up to nine in 15 of 119
  (`engine/cut-proof.js`, made by `cut-twins.mjs --all --write`). A set that was not
  compared needs nine. On a page with a palette compare the grays the page shows: in four
  grays most neighbours are one shade, and a corner of a bold `S7` was a certain `J` (found by Carbon).
- Where no chain gives every byte, none tells of a rival whose other part the bar hides. Ask
  for it at the letter's place: a `.` there can be the foot of a `:` (found by Carbon).
- `accent` marks a letter in doubt only because the bar can hide its accent.
- Take the bar's shape, gray and soft rows from its own pixels, not from the box found.
  An edge shorter than 0.85 of the type size tells nothing: one stem can darken all of it.
  A row that is black over more than 1.5 type sizes is the bar's, however short it is beside
  the others: the bar was drawn aslant, or a wider one touches it if the width stays the same
  over four rows. The edge of a bar aslant tells nothing at all. Taken for stems, such
  rows made an `à` a certain `ò` (found by Astra).
- Look for no lost line on a page of fewer than 16 grays: dots and colons fit anything there.
  With a palette of more, each letter of a line found that way needs its own proof: the dot in an `a`
  passed for a full stop.
- Beside a bar the reader can take half an `h` for an `i`. A letter with two pixels
  that speak against it is no anchor. Not so a letter the reader took whole if the page
  shows enough of its own bytes to prove it by the rule above: stray ink beside a `<`
  says nothing against it. An accent can still be in doubt.
- Ink that only touches a bar passes for its edge or its body, most of all in the corner
  of two bars that touch. The bars give back what such a proven letter shows. Before that
  an open comma there was lost, and every `<` beside an address was in doubt.
- Whoever goes on working with the lines asks with `apart`, as Recto does. Letters of
  the hidden text then stand in `cut` and not in the line, where their ink would count
  as explained in a string test (below). A letter beside the bars of which over half
  shows is open text and stays: a bar measured past an open comma is 3.3 px too wide.
  A letter whose body a bar covers by half never stays, however much of its foot shows. Ask the page
  too, not only the shapes of the bars: is it black where the letter has no ink? Where the
  reader took that foot for a comma, the comma goes and the letter stands in `cut`. Do not take
  out every letter a bar reaches into: under a bar drawn too high the reader has some letters of a
  word, without the others it falls into pieces, and a piece passes for the word beside the bar.
- A line found again is not counted against the page's ink a second time. So a letter of it that
  left ink unexplained (`pending`) needs its own proof, or it is in doubt: what a bar left of a
  bold `É`, in a font nobody had, was read twice, as an `í` and an `i`.
- Which letter it is can be in doubt and where it starts not: nothing else that fits there begins
  elsewhere (`stands`). The gap before such a letter still tells the line's space.
- A row found anew whose letters are all bare strokes is none: a barcode was read as `I I I`.
- With `apart` the reader's word stands where nothing better is known. These cost right widths before
  they were rules (found with Carbon's pages, `recto-eval/tools/label-bars.mjs`):
  a letter the reader doubts stays in doubt, or it passes for the open word beside the bar.
  A letter dropped as the bar's own black comes back in doubt if none is found in its place, or
  the line has an unread place and loses its certificate. A sure letter keeps its word if only its
  accent could be hidden. A comma that shows beside the bar is open text, also where the bar of the
  next line hides its foot: kept apart, it left the word before it a comma too narrow (4 px).
  In the corner between two bars their shapes claim more than they cover. A cell that shows the
  sign's own byte, or white paper, is open there.
- `shows` tells how far a hidden letter reaches past the black, within its own width. The overhang
  of a `j` belongs to the letter before: taken for the start of the text, one space was counted for two.
- Look at all bars, not only the one a question is about. With bars on two lines set
  close, the question about the lower one sees the feet of the upper line: count what
  every bar hides of a letter. And the gray under another bar is that bar's, so any ink
  can be below it. Compared with the page's byte, a bar at gray 45 ruled out the `Ñ` of
  which only the `N` showed: 15 of 104 certain letters were wrong between two such bars,
  none of 131 now (found by Astra).
  Nor does a bar's soft edge tell anything where it lies on another bar: no ink shines
  through the one below, and a `!` was a certain `:`.

[CUT-LETTERS.md](CUT-LETTERS.md) has the measurements and the limits.

### String hypotheses under a bar (`engine/hypothesis.js`)

Test only supplied strings that fit the width. Draw each at the line's
baseline and phase, then draw the bar. `consistent` means possible,
`contradicted` means a conflict and `no-evidence` means too little
survived. A tie or a single match cannot establish identity.

1. Use §10 when possible. Otherwise `pageMetrics` takes median advances
   and pair distances from exact lines (kerning threshold ⅜ px).
   Keep set metrics on tolerant pages because their measured positions
   vary. Allow a space at each end unless punctuation touches.
2. Lay the text where a neighbour puts it, **unrounded**. The start is known to
   some hundredths of a pixel (0.03 px at 93 bars with an exact width), and each
   letter rounds to its own quarter. Rounded to a quarter first, a true text stood
   ¼ px off at every other letter: where a bar leaves parts of the letters open,
   193 of 414 right texts were contradicted. Try every start that the
   neighbours leave open (`tolLeft`, `tolRight`) and that rounds some letter
   another way. A word may stand off the one before it as far as the line's space
   is open (`spaceTol`), kerning with a space is given (`spaces`). One sweep
   tells for each word where nothing speaks against it, and one start for each
   has to fit in a chain. Give no more room than is open: with ¼ px for the text
   and one for each word, which was live for an evening, `Liza Gomes` passed for
   `Lisa Gomez`. As it is, of 1,894 names of the same width one or two letters
   away 658 pass, and 655 of them show the same pixels at the true place.
   At an exact width on a page laid by a rule (§10) the text stands there and
   nowhere else (`placed`). Otherwise, where that finds nothing, search the
   first and last pen within 1¼ px as well, on the quarters, and round the best
   of them the sixteenths. Prefer a testable pen over one the set cannot draw.
   Reject a right overrun beyond 1¼ px including the gap (`width`). Report an
   early end in `penFit` because double spaces and justification can leave extra
   room. A word is judged once for each set of quarters its letters round to,
   whatever start or neighbour led there.
   **On pages Word printed** each letter is moved to the printer's grid, and
   `placed` cost 3 of 131 right texts there. Where the writer is known (§10),
   try each way the text can stand on that grid (`ways`, from `textPlaces` in
   `engine/word-source.mjs`): which letter moves by a unit hangs on how far the
   line has run from the exact widths when it reaches the bar. In calculated
   lines one of the ways is right to the quarter pixel for 97 to 98 % of single
   words and 89 to 96 % of pairs, the first way alone for 67 to 91 and 50 to
   84 %. What is missing is mostly where Word starts its count again, every 1,024
   units. The start is open by one unit more (95 % of 13,300 texts need 0.9
   to 1.1), and no word stands more than two from any other (`drift`): near the
   one before it is not enough, or four words go astray and back. The even
   layout is tried as well. What is still contradicted is tried where the line
   itself puts it: the letters before the bar say where the line starts on the
   grid, how far it is off at the bar and how far its blanks are stretched
   (`placesBehind`, at most six places). In calculated lines one of them is right
   to the last unit for 98 to 100 % of the texts in plain lines and 83 to 96 % in
   justified ones. Without a known writer such a page gets 0.15 px more for the text and for
   each word.
3. Follow the owner's rule. Remove the edge's own light level and count
   only actual shadows. Under a bar hardly taller than the stem of an `l`
   the stem darkens the edge's column in every row or all but one, and what
   is taken for that level is a shadow. If one lighter edge would explain the
   whole column under this text, bare rows and all, the column says nothing.
   A bare row that reads the level taken proves it, and black stays black
   under any edge. Nor does white where the reader whitened coloured ink
   (`page.whitened`): the dots of a blue address were missed as black ink. A
   tinted field is whitened too, so ask the colour: ink is darker than what
   lies within 3 px of it. The default `minInk` is two matching pixels. A
   six-pixel minimum excluded genuine overhangs. Use the highest value on a side
   that another row confirms. Allow one byte of compositor rounding on **all** edges,
   and the possible palette ranges of both paint and composite. A grey midway
   between two of the palette can have become either, in the open page too. Ignore
   edges ≤ `4 × (tolerance + slack)` because levels overlap.
4. Check top and bottom rows only inside the sides and the text band,
   where a majority supports the edge byte and no neighbouring line
   adds ink. Ignore black, unmeasured flush rows or columns, overlapping
   seams up to two rows and whitened cells lighter than the edge.
   Account for neighbouring words, lines and strokes continuing outside
   the bar before counting unexplained ink. Ask as far as the bar goes: ink
   beyond the end of a text that is too short speaks against it (0.1 to 0.3
   points fewer wrong texts pass). Not so ink no higher than a comma, which the
   black can have swallowed unread: 2 of 915 right texts were lost to one.
5. For strings containing `@`, `://` or `www.`, allow an underline, the
   palette's blue-channel mean and missing colour beside the bar.
   Flattening a link can otherwise contradict the correct text.
6. Where a neighbour's ink and the text's meet in one pixel, a bracket that
   leans over the first letter, the page shows one laid over the other. Accept
   that, or the letter alone. A letter that was read in the gap itself is the
   hidden text's. Do not pass it as `explained`, or it covers for every text that
   has another letter there: 59 of 18,520 close wrong names got through on it.

**Limits.** Tight bars can fragment during detection or leave only
one row to estimate the edge. A cut neighbour or an unusual gap can
still contradict the correct string. Padding can hide all evidence.
Most archive bars have none. Beside 16 px text, 24,231 bars ended
3 px below the baseline, where the soft edge crosses letters’ tails.
In tests, 129 of 230 bars drawn this way gave evidence, compared
with about one in four padded bars.

**Repeat the checks.** Run `node test/engine.test.js` and
`node test/hypothesis.test.js`. With the corpus and cached rasters,
run both `node tools/clip-bench.mjs` and `node tools/hypothesis-bench.mjs`
with `--pdf fixtures/corpus/nimbus791/EFTA00751637.pdf --page 1 --pool nimbus791`.
Repeat on `v3.pdf` with `--page 2 --glyphs times16`. Both tools paint
bars on real pages. Use `--open 0,1,2` for exposed columns and
`--edges 196,165,119,74,52` for edge levels. Count wrong characters
separately from refusals. For whole words, compare the known word
with alternatives within ¼ px in width. Count contradictions and
ties separately. Repeat `hypothesis-bench.mjs` with `--rows tight`
to check bars without vertical padding. For known real
bars use `node tools/hypothesis-truth.mjs --pdf X.pdf --page 1 --pool calibri --truth truth.json`
with the coordinates and text described in that file.

## 9. Coloured ink is coverage

For pen channel `C` on white, use `page = (65280 − (255 − C) × e) >> 8`
with `e` from §2. `colourInk` recovers opacity from the channel with
the greatest contrast, so `readGray` and `whitenColored` can reuse black
glyphs. Old caches without RGB cannot recover this information.

### Choose the ink and the allowed pixels

- Look for dark saturated colours with at least 12 fully covered pixels.
  A higher floor loses short words and a lower one can mistake repeated
  partial coverage for a pen. Require a pen to explain three quarters
  of a component's dark pixels within one level. Light edges alone can
  match almost any pen, including JPEG noise.
- A dark core normally needs four pixels. A component up to 12 pixels
  can borrow a nearby converted pen if every pixel fits. Also test pale
  pieces up to 24 pixels with a channel ≤200, such as the bottom of `=`.
  Search within 3 px for neighbouring ink or 12 px along the row if
  a dark pixel supports the match. Preserve nearly neutral pixels
  (spread below 4) next to neutral ink.
- On a palette page, try the opacity ramp from 0 to 256 and group the
  black equivalents that produce each observed colour. Use `bandLo`
  and `bandHi` in `acceptor` for comparisons, failures and residual ink.
  Filter rows using the **darkest accepted** byte or a valid glyph can
  disappear before comparison. Missing palette entries can widen the
  range and admit a false match.

### Count ink removed during cleanup

Whiten other colours. A large component with at least 15% whitened
colour in its padded bounds can be residue of a graphic. Converted text
does not count towards that fraction. Parts of a seal that convert
through a valid pen can still appear as `□`.

Keep text-like dark cores as `lost`. Count four pixels inside the line
or three around a corner on the letter rows. Check ten rows above the
baseline and up to 30 px beyond either end for three dark pixels.
This catches missing names and links. Exclude objects and components
at least 30 px tall from that side check.

`wipedRows` reports a row lost entirely or separated from the letters
by more than 30 px. It leaves thin strokes (≤2 rows and ≥16 px long),
tall shapes and their contents, ink paler than 191 and covered areas
to §18. A piece wholly in a bar's halo or a single row extending from
it can belong to the bar.

### Keep punctuation beside underlines

1. A dark run 9–39 px long can be a short underline. Require 1–3 flat
   rows (±8 per row), white above and below except at descenders,
   letter feet in the two rows above the gap and ink 5–6 rows above
   the stroke in at least a fifth of its columns. Otherwise `=` and
   crossbars can pass. Exclude pieces within 12 px of a longer rule
   on those rows because splitting a rule can change the baseline.
2. Extend rules one or two rows thick over raw runs within 3 px of
   their ends, excluding thin slices of boxes. After recognition,
   ignore remaining bits of a broken underline only on its own rows
   within 24 px. Extending this test by one row can hide a glyph's foot.
3. Keep the two-row padding because tightening it broke composite
   underline rows. For a lone rule, accept exact glyph-on-white pixels
   in the pad (mask 4) only if the candidate touches no box, edge,
   absorbed or foreign cell. Otherwise a clipped letter can pass.
4. Record uncovered pad ink below 160 as residual from three rows
   above the baseline down if at least 60% of free pad cells are ≥240.
   This catches punctuation without treating antialiasing as text.

### What a pen's byte can be

For web and Office colours use `trunc(round(v / 255, 4) × 255)`
(`penByte`). Thus `#888888` gives 135 and `#808080` gives 128.
Three or five decimal places reproduced fewer measured rows.

### The second look: gray, pale and mistaken pens

`otherInks` and `otherLook` retry unresolved rows. A gray word may have
no saturated pixel and several pens can share a line.

1. Use the darkest entry repeated three times in a word. Thin words
   borrow the nearest such pen on that row. Prefer familiar web and
   Office colours whose nearest gamma-space entry matches. Without a
   palette require exact colour. Accept both entries at a tie without
   filling gaps between ties. Impossible colours have an empty range.
2. Return `mask._debris` to the search within 30 px and one line height.
   Give a touching gray mark no darker than the removed letter that
   letter's pen. Otherwise cleanup can silently remove punctuation.
3. Try the strict scan, then §4 on palette pages. Require three distinct
   letters in certified text on the page to establish a pen. Assign each
   letter by most of its dark pixels. A dot or one tinted pixel cannot
   establish a colour. Omit an unused pen only if other pens or the
   redrawn palette explain every pixel.
4. `uncovered` checks original ink from the letter tops to the baseline,
   between letters and 12 px beyond, extending 3 px past a nearby bar.
   Reopen at 0.8 pixel equivalents in the palest pen. Only objects,
   crossing table lines and another line's active `□` can excuse ink.
   Report rim fragments in `boxFrags`. Exact letters still support their
   pen even if other ink reopens the line.

This pass excludes nonwhite panels, flat colour stretches and rows
over 60 px tall. Struck text cannot certify (§14). Inspect `inks` and
`moved` on the live result. Saved formats differ. Replay the synthetic
blue and black twins, palette bands, dots and broken underlines with
`node test/engine.test.js`. Redrawing tests the letters present. Check
for omissions separately with §18.

## 10. The producer's law: advances, size and kerning are per document

Use certified positions to find a layout that reproduces the page.
Matching a glyph shape alone tells you neither its advance nor which
application wrote the PDF.

### Choose a layout

- `producerMetrics` in `render.js` compares the font's advances with
  PDF widths in 1/1000 em, tests the spacing size separately from
  raster size (§6) and tries the face's kerning table. Even a small
  rounding error accumulates. A pair absent from a sample still needs
  a prediction. Maximize reproduced positions, breaking ties in favour
  of PDF quantization, no kerning and a scale closest to 1.
- `producer-rule.js` tests one-run rules (`plain`, `words`, `rounded`)
  and breaks at face changes (`pairs`) or also around links (`links`).
  In the latter models the layout uses exact advances and pair
  adjustments, including spaces. Move the PDF pen by whole thousandths
  of an em and reset to the unrounded layout at kerned pairs. Start
  each run at its predecessor's origin plus its exact width to 1/64 px.
- Try unrounded advances too, with and without kerning (`kerned` and
  `exact`). These explain many linear pages better than Word's grid.
  For justification, solve for one start and one common space per line.
  Rank page rules by stretches reproduced with the face's own space.
  Use fitted spaces only to break ties because they can hide drift.

### Reproduce Word and printer positions

Here *mode* means Word’s compatibility mode (15 since Word 2013).
A *seam* is a boundary between edits that the page does not show.
Adobe Distiller converts print output to PDF.

`word-layout.mjs` and `word-line.mjs` separate reference layout from
the printer grid. On the 600 dpi Word model, use Windows widths at
the **written** size (10 pt can become 9.96). Move a glyph one device
unit when its end would drift more than 1½ units and realign every
1,024 units. Correct PDF widths with a `TJ` adjustment towards zero
when the accumulated difference reaches 3/1000 em. Rounding each
advance independently fails because placement depends on the start.
On one page, 31 of 36 repeated words had different letter offsets
at different starts. Fitting advances per character, scale or tracking
per word, finer grids and hinted widths all failed.

<a id="words-count"></a>

- Restart on the grid at style changes, tabs, hyphens and seams.
  Only mode 15 and later also cut every 256 characters of a run and
  every 512 of a paragraph. Restart the run count at tabs, paragraph cuts,
  manual line breaks, automatic list numbers and page starts. Typed
  numbers count as text. A missed cut can shift every later letter.
- Round margin and indent separately with `placeUnits`. A sum rounded
  once can shift a tab or start by one unit. Distribute justification
  in 1/4096 pt. Older modes give the remainder to the first spaces.
  Mode 15 truncates the running share.
- Older modes never exceed the column. In mode 15, `takesWord` tests
  whether a quarter of the spaces can absorb the excess of one more
  word. Compare the fraction of that quarter needed with the fraction
  of half the spaces that would otherwise stretch. Use whole thousandths
  and accept ties. Simpler comparisons fail at breakpoints.
- Count a ligature as one glyph. With ligatures, use GPOS pairs if
  available, otherwise `kern`. Use rounded design widths for this
  layout. Before mode 15 omit kerning with hyphens and dashes.
  Identification assumes mode 15 for these pairs, so a page full of
  older hyphenated text may fail. Word never kerns beside a nonbreaking
  space. The engine gives it a space’s width but misses that kerning rule.
- Test classic and modern printer widths at the appropriate resolution.
  Drivers can place every glyph on a 300, 600 or 1,200 dpi grid.
  A two-byte Distiller font allows 63 letters per 127-byte piece,
  including spaces. `whoPrinted` also tests scale and translation
  because the exported page may have moved.

### Infer the writer and paragraph

`word-rows.mjs` and `word-source.mjs` work back from visible letters.
`word-docx.mjs` exports the reconstruction. Do not infer a unique
source from matching positions.

1. For a plausible 600 dpi match, `whoWrote` can double the sample and
   include indented lines. Require four exact lines and two in five.
   Compare printers too and keep the result explaining more lines.
   For classic kerning require two additional exact lines in the
   paragraph and lose none.
2. Compare **seam-free** exact lines. Plain advances win a tie because
   too many edit breaks can make plain text look like a 1,200 dpi grid.
   Try plain kerning too. With no previous grid match require three
   lines in five and give an explanatory printer priority. Without
   Word ruler evidence, `why: 'plain'` describes layout only.
3. Infer a justified edge from all lines, even if only paragraph ends
   initially fit. Check small indents on unobscured lines. Without a
   grid use actual line starts (variation up to 0.045 pt), independent
   of line ends. Fill justified lines using the stated PDF widths even
   where individual pens follow exact advances.

### Test a gap without using the candidates to prove it

Require **two known positions**. Use letters immediately beside the
bar, never across a tab. Use a paragraph start or filled end only if
the bar reaches it and two other lines reproduce that boundary. A ragged
end gives no width. Compare gaps with spaces visible on this line,
which can stretch to 40 pt. Decline a filled line without visible spaces.
After a number's tab, stretch only subsequent blanks. `listStop` needs
two visible items with the same label type and column. Keep the measured
stop because several grid positions can share a quarter pixel.

`hasRoom` tests whether any plausible hidden run could preserve the
visible letters **before** trying names. Letting a proposed name
establish the line makes its verdict depend on the other candidates.

- On a printer grid, vary width in 0.005 pt steps, rounding and letter
  count, including hidden letters in the automatic cuts. Distiller
  uses 0.02 pt. A coarser grid skips narrow solutions and a single
  count misses valid lines. Weight feasible widths by letter frequency
  using `p(0) = 1` and `p(w) = Σ frequency(c) × p(w − width(c))`.
- Require 0.0003 pt of weighted room on the grid. For Distiller alone,
  raise this to 0.003 pt inside a line or 0.008 pt at its end. It also
  changes spacing before the gap, so chance fits are common.
  Testing feasibility alone admitted displaced letters even with
  bounds on spacing and drift. Keep the 0.015 pt (`SURE`) allowance.
- Without a grid, `plainHolds` intersects the constraints on start and
  space width.
- With or without a grid, a bar at the end of a line can hide an
  error in the right edge. An extra 0.3 pt looks like wider text.
- Try edits only with evidence elsewhere in the document. A short
  piece can change preceding spacing, so `findEdits` checks both
  placement patterns using the first seven advances except the last
  glyph. Natural boundaries are free. Use up to three seams, four for
  edited documents. Rechecking extra PDF breaks needs two open lines
  each needing at least two breaks. Keep weights, minimum room and
  per-letter limits over up to 64 likely roundings. Unrestricted
  breaks accept shifted text.
- For strict Word grid matches at 600 or 1,200 dpi, start with
  0.10125 pt (0.135 px at 96 dpi). On each side allow
  `1 + floor(0.08 × letters)` outliers another 0.0375 pt because
  occasional letters land one grid step away. A page shift did not
  explain them. Double the candidate limit only when fewer than 60%
  of unobscured lines fit (`loose`). Keep eligibility strict. Each
  reading must span both gaps with its own spaces. Never add panel
  slack or substitute a nominal width for a failed measurement.

**Repeat.** Run `node test/render.test.js` and
`node --test test/producer-rule.test.mjs test/word-*.test.mjs`.
In the separate `recto-eval` checkout use `node recreate.mjs` on saved
reads and the instructions in `probes/word/` (FINDINGS, SOURCE, PRINTED,
BREAKS and DOCUMENTS). Compare known and alternative texts by writer
with `tools/word-printed.mjs hide … --fonts`, `tools/word-room.mjs` and
`tools/word-justified.mjs anchors --against`. Check edit placement with
`tools/word/edit-check.mjs` and limits with `tools/word/strict-matches.mjs`.
Compare the same text at different starts in Word exports decoded at
96 dpi. Count repeated words with different pen offsets separately.
Keep examples used to select thresholds separate from unseen documents.

## 11. Filled rectangles are another rasterizer

MuPDF 1.28 uses `fillPath` for filled rules (`re f`). In float32 start
at `floor(x × 17)` and `floor(y × 15)`. Multiply covered subcolumns
by subrows, with 255 for a full pixel and at least one sample for a
hairline. Apply §2 after the glyphs. Use `rectCoverage` in `ftraster.js`
and `opts.rects` in `renderLine`. Check with `npm run certify:rect`.

Use `post` underline position and thickness and `OS/2` strike position
and size. Treat positions as top edges. This convention does not
establish a particular producer's placement.

## 12. A glyph set can be made when it is needed

The browser and the `ftclone/*.mjs` wrappers use the same rasterizer,
`engine/ftraster.js`. It reads font bytes directly. Run
`npm run certify:ftclone` to compare its output with MuPDF.

1. Call `loadFace(bytes)` for a TrueType or CFF-based OpenType font.
   It reads cmap format 4 or 12, hmtx and decoration metrics.
2. Call `makeSet(face, {sizePx})` for the size you need.
3. Call `set.ensure(text)` to render the required glyphs. Images use
   `trunc(sizePx·64)` and advances use `sizePx` (§6).

`test/ftraster.test.js` compares every record with `tools/fontgen.mjs`
for `dejavuserif786` (TrueType) and `nimbus791` (CFF in OpenType).
Both matched byte for byte.

## 13. A band is rows; a baseline is a cell's

A band is a run of rows with unmasked ink. Table cells can share those
rows but use different baselines. One `□` represents a run of failures.
Keep **all** its pixels, including later pieces starting under its
right end, or a nearby row can certify without those letters.

1. Recheck a side run with at least two failures or a width ≥14 px.
   Leave runs between this line's own glyphs or touching a bar halo
   alone. Probing every lone glyph can exhaust the CPU budget before
   a mixed-font pass runs.
2. Try the whole run, then split at blank rows. Test all sets and
   phases from one row below the lowest ink up to `maxDesc` higher.
   Exclude baselines within two rows of the main line. A change of
   font phase can otherwise split a valid mixed line.
3. Accept fewer failures or at least four letters per remaining `□`.
   Transfer only the rows actually judged. Leave other pixels with
   their band and count each failure once. Read a cell across a stacked
   split from the lower part containing its bottom row.
4. Before trimming a box, preserve a crossing rule under five rows
   thick if it exceeds twice the width of the agreeing segments above
   and below. Refusing to merge rows earlier exposes parts of stacked
   redactions.
5. Join adjacent vertical runs only if their overlap exceeds 80% of
   the longer run. Using the shorter run let a single frame border
   mask most of EFTA00403318 p1. Count rows inside overlapping boxes
   once so a real table border survives the test.

## 14. A rule on the cap line is the capitals'

A dark run of 40 px or more and up to four rows high can be text.
Recheck before discarding it.

- **Capitals.** In the first three ink rows of T, E, F, Z, 5 or 7,
  `capRows` looks for pixels below 160 spanning half the glyph width.
  If every rule row qualifies, uncover it and keep the rescan only
  with at least as many glyphs and no more failures. Retry an unplaced
  band once with top rules uncovered and require the resulting cap
  alignment. A real border usually leaves residual ink.
- **Strikethrough.** Require ink immediately above and below in the
  same column and a uniform stroke at the light end of the row.
  Check within half an em of the baseline. An absolute ten-row window
  can reach another cell. Exclude a letter if the strike covers more
  than half of it. Omit struck text and withhold the line certificate.
- **Repeated signs.** On paper, a sign-height run without 16 consecutive
  pixels within six levels can be typed dashes, stars or equals signs.
  Keep evenly dotted rules. Read underscores with the line above their
  stroke. A dash touching a bar is not automatically an underline.
- **Joined signs.** Test both pale and dark rows. `typedStroke` looks
  for joins differing by ≥2 levels from the mode, at most 3 px wide
  and within 1.25 px of a regular step of 4–16.5 px. Allow one in three
  missing. Split at wider interruptions and exclude hidden sections.
  Shallower joins and wider signs can disappear silently, including
  small underscores and some Arial em dashes.
- **Signs beside or over a bar.** Look for joins only in the part beside
  the bar. Three underscores are enough. Two look like a drawn line.
  If the next sign of the row shows through the bar's soft edge, reopen
  the line (`goesOn`; EFTA00338580 p1). A soft edge darkens what it
  covers by one factor and has no pattern of its own.
- **A bar's edge row.** It can run into the tops of nearby letters across
  one-pixel gaps. Remove such a piece from the rule, or it hides letter
  rows (EFTA00880826 read a comma as a full stop). Keep a short end piece
  if each row has one byte and no stem touches it (EFTA00699885 p1).
- **Signs beside an underline.** A drawn line has one shade. Read a
  stroke of another byte at least 4 px long, or reopen the line. A typed
  `_` behind a link can otherwise pass as the end of its underline. An
  underscore wholly under a black underline cannot be seen.

## 15. A short gray stroke is a quote bar when it is all a bar is

A vertical gray stroke one pixel wide (often 203 or 204) can mark
quoted email. The normal rule threshold is 40 px. For shorter strokes
require all these tests to avoid hiding letters.

| Test | Reason |
|---|---|
| Height at least 15 px | A lowercase `l` in the common sizes is shorter. |
| Same gray value throughout | Letters fade at the ends. |
| White immediately on both sides in every row | This excludes serifs and soft picture edges. |
| Paper at both ends, or an object at least 30 px wide crossing or starting there | A redaction can interrupt a long bar (EFTA00846727 p2). |
| No ink within 10 px to the left or 5 px to the right | Adjacent letters sit closer together. Text usually starts at least 7 px from the bar. |
| No letter within 40 px on the first two rows | The bar reaches above nearby letters. |

Check nested bars separately. They are usually at least 12 px apart.
Ignore neighbouring strokes continuing for 15 rows in the letter test.
Mask only the stroke without padding. Two-pixel blue or dark gray bars
remain unsupported. An isolated pale `|` at 22 px or larger can pass
if a palette turns its ends white. Test `| l I 1 ¶` alone and in lines,
across fonts and eight grays, with and without those faint ends.

## 16. The browser's icon for a missing picture is one picture

By the owner's decision, remove only the known 16 × 16 browser icon.
Compare all 256 pixels with the original or its §4 palette rendering.
A one-pixel mismatch leaves it unresolved. This includes icons whose
transparent corner shows a coloured background and a version with a
lighter fold. Float32 arithmetic and redrawing other icons alongside
it did not resolve every case.

Exclude it **before** `colourInk` or a touching blue letter can vanish.
Keep adjacent text and the frame except for a thin, untouched frame
around a small icon. Its bounds with two pixels of padding on each
side must cover at most 1,320 cells (198 divided by 0.15). Allow two
extra pixels on the perimeter for palette rounding. Drop
internal lines and bars, list the object as `picture` and count it
in `pageResult` so a certificate still records its presence.

## 17. A black stroke of one space is an underlined blank

Mask a single black row with soft endpoints covering 4.00 ±0.02 px
if there is no ink within 16 px on either side, 14 rows above or six
below. That matches a 12 pt Times space and none of the tested glyphs.
Widths of 3.53, 4.65 and 4.71 px stay unresolved. Run
`node test/engine.test.js` for the object and band tests in §§13–17.

## 18. A certificate stands on an account of all ink

### How the final check works

`Engine.account` compares the finished lines with the original page
colours. It works independently of the cleanup mask and the bars that
cleanup detected. It leaves the letters and `□` markers unchanged.

The check accepts ink in five cases.

1. A recognized glyph or an active `□` covers it. A marker replaced by
   a table cell no longer counts.
2. It forms a solid block of one colour at least 5 × 5 px, such as a bar
   or panel.
3. It forms a line of one colour at least 16 px long. Letters and
   blocks may cross the line. Include soft ends, corners, joins, short
   underline sections between descenders and dots one pixel apart.
   If regular joins indicate typed characters (§14), the reader must
   recognize or flag them even under a bar.
4. It lies within 2 px of a block, subject to the exceptions below.
   A connected fragment may also extend up to 4 px beyond a block or
   6 px below it. `boxFrags` records these fragments, such as a hidden
   `g`'s tail or part of an underlined link.
5. It belongs to a quote bar (§15), a missing-picture icon (§16) or
   an underlined blank (§17).

**Exceptions near blocks.** Keep checking ink in gaps 4–8 px wide
between two bars. A slash or comma may fit only there. Also check ink
darker than the block in any RGB channel. For example, black lettering
on a yellow panel can match the panel's blue channel.

### When a line loses its certificate

Count leftover ink if it covers at least a quarter of a black pixel
and the equivalent of 1.25 pixels at its darkest colour. Drop the
second threshold among letters and within 12 px of them. In 63 of
551 tested sets a full stop is almost entirely one dark pixel.

Record the columns in `unsaid` and reopen the line if the ink occupies
its rows and lies within the text or up to 30 px beside it. Otherwise,
add a separate unresolved row. A photo or logo can produce such a row.
For adjacent cells, use the nearer cell. If the ink could belong to
either and lies more than 2 px from both, reopen both.

The lookup, CLI and app run this check when a page has a certified
line. The app excludes added rows when ranking its fallback passes
because none of the passes can recover them.

### Check neighbouring lines

An unread marker can belong to the wrong line. Check each piece
separately or a line can certify without a visible sign.

- Reopen a line when the piece lies between or next to its letters
  and no more than 0.75 em above its baseline.
- For lines at least 0.6 em apart, check pieces within 12 px of the
  letters. Check the upper line if the piece starts at least 0.6 em
  above the lower baseline, including a blank below its own baseline.
  Check the lower line if the piece starts no more than 0.2 em above
  the upper baseline. A comma and the quotes around `"so"` can occupy
  the same area. Reopen both lines if necessary.
- For closer rows, such as adjacent cells, compare distances to the
  letters. Reopen the nearer line.
- Exclude ink covered by the line's own letters, a flat underline
  and the soft edge of a bar.

An unread row can also reopen a line if ink falls between its letters
or within 8 px of them. Reject a small letter when a larger letter on
another line accounts for all its dark pixels. On EFTA00562460 p1 the
stems of `Departure` in another cell produced two full stops. Also
check narrow marks that cannot fit between their neighbours, such as
the apostrophe in the synthetic `P'rice`.

### Check crossing rows

Where two rows overlap, a pixel shows the ink of both letters.
`Engine.crossed` checks each certified letter that touches another row.

- Keep it if the letters of all rows together give every byte.
- Otherwise try every letter of its font. Its own pixels must match
  exactly and no pixel may be darker than on the page. Take the letter
  that gives every byte.
- If letters fit but none gives every byte, mark it `ambiguous` and
  `unproven` and reopen the line. An `l` and an `i` can look the same
  under a black letter of the other row.
- If none fits, keep the letter. The other row is wrong or open.

This is tested on synthetic pages only.

### Results and limits

Closely spaced rows can still lose a mark, especially when an underline
touches the next row. Run `node test/engine.test.js` (`account` and
`withAccount`). Test synthetic rows 9–18 px apart and inspect these
remaining blind spots.

- A mark within 2 px of a bar, such as `[` in `Gmax [` (EFTA00579422 p1),
  or a letter with only one column visible (`is` read as `s`,
  EFTA00076001 p1).
- White text on a coloured cell, smooth shading, ink with less than
  24 levels of contrast or very pale dots. A lone `:` went unreported
  in 4 of 50 synthetic cases across five fonts and grays 135–204.
- A typed row without visible joins, a 16 px stroke such as a large
  em dash, or vertical bars touching across at least four rows. One
  document in about 8,100 lost the separator in `GujaratiMT-Bold|Bold`
  (EFTA00524160 p107). Rotating the §14 test also exposed real table
  borders on 195 pages, including EFTA00620955.
- A wrong glyph that covers the right glyph's ink (§3).

## Word spacing for added text in Recto

Use `engine/word-text.mjs` for plain text. Supply nominal advances in
ems, size, start and width in points. It returns text offsets, origins
and written size. Carry Distiller state between paragraphs of the same
box. Leave vertical layout to Recto and combining marks or complex
scripts to the normal shaper.

- At 600 dpi use measured DirectWrite widths for matching faces,
  otherwise round at the written size. Offset the start by 0.024 pt
  and later arrays by another 0.024 pt per 1,024-unit chunk. Separate
  hyphens and dashes, use five significant digits for starts and
  constant spacing for repeated advance debt. Pass PDF widths through
  one decimal. Word can round either way at exactly 3/1000 em.
  Partly uniform arrays (roughly a third to four fifths alike) remain
  unresolved. Observed position errors reached 0.12 pt.
- The older 1,200 dpi model needs compatible Times New Roman, Arial
  or Courier New at 8, 9, 10, 10.5, 11, 12, 13 or 14 pt. Only regular
  12 pt Times New Roman was checked against old files. Flag other
  cases `uncalibrated` and decline `directUnits`. That option estimates
  wrapping from measurements on already broken lines.
- Distiller XI's 12 pt corrections apply to starts before 122.88 pt.
  Further right the last digit can differ. Other sizes lack a rounding
  table. The 5 and 20 thousandths limits and 127-glyph chunks apply
  across sizes for this writer.

Repeat with `test/word-layout.test.mjs` and recto-eval's
`test/word-text.test.mjs`. The measured inputs in `word-tables.mjs`
come from `probes/word/{directwrite,device-widths-resolutions,distiller-x1200}.json`
and `tools/word-widths`. These checks test placement and wrapping.
Test paragraph recovery separately.
