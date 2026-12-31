# tol0

tol0 reads text from the images embedded in PDFs. It draws each candidate
character again and compares the result with the original pixels. At
**tolerance 0**, the predicted bytes must match exactly under the rules
that produced the image.

A certificate tells you how well the glyphs account for the ink. Different
characters can leave the same visible marks, especially at a redaction.
Inspect the warnings before relying on a transcript.

## Read a sample page

Run these commands from the repository root with Node.js and npm. The
example uses only files in this repository.

```bash
npm install
node tools/export-glyphs.mjs
node tools/rasterize-mupdf.mjs --pdf synth/out/email.pdf
node tools/blind-read.mjs --pdf synth/out/email.pdf --all --pool nimbus791 \
  --truth synth/out/email.truth.txt --json p1.json
```

Expect 71 lines, 4,127 glyphs and no unreadable clusters. All 71 rows
match the reference, including spaces.

- The export builds `assets/glyphs/glyphs.bin` from your local glyph sets.
- The rasterizer [decodes the original image](docs/LAWS.md#7-the-page-is-decoded-never-rendered).
  Rendering the PDF again could change the pixels.
- `--pool` selects a group of glyph sets and the matching rules for that
  family of documents. See [the registry](tools/glyph-registry.mjs).
- `--truth` compares the result with known text **after** recognition.
  Omit it when you have no transcript. Use `--page 1` in place of `--all`
  for a single page.

## Check a result

In the JSON, `glyphs` pairs characters with their horizontal positions
in pixels. For example, positions of 37.25 and 44.5 reflect the
[quarter-pixel grid](docs/LAWS.md#1-the-pen-lattice). The reader estimates
space widths from gaps between glyphs.

| What you see | What to check |
|---|---|
| `□` or `fails` above zero | The reader could not identify a cluster of ink. Use `failCols` to locate it. |
| `unread`, `residual` or `unsaid` | Check for [unexplained ink](docs/LAWS.md#18-a-certificate-stands-on-an-account-of-all-ink), even if the text contains no `□`. |
| Positive tolerance | The reader allowed pixel differences. This line lacks a tolerance-0 certificate. |
| `barEvidence` with `unproven` | Fewer than three pixels were visible outside the bar. The transcript still includes the character. |

For a new document, first identify the typeface, size, placement grid
and blending rule. Start with the [lab guide](lab/README.md).
See [Fonts and glyph sets](docs/FONTS.md) if a pool needs fonts you lack.

## Read a folder of PDFs

Replace `pdfs` with your input directory. Use a different output directory
for each job. Repeat a command with the same settings to resume it.

```bash
node tools/bulk.mjs inventory --in pdfs --out bulk-out/inventory
node tools/bulk/inventory-report.mjs bulk-out/inventory
node tools/bulk.mjs read --in pdfs --out bulk-out/read-app --roster app
node tools/bulk.mjs status --out bulk-out/read-app
```

Both readers use `tools/read-core.mjs`. The bulk reader decodes images
directly from each PDF. Workers reuse glyph sets and a single process
writes results. See `tools/bulk/pool.mjs` for memory limits, worker
replacement and how the pool handles large files.

## Attachments printed as base64

A PDF of an email may contain a file printed as lines of base64 text.
One wrong character can corrupt a compressed file. Scan for attachments,
choose a pool, read the pages and check the decoded files in that order.

Replace `pdfs` with the directory that holds the original PDFs.

```bash
node tools/bulk.mjs b64scan --in pdfs --out bulk-out/b64scan
node tools/b64/plan.mjs --scan bulk-out/b64scan --out bulk-out/b64/plan
node tools/b64/read.mjs --plan bulk-out/b64/plan/plan.json --out bulk-out/b64/read
node tools/b64/decode.mjs --run bulk-out/b64/read --pdf pdfs --out bulk-out/archive
```

The scan uses the PDF text layer only to locate likely attachments.
Check `bulk-out/b64/plan/report.tsv` for documents the plan left out,
including the 816 × 1073 px R1 pages. If you also have a tolerant
read, pass its directory to `decode.mjs` with `--alt`.

`decode.mjs` uses MIME headers and line lengths to locate each body.
It handles wrapped lines, spaces, soft hyphens and adjacent markup.
It identifies the format from the bytes and checks it with tools such
as Ghostscript, Pillow, ffmpeg and unzip or by checking DER lengths.
Check `manifest.json` or `index.tsv` beside the files before using them.

| Status | What the decoder could establish |
|---|---|
| **exact** | All characters passed. A format reader accepted the file or the evidence establishes both ends of the body. |
| **incomplete** | The characters passed, but a reader rejected the file, it fell short of its declared size, it was a fragment or its last base64 group was incomplete. |
| **unproven** | The characters passed. The decoder could not establish whether the file is complete. |
| **damaged** | Some characters remain unread. The report lists the affected byte ranges. |

To check the start of a body, look for a marker, MIME headers or a
file signature. The end may be marked by padding, a closing marker,
a MIME boundary, a short last line or a declared size.

InfoPath headers supply file names and sizes. The decoder checks nested
attachments separately. It marks CMS EnvelopedData as `encrypted`.
It lists mail header values (`header-value`) and hidden web form fields
(`form-data`) without saving them as files.

### Check ambiguous characters

The visible part of an `L` may match an `I` if the foot is too faint to
count. Base64 has no spaces, so the distance to the next character can
expose the error. `blocks.mjs` flags unexpectedly wide glyphs and uses
gap widths to narrow the choices for missing characters.

With `--pdf`, `glyphcheck.mjs` compares candidates with the original
pixels. `repair.mjs` accepts a checksum repair only if exactly one
candidate passes. It uses Adler-32 for zlib streams in PDFs and CRC-32
for ZIP members and PNG chunks. For stored ZIP members it solves for
missing bits over GF(2). A CCITT G4 decode alone cannot prove a repair
because incorrect data can still produce a valid page.

## The gate

Run `npm run gate` to compare transcripts and counts byte for byte with
[the reference files](fixtures/gate-ref/README.md). A difference needs
review. A skipped check gives no result.

- **With the bundled examples**, build `glyphs.bin` as above and run
  `node tools/gate.mjs --only synth_ --no-site`. These three examples
  work without private documents.
- **For the full gate**, supply the corpus and fonts. The tools look for
  PDFs in `../pdfs` (override with `PDFS`), then in `fixtures/corpus/`.
  That directory also holds reference text. The `report` case needs a
  saved raster.
- **For the site comparison**, run `node tools/lookup-index.mjs` after
  exporting the bundle. A partial library lets the gate compare the site
  with the pool, but skips comparison with the saved `.site` files.
  Without the index the gate skips the site read.

There are 14 pool cases and one additional site-only Calibri case.
The site uses font lookup and may retry at a higher tolerance. The gate
flags certified lines the site loses or changes, including spacing.
Use `--no-site` to run only the pool checks and `--jobs N` to run
several documents at once.

## Check the renderer and reader

```bash
npm test
npm run synth:check
npm run certify:ftclone
npm run certify:render
npm run certify:rect
npm run rust:build && npm run rust:certify   # optional, requires Cargo
```

The JavaScript rasterizer reproduces MuPDF 1.28 WebAssembly's FreeType
pipeline using fixed-point arithmetic. The glyph tests compare TrueType
and CFF output with MuPDF. The line and rectangle tests check the final
pixels. The [Rust tests](lab/rust/README.md) compare the faster search
with JavaScript on seeded cases and two control sweeps. These checks
use the supplied fonts and examples. Repeat them for a different MuPDF build.

## Update Recto

Edit the shared engine here. Run the gate before copying it to
[Recto](../Recto). The sync defaults to `../Recto` and also accepts
`--recto <path>`. It supports the static site and the older Django layout.

```bash
npm run sync:recto:check    # read only, exit 1 for differences
npm run sync:recto          # replace the copies in Recto
npm run recto-test          # exercise the file input and buttons in Chrome
```

**Check the bundle before syncing.** A fresh clone includes 24 of 127
registered sets. The gate tests selected pools, so it can miss a smaller
dictionary. Sync stops if sets are missing unless you specify
`--allow-partial`. Even then it requires a matching lookup index and
checks that the packed library recovers the bundle and index.

The static site receives the OCR engine, glyph files and the Word modules
for installed plugins. The browser test needs `puppeteer-core`, Chrome
and the test document `EFTA00751637.pdf`.

## Where to read next

| Task | Start here |
|---|---|
| Understand the pixel rules | [LAWS](docs/LAWS.md), especially [redaction edges](docs/LAWS.md#8-redaction-boxes-a-black-body-and-edges-that-keep-the-glyph) and [coloured ink](docs/LAWS.md#9-coloured-ink-is-coverage) |
| Investigate a failed match | [Nine checks](docs/METHOD.md) and [font lookup results](docs/lookup/REPORT.md) |
| See how well cut letters are read | [Letters that a black bar cuts](docs/CUT-LETTERS.md) |
| Reproduce a bug | [Build an example PDF](synth/README.md) |
| Compare the reader and the site | [Gate results and recording instructions](fixtures/gate-ref/README.md) |

## Layout

- `engine/` contains the browser and command-line reader. `render.js`
  draws lines, `lookup.js` selects fonts, `library.js` packs the bundle
  and index, and `readlookup.js` runs the site read.
- `producer-rule.js` models how a program positions letters. The optional
  `word-*.mjs` modules handle Word layout, source reconstruction and DOCX
  output. `distiller-line.mjs` handles Distiller spacing. See LAWS §10.
- `tools/` contains the commands, benchmarks and checks. `lab/` identifies
  unknown fonts. Neither may import the other. Both use `ftclone/`, which
  wraps `engine/ftraster.js`. The tests check this boundary.
- `fonts/` contains the [redistributable fonts](fonts/LICENSES.md).
  `fixtures/` holds the gate references and local inputs.

## Limits near redactions

The reader tests clipped characters against visible pixels and rejects
ambiguous matches. A bar separates text with one space in the transcript
and splits the boxes in Recto. In a two-page `tools/clip-bench.mjs` run,
158 trials were correct, none were wrong and 1,777 were inconclusive.
Reads based only on edge shadows require `--shadow` because they failed
more often than they succeeded on real bars.

`engine/hypothesis.js` draws a proposed string, then draws the bar last.
It reports consistency, contradiction or lack of evidence. A consistent
result cannot identify a hidden word. In 960 Courier and Times trials,
`tools/hypothesis-bench.mjs` never contradicted the known text with one
byte of slack at dark edges. The two Calibri memos in
`tools/hypothesis-truth.mjs` left no useful shadow.
