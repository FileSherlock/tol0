# Plan and check a bulk read

The one-year target is to read 30% of documents in full at
tolerance 0. Count only documents with every line certified, including the
[check for unexplained ink](LAWS.md#18-a-certificate-stands-on-an-account-of-all-ink).
In `read-report.mjs` use `strictRight`. At least one page must
qualify. Other pages must qualify, be empty or be skipped blanks.

Report older runs without `residual` separately. Missing values can
look like zero. Check `budget` on every page because a page that runs
out of time can look empty. The September sample counted 5,359 of
15,000 documents (35.7%) without `□`. That count alone cannot show
whether the reader met the target.

## Choose the input and reader

The inventory in `bulk-out/inventory-dataset9/` covers 531,238 PDFs
and 1,196,048 pages at `/run/media/jaguarm/Volume/_Epstein/dataset9-more-complete`.
Of 1,055,587 rendered pages, 956,065 have distinct pixels. Report
skips and duplicates so repeated pages do not inflate coverage.
Use each page's palette because 61.6% of pages are indexed.
Start with [email](lookup/NEXT.md) because 48% of rendered pages
have 14 px lines.

From the repository root, set `corpus` to the PDF directory.
Give each job its own output directory. Reuse an existing inventory
by setting `inventory` to its path and skipping the first Node command.

```sh
inventory=bulk-out/inventory
run=bulk-out/sample
node tools/bulk.mjs inventory --in "$corpus" --out "$inventory"
node tools/bulk.mjs read --in "$corpus" --sample 15000 --seed 2026 \
  --inventory "$inventory" --roster bulk --ladder tol0 --out "$run"
node tools/bulk.mjs status --out "$run"
node tools/bulk/read-report.mjs "$run" --inventory "$inventory"
```

For the recorded baseline use `bulk-out/read-baseline-s15000` as
the report input with `bulk-out/inventory-dataset9`. It used engine
`eec39a2` and `app` (22 sets). Match the actual sets when comparing
engines. On 300 documents, switching from `app` (24 sets then) to
`bulk` alone raised the share without `□` from 34.0% to 38.3% and
took 1.6 times as long.

For the app’s reader use `--reader site`. It rejects `--roster`,
`--ladder`, `--pool`, `--glyphs`, `--tol`, `--quant`, `--palette` and `--shadow`
because it chooses its own sets and passes. Count `tot.strict` for
certified lines. `tot.clean` can include residual ink and ±1 or ±2
readings. Check each line’s `tol` because the page’s `pass` gives
the highest tolerance. For lookup comparisons see the
[measurement recipe](lookup/REPORT.md#measuring-it-again).
Reserve `wide` for a retry. In a 300-document comparison it cost
30% more than `bulk`, gained 736 clean lines (615 in one document)
and finished no extra document.

## Protect the machine and the comparison

- Use `tools/bulk.mjs` for heavy work. Keep the memory cap and worker
  limits. A leak across 16 workers once brought down the desktop.
  On Linux, `--cap-gb` limits the entire run through a systemd user
  scope. Without one the runner warns and continues without that cap.
  Keep the low-memory pause, reduced priority and separate queue for
  large files. Monitor a small run before scaling up.
- Destroy MuPDF objects explicitly because finalizers can fall behind.
  Let the coordinator alone write results so records stay complete.
  Use `--shard k/n` to share work across machines.
- Repeat the same command to resume. It skips everything in
  `done.tsv`, including failures, crashes and timeouts. Retry these
  separately. Keep the random draw order for interim reports.
- Do not edit `engine/*.js`, `tools/read-core.mjs`, `tools/bulk/job-*.mjs`,
  `tools/bulk/worker.mjs` or `tools/rasterize-mupdf.mjs` during a run.
  New workers check for changes and stop the run if the versions differ. Experiment in a copy of `engine/ tools/ test/`
  with `node_modules assets fixtures` linked.
- Run the gate and compare lines on the same few hundred documents,
  with each version alone on the machine. Report pages marked
  `budget` separately and exclude them from recognition comparisons.
  Use `pms[i]` for CPU milliseconds on page record `p[i]`. A `null`
  value means the reader skipped that page. See [bulk options](../README.md#read-a-folder-of-pdfs).

## Where time limits lose text

The ladder shares 120 CPU seconds per page. A slow first pass can
leave no time for the mixed-font pass (EFTA01009681 p1). With a
30-second budget, 40 lines got worse for a 4% time saving. In site
mode the default page budget is unlimited. Exceeding an explicit page
budget discards that page. The document timeout still applies.

Rank fonts by the last winning set, line height or an `m` pattern.
Keep a full fallback because filters can miss the right face. Try
the longest band early. Of pages with a reading, 5.5% began with
five unread bands. Stopping there loses the body below a heading.
Test separate pass budgets. The ladder already tries the last
successful pass first when available. Profile the inner probe before
considering a Rust port.

## Identify a missing family

Remeasure with the lookup first. In the September sample, 2,658 of 5,605
documents with unread text had at least ten `m` shapes and no matching
face at any size. Older Windows builds added no matches. On about
3,100 pages whose text layer named `ArialMT` or `CourierNewPSMT`,
only 0–2% of lines read cleanly.

1. Build `node lab/mbank.mjs build` with fonts in `lab/.fontstage/`.
   `TOL0_WINDOWS_FONTS`, `TOL0_USER_FONTS` and `TOL0_FONT_DIRS`
   override those folders. An `m` alone cannot distinguish some
   Windows builds. Older Times versions differ in `k`, `<` and `~`.
2. Skip solid redaction rectangles in `hunt harvest`. Touching
   letters can merge and palette conversion changes bounds.
   Dimension filters and raw `mbank scan`, `identify` or `sweep`
   can reject the right face. Apply `Q(law(coverage))` with the
   page palette (`lab/palettesweep.mjs`).
3. If the drawing law is unknown, fit a monotone curve from
   coverage to byte value at each target's own quarter-pixel phase.
   Rank faces by residual and verify with an exact read. OCR layer
   fonts can identify the OCR tool rather than the original writer.
   Of 741 documents sharing the memo's signature none matched its
   family on page one.

### Check the FBI memo

Keep `EFTA00173953.pdf` local. The memo is public, but the project
does not redistribute it. Without a local copy the gate skips `fbimemo`.

In this 69-page memo, unembedded Times New Roman fell back
to MuPDF's URW Nimbus Roman. Use `nimbusromlin942` in `lab/families.mjs`,
pool `nimbusrom942`, linear mapping and per-page palettes. Body,
10 pt, small caps and red 8 pt use em64 values 942, 849, 768 and 685.
The fit missed by 0–0.1 bytes versus 3 for the nearest rival. FreeType
hinting, GDI, downsampling, Liberation Serif, three Times builds,
Ghostscript and Poppler did not reproduce it.

Check black text first, as requested. Use the [gate](../fixtures/gate-ref/README.md)
for the current partial result. Look at multi-line cells on three
baselines (p26), crossing borders and touching italics. A side pass
can miss the upper line. Extra probes for single glyphs exhausted
the page budget on two other documents. The ±2-row guard prevents
fragmentation but can lose a nearby attachment name (EFTA00942260
p1 y157). On pp55–56 equal glyph bytes can land on different palette
entries in adjacent rows. A fixed nearest-gray rule fails there.

The agency strip contains logos. Converted seal pixels can survive
whitening. Check Symbol or Dingbats for bullets and Zapf Dingbats
for checkboxes, verifying the licence before using MuPDF's embedded
font. For red warnings check the linear +1 adjustment on colour
channels before relaxing tolerance.
