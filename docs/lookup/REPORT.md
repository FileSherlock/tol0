# Font lookup results and checks

Use the first tier for Recto. It selects fonts from pixel patterns before
reading each row. On 409 pages it certified 8,087 lines against 6,809
for the full sequence of passes (the ladder) with the same 127 sets, using about
one twentieth of the CPU time. The [second tier](#more-sizes-the-second-tier)
helps some individual rows but rarely completes another document.

A **certified** line matches at tolerance 0 with no unread cluster
(`□`) or unexplained ink. In `bulk.mjs read`, `tot.clean` counts
lines without failures even if they have residual ink or need
tolerance. Use `tot.strict` for certified lines. In `bulk.mjs compare`,
`clean` counts certified lines and `unmarked` ignores residual ink.

A complete read needs every text line on every page. Even a certificate
cannot prove a hidden letter or the number of spaces in a gap. See
[LAWS §8](../LAWS.md#8-redaction-boxes-a-black-body-and-edges-that-keep-the-glyph)
and [§18](../LAWS.md#18-a-certificate-stands-on-an-account-of-all-ink)
for evidence rules and [NEXT](NEXT.md) for faults and priorities.

## How the site reads a page

1. **Start at tolerance 0.** `engine/readlookup.js` uses the page's
   palette when available. For unread gray text without a supplied
   palette, displayed colour samples or converted ink, try the observed
   gray map with 3–199 levels or when 126 and 129 occur without 127
   or 128. Require more certified letters overall. Keep a replacement
   row only if it preserves every certified line on that row.
2. **Retry incomplete rows.** For one or two missing signs, require
   at least six read glyphs per gap. Keep the row’s fonts and add only
   same-size fonts with a sign that fits the ink (`fontsAt`). Pooling every font
   of that size took up to 5 seconds per row. Accept only a complete
   row that preserves certified lines. For joined letters (`AAAArwAA`),
   try fonts from the page’s certified lines.
3. **Check whether a tolerance helps.** Different builds of Calibri
   or Cambria can differ by one or two levels. Check text-like rows
   6–60 px high. The span from first to last ink must be at least
   twice the height. Outside bars, at least one fifth of the pixels
   must be paper. Count rows with over one failure per six letters.
   Probe only if this count is positive and at least half the number
   of certified lines, and if the page is typeset (`typeset`): letters
   stand on pure white and their shapes repeat. Scans fail this. Try
   up to four at ±2 in ten seconds. After two consecutive failed probes
   in one document, sample just one row until a probe succeeds.
   Prefer previously useful sizes. Score letters minus three per
   failure, with a minimum of −6 per row. Stop at 12. A positive
   score with a usable size triggers ±1, ±2 and mixed-set ±2 retries.
   Try all sets again if at least half the open rows resolved.
4. **Combine results by row.** Preserve certified lines. Each line
   reports `tol` as 0, 1 or 2. Replace partial exact text only
   with at least as many letters and fewer failures. Recheck the
   ink after merging. Discard a retry that costs an exact line its
   certificate because the new reading may have missed overlapping ink.

At ±10, isolated dots and strokes passed as letters. Keep the limit
at ±2. The probe uses wall time, so a busy machine can leave a Calibri
page open. The gate disables the clock limit.
A Cambria page took 34 seconds in the study.

`engine/library.js` checks the hash of `library.glz`. The 5.1 MB
download pairs glyphs with their index so versions cannot drift. If
it fails, the app logs a warning, uses the previous reader, skips
caching that result and retries the library on the next document.
Boxes retain their own colours and tolerance. The status separates
exact from tolerant matches. Check displayed spaces in Recto itself.
It uses `lineEntries` in `blindocr.js`. The gate and bulk runs use
`read-core.mjs`, so neither tests the app’s spacing.

## Site comparison

Each cell compares the full ladder with lookup, in that order. Both
read up to three pages per document. The [site check](../../fixtures/gate-ref/README.md#the-same-documents-as-the-site-reads-them)
uses the engine with tol0's spacing. It omits the browser's photo
filter and its final choice of redaction boxes.

| | 240 documents, 318 pages (seed 60013) | 73 documents, 91 pages (seed 9301230) |
|---|---:|---:|
| lines certified at tolerance 0 | 5,145 → 6,161 | 1,664 → 1,926 |
| lines whole at ±1, ±2 or ±10 | 664 → 0 | 197 → 0 |
| open rows | 1,952 → 1,560 | 236 → 215 |
| pages with nothing open | 160 → 184 | 53 → 61 |
| CPU time | 12,984 → 607 s | 2,843 → 204 s |
| CPU time of a page, median and slowest | 24.1 → 1.0 s, 753 → 12 s | 17.7 → 1.4 s, 125 → 12 s |
| certified before, not now | 1: a `<` of which one pixel shows at a bar, named in `tips` (EFTA00631041 p1) | 0 |
| whole at a tolerance before, open now | 8: three lack a sign or had one too many, five are right | 2 |

Seed 60013 used a custom draw and informed fixes. For 9301230,
Python's `random.sample` drew 150 names. Seven were already known.
Only 73 of the remaining 143 finished in time with the earlier reader.
That reader also hit a 120 CPU-second cutoff on 39 and 10 pages
respectively. Treat counts and speed ratios as sample results.
Of 262 new certificates in the second sample, 234 agreed with
earlier text and another 17 with the PDF text layer. Only one page
of the other 11 was inspected.

Seven correct ±2 lines stayed open, including `U□smev` (EFTA00981057
p1) and asterisks (EFTA00348967 p1). Two small-print rows lost partial
readings (EFTA00700796 p1). One or two rows from another font build
can miss the tolerant pass. Retrying isolated rows cost 3% overall
and up to 10 seconds per page. Two earlier tolerant readings were wrong.

With tol0’s spacing, the gate kept all 30,789 pool-certified lines.
The 473 extra lines agreed with page images (one repeated text).
Recto’s pixel view reproduced 1,181 of 1,182 exact boxes, including
all 133 in gray or colour. Neither check covers every possible page.

## Exact bulk comparison

One of 300 documents exceeded 25 minutes with the 48-set reader
(33 pages in an unknown font). Compare the other 299 documents,
541 rendered pages. Inventory filtering excluded 82 other pages.

| Measure | Bulk, 48 sets | Lookup, 127 sets |
|---|---:|---:|
| Certified documents | 88 | 91 |
| Certified pages | 162 | 171 |
| Certified lines | 8,803 | 9,663 |
| Documents with no □ | 114 | 116 |
| Rows with no reading | 3,345 | 2,426 |
| CPU time | 134 min | 9 min |
| Median CPU per page | 7.9 s | 613 ms |

All 8,792 shared certificates had the same letters. Spacing differed
in 35. Of the 11 lost, four had rival letters beside bars, five had
bar remnants or stray strokes and one corrected a name. One word was
missed in table rows 9 px apart (EFTA00511060 p5). Changing the tallest
font changes how far the reader looks above the row. Unfinished links
can lose a `j` or `/` from a similar Times face.

With the same 48 sets lookup gained 82 lines and lost 11. Extra sizes
explain most of the wider library's gains, including 617 lines in one
Times 24 document. On 29 test pages automatic selection retained
every manual pool certificate. On a Ryzen 7 3800X one warm process
took a median 192 ms per test page, 1.1 s at the 95th percentile.

## Search limits and alternatives

- Skip pages below three gray levels and 2 × 2 patterns with over
  6,000 matches because they cannot locate a font reliably.
  Limit the search to 16 sets and 3,000,000 comparisons per page.
  Require 12 px of independent ink evidence. Within the 16 sets,
  allow up to four for marks with 5 px on a selected font's line. Distinguish
  up to eight pens. Never count ink under bars as evidence.
- Retry near-identical faces (80% evidence overlap) on open rows
  because two Times versions differed on just 5 of 54,000 pixels.
- Try unsupported rows up to 80 px wide or two rows high. Keep the taller window
  and lone-sign checks too. They recover narrow text and punctuation.
  Report `BUDGET_EXHAUSTED` on cutoff. No clock limits one row,
  so a 78 × 8 px fragment can cost three seconds.
- Exhaustive retry with 127 sets gained two certificates in 977
  unresolved rows, both by reading less. The 20-second document
  budget expired before another 274 rows. A batch can finish late.
- Larger 3 × 4 patterns doubled the index without a clean line on
  the few-gray pages. Another pass pooling all page fonts cost 7%
  and changed nothing in 6,387 lines. Trying pools before individual
  faces saved 25% but assigned identical glyphs to the wrong font.

### Letters at a redaction bar

Compare rival pixels directly at both half-row positions. A narrow
reread dropped valid characters and checking one position missed
alternatives. Few gray levels can hide distinctions in a letter more
than half covered (EFTA00154213). Even 13 visible matches left four
alternatives on EFTA00149603 p2. Preserve `tips` for rejected fragments
so width measurements account for exposed ink. If just one glyph
fits but fewer than three pixels match outside the bar, keep it as
`unproven`. Counting edge pixels too would miss six warnings.

To repeat the narrow-pool test, run `node tools/clip-pixels.mjs`. On
7,544 placements of letters and digits from 29 other fonts at 16 px,
the reader had only Times and Times Bold to choose from. It claimed 520
characters. It got 253 of 320 one-pixel readings wrong, 16 of 126 on two
pixels, and none of 74 on three pixels.
The warning caught all 269 errors and also marked 177 correct readings.
The test counts pixels the reader matched. In 30 cases it matched just
one of several pixels left exposed. This test used hard edges only.

Exclude such weak evidence from spacing and width estimates. On
EFTA00038617 p2 bar F a comma matched only two open pixels. Its width
fit became unknown and removing it shifted another fit by 0.28 px.

## More sizes: the second tier

Build this locally from your own fonts. For rows still open, the
23-size library adds 424 sets across Arial, Times New Roman, Verdana,
Calibri and Georgia in four styles. It needs 63 MB of glyphs and
a 13 MB index under `assets/glyphs/lookup/sizes/`. These local files
stay out of the site bundle. Use whole points 6–14, 16 and 18,
whole pixels 10–20 and 9, 12.8 and 13.6 px. Include all four styles
so a rare sample does not decide the only styles available.
The trial selected sizes seen in at least two documents across the
299 and a 1,500-document sample (seed 4099). The three extra pixel
sizes target smaller email text.

The 20-size trial (364 sets) on 1,499 fresh documents, seed 5077,
added 1,335 certified lines (3.2%) and five complete documents
(532 to 537) for 7% more CPU time. One certificate disappeared
because two pixels fit both `j` and `y`. No certified letter changed.
For the site, the estimated gain is 26 more complete documents
out of 1,286. The proposed download uses a 4.5 MB index and fetches
glyphs by size. Do not add this estimate to the bulk result.

Run `node tools/lookup/prove-sizes.mjs` to draw and read each of the
424 sets. All letters matched, 417 under the expected name and seven
under visually equivalent sets. With the right set withheld, no
neighbour certified a wrong letter on these pages.

## Measuring it again

Run from tol0 in a scratch checkout. The baseline and report writers
update tracked files. [baseline.json](baseline.json) and
[comparison.json](comparison.json) identify the 27 December study.
Later spacing and line changes mean `--verify` can report differences.
The letter tests alone do not check spacing.

### Compare readers on the same documents

Use a quiet machine, the full bundle and the same corpus order.
Set `corpus` to the PDF directory and `list` to a file of 300 PDF
paths, one per line. Use fresh output paths for each new run.
The inventory excludes scans and other non-text pages.

```bash
npm run lookup:index
node tools/lookup-baseline.mjs
node tools/bulk.mjs inventory --in "$corpus" --out bulk-out/inventory
node tools/bulk.mjs read --list "$list" --inventory bulk-out/inventory \
  --roster bulk --ladder tol0 --timeout 1500 --out bulk-out/base
node tools/bulk.mjs compare --list "$list" --against bulk-out/base \
  --recall 20 --out bulk-out/lookup
node tools/lookup-report.mjs --bulk bulk-out/lookup
```

Add `--parts` to `compare` to isolate search stages. The baseline's
full lines stay in `gate-out/lookup/baseline.full.json`. Keep corpus
text local. Record the versions, inventory, hardware, concurrency,
timeouts and both elapsed and CPU time.

### Test more sizes

Use `--fonts` to point the builder to local font files if needed.
Set `selection` to the run used to choose sizes. Recreate that
selection with `lookup-sizes.mjs --wide` and `compare --sizes wide`
on 1,500 documents with seed 4099. Exclude both known groups when
testing on seed 5077. The current build includes all 23 sizes.

```bash
node tools/lookup-sizes.mjs
node tools/bulk.mjs compare --list "$list" --inventory bulk-out/inventory \
  --sizes --out bulk-out/known
node tools/bulk.mjs compare --in "$corpus" --sample 1500 --seed 5077 \
  --except "bulk-out/base,$selection" --inventory bulk-out/inventory \
  --sizes --out bulk-out/fresh
node tools/lookup-report.mjs --only-bulk --sizes known=bulk-out/known,fresh=bulk-out/fresh
```

### Compare the site with the full ladder

Run the [gate](../../fixtures/gate-ref/README.md) and use
`node tools/site-read.mjs --pdf X.pdf --pages 1,2,3` for spot checks.
Use the same saved list for both runs. The original site study used
up to three pages per file. The bulk command reads all eligible
pages, so use matching inputs and label any different scope.

```bash
sets=$(node --input-type=module -e "import {SETS} from './tools/glyph-registry.mjs'; console.log(SETS.map(([name]) => name).join(','))")
node tools/bulk.mjs read --list "$list" --inventory bulk-out/inventory \
  --glyphs "$sets" --ladder all --page-budget 120 --out bulk-out/ladder
node tools/bulk.mjs read --list "$list" --inventory bulk-out/inventory \
  --reader site --out bulk-out/site
python3 tools/lookup/app-diff.py bulk-out/ladder bulk-out/site
```

Keep this output local because differences can quote document text.
`app-diff.py` reads only `part-*.jsonl` and compares shared document
names. If the runner compressed any parts, expand copies into separate
comparison folders alongside copies of the uncompressed parts first.
Check the document total. For the exact-only control use `--ladder tol0`
and `--page-budget 90` on the first 75 of 150 names (seed 20261230).
Repeat with `--roster app` in place of `--glyphs` for the smaller
roster. Use new output directories.

### Verify certificates independently

Inspect every loss and letter change against the image. Check spaces
separately. Count unmatched ink on the original page using shape
alone for bars, frames and pictures. Reusing the reader's masks
missed signs that cleanup had already discarded. On the owner’s machine,
see `~/code/tol0-rust/prototype/gray/check/` for `account.mjs`,
`kinds.py` and `round3/account2.mjs`. Follow its README and update
the local paths before running them.

Redraw gray lines in their original colours and separate exact
pixels, palette ties and known moved ranges. Of 8,379 second-pass
lines, 11 needed inspection at underlines, nearby rows or pale edges.
Repeat with wrong ink levels 1–40 steps away. None of 18,444 trials
certified, compared with all 1,537 rows at the right levels.
These checks do not detect every [known omission](../LAWS.md#results-and-limits).

For a fresh comparison see [sample selection](NEXT.md#how-to-measure-it).
