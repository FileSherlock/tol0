# Next steps for email pages

Focus on Times New Roman at 16 px (12 pt), the most common email text.
Leave poor scans, unknown export processes, missing fonts, the separate
redraw check, growth and Rust for later. Keep `®` and `å` marked as
unread. In the first sample those characters affect 13 lines and are
the only obstacle in 10 documents.

## Where to start

In the first four samples 738 emails fell short of a certificate,
317 by one line and 117 by two. These are the fully certified counts
after checking all ink.

| Seed 5077 | Seed 6113 | Seed 7919 | Seed 10303 | Seed 11411 | Seed 12853 |
|---|---|---|---|---|---|
| 650/866 | 656/871 | 319/426 | 652/852 | 628/868 | 665/915 |

1. **Check the ends of bars.** Look for a link's `(` or `<` beside a
   stub of underline, a quote in a missing font, and steps where
   unequal bars meet. The steps can look like letters. Do not infer
   hidden characters. Use the evidence rules in [LAWS §8](../LAWS.md#8-redaction-boxes-a-black-body-and-edges-that-keep-the-glyph).
2. **Finish the small gaps on otherwise complete lines.** Punctuation
   behind a link, a lone speck, the italic full stop in Arial 16 and
   underscores inside a link are read now. Still open are a comma that
   touches the soft end of a blue underline (EFTA00899802 p1), an
   underscore before the first open letter of a link (EFTA00649311 p3)
   and underscores across a bar's soft top row (EFTA00627593 p1).
3. **Try missing faces later** (Garamond, Trebuchet, Comic Sans).
   Leave the decision on certifying lines with emoji to the owner.
   Only mask a missing-picture icon when the pixels match. Of 1,142
   icons, 256 stayed open.

## Known faults

### Text can be wrong or missing

- One or two typed underscores beside or under a bar look like a drawn
  line. The line can be certified without them.
- An underscore hidden wholly by a black underline leaves nothing to
  see. The line is certified without it.
- A bar over the gap of an `i` can still turn `quickly` into `quickiy`
  (synthetic page).
- On 3,840 synthetic pages, 41 lines that were right and certified
  before the repairs of 30 December are open now. Most have one to four
  pixels left at the end of an underline. On real pages one such line
  is known (EFTA00428720 p1, `Padua Stables in Ocala, FL`).

Also check the [limits of the ink check](../LAWS.md#18-a-certificate-stands-on-an-account-of-all-ink).
Seamless rows of dashes or underscores, a mark within 2 px of a bar,
one exposed column, white text on a coloured cell and smooth shading
can escape it. In drawn cells 9–14 px apart, a certified line can
lose a typed blank (`Name: ______`) that touches letters below.
At 14 px it can also lose a mark directly above a Courier letter.

Four or more closely stacked `|` marks can look like a vertical rule
(EFTA00524160 p107). Turning the underscore seam test upright also
released table borders on 195 pages in 69 documents. Find a way to
distinguish the two before using that test. Two-pixel blue or dark
quote bars can escape masking and a blue one can read as `I`
(EFTA00562609 p1).

### The reader reports ink but cannot read it

- Hotel list bullets differ by one level from the library (115 lines
  in 23 documents, EFTA00287890 p2). An underscore can merge with
  the link underline except for a pale row (EFTA00344992 p5).
- A bar margin can contain most of a sign. One mask can also cover
  the paper and words between two bars (EFTA00694840 p1). Each
  court caption colon leaves two open rows (EFTA00065716 p1).
- Blue dots (EFTA00436294 p2), a blue comma (EFTA00916409 p1) and
  `Sepia` (EFTA00628998 p2) remain open. The colour check allows
  one level and the palette can move values by two. Palette repair
  stops at six gaps. `Shop Now` has seven (EFTA00563767 p2).
- Light gray calendar panels need a separate paper colour for masks
  and ramps. White on dark panels stays unread (EFTA00448879 p1).
  See [site comparison](REPORT.md#site-comparison) for tolerant losses.

### Cases to include in regression tests

- Restore missing text beside stacked icons. Two rows lost their
  right column (EFTA00563825), `o` became `□` (EFTA00556930) and only
  `ali` of `alivebo` remains (EFTA00701921).
- The gray retry can miss real text including `Chair, Trusts & Estates
  Group` (EFTA01031718 p2), `EXPLORE THIS PROJECT` (EFTA01136829 p2),
  `WORRY FREE SHOPPING` and `Tax` (EFTA00563825 p1) and a fax number
  (EFTA01182998 p68). A short word alone cannot prove a new gray pen.
- These lines read correctly but remain uncertified. Check `Non-stop`
  under an overlapping row (EFTA00301097 p1), split cells at `SA Western`
  (EFTA00780620 p2), a letter at a nearby size (EFTA01137466 p1),
  two lines beside another cell’s `¥` (EFTA00978456 p1) and one beside
  a short blue quote bar (EFTA00388073 p2).

### Check cost and reliability

The repairs of 30 December raised certified lines from 16,577 to
16,645 on 600 unseen documents (seed 424243, first four pages) and
use about 5 % more time. One right line lost its certificate there
(EFTA00720240 p2, a notch in a bar's soft top edge).

Skipping the tolerant passes on scans (`typeset`) changed no line on
the 1,100 documents of seeds 424243 and 70001. What is left of the
time on hard pages goes into trying baselines (`probeBaseline`, half
the time) and into V8 compiling `scanLine` again and again (helper
threads use as much CPU as the reader). Writing out the pixel tests
of `scanLine` saved only 2%.

On seed 12853, the independent check across all fonts certified
792 of 1,288 documents with gray support and the ink check (`23e585b`).
Three documents hit the memory limit. Rerunning them alone certified
none in either version. On the other 1,285, the reader certified
118,078 lines in 4,732 CPU seconds, 1.83 times the earlier cost.
Use `bulk-out/check-new-before` and `check-new-after` with the
`-alone`, `-alone2` and `-alone3` reruns for that comparison.
The later bar fix (`8f71fa9`) opened one more line across the six
samples (`To` in EFTA01177813 p1) without changing any letters.

On 65 pages, retrying newly opened rows cost most of the ink check’s
time. Test stopping those retries sooner. For the separate gray retry,
trying a few rows first lost 31 or 54 lines in two trials. A third
saved no time.
The pool summary can miss lines opened by residual ink alone.
Check the site results too.

The bulk test “the rest goes on beside it” can fail with all 16
threads busy. One heavily loaded process missed all short quote
bars. The cause remains unknown. It did not recur in 180 attempts
or change any line when the 385 affected documents were rerun.

Two optional experiments remain in
`~/code/tol0-rust/prototype/gray/check/round3/`. Grouping fragments
up to three rows apart (`fewer-open-rows.diff`) removed six empty
memo rows. Measuring only exact spans outside `unsaid` on open lines
(`review3.json`, `app-3`) helped one of 171 pages with bars.

## How to measure it

Count certified documents and lines for `times16` and for all fonts.
Report documents with no certificate separately. They dominate raw
open-row counts (25,300 of 28,530 rows in just 106 documents in
the first sample). Scaled scans can vary from letter to letter.
EFTA00197371 and EFTA00588286 look clean but may need a missing
font or scale.

Run both versions with the same inventory, optional sizes and seed.
Rerun memory failures separately and report timeouts.

For a fresh sample, pass `--except` comma-separated **run directories**.
It reads each `done.tsv`. On the owner’s machine use `selection.except`
in `bulk-out/check-new-before/run.json` (seeds 4099, 5077, 6113, 7919,
8111, 9241, 10303 and 11411). Add `bulk-out/check-new-before` (12853)
and exclude the [site samples](REPORT.md#site-comparison) under
`~/code/tol0-rust/prototype/app-lookup/out/` too.

- Add `tools/runs/site` (20261230).
- Exclude the 600 documents of seed 424243, listed in
  `~/code/tol0-rust/prototype/small-gaps/l0` to `l5`.
- For custom draws, combine `compare-a/sample.txt` (60013),
  `fix/cmp/sample143.txt` (9301230) and `compare-b/list.txt` (70001)
  as `done.tsv` in a fresh directory. Add that directory. The reader
  checks only the PDF name in the first column.

To reuse the first five samples at `23e585b`, read `bulk-out/` runs
`account-five`, `account-five-alone`, `typed-five`, `typed-more`,
`own-five` and `last-five` in order. Keep the last record per document.
`account-five-last` holds the omitted EFTA00067130.

Set `corpus` and `inventory` to the input directories, `seed` to a
new number and `earlier` to the list of run directories. Use absolute
paths so both checkouts see the same data. Run the first command in
each checkout with `out` set to a different directory. Then compare
those directories in order (`before`, `after`).

```bash
node tools/bulk.mjs compare --in "$corpus" --sample 1500 --seed "$seed" \
  --except "$earlier" --inventory "$inventory" --sizes --lines --out "$out"
node tools/lookup/runs-diff.mjs "$before" "$after"
```

Compare the counts of shared documents first. The script groups them
by the font with the most evidence in the first run. It prints corpus
text, so keep its output local. Use `--show N` to see more than the
first 40 changes.

Do not accept a lost certificate or a changed certified letter without
checking the image and resolving the difference. Explain any leftover
ink from the drawing process before certifying. Run `npm run gate`
and inspect every difference before changing references.

Sync only when the owner requests it. For an engine update run
`node tools/sync-recto.mjs` with the full bundle, then
`node tools/recto-cache.mjs` and Recto's tests. Deploy both
repositories together.
