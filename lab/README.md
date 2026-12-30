# Identify the font and rendering rules

Use the lab when the reader cannot reproduce a document's pixels.
Identify the typeface, size, possible pen positions and blending rule.
Record the result in [families.mjs](families.mjs). See [the measured
rules](../docs/LAWS.md) and [how to check a result](../docs/METHOD.md).

## Search from quick checks to exhaustive tests

Run commands from the repository root. Replace `mystery.pdf` and the
example font names with your inputs. Start with a quick search and
verify promising results against the page pixels. An exhaustive
JavaScript search can take hours.

### 1. Find likely fonts

Build `lab/m-bank.json` before the first scan. Rebuild it when your
local fonts change.

```bash
node lab/mbank.mjs build
node lab/mbank.mjs scan mystery.pdf
```

The scan compares four pixels across a lowercase `m` with local
templates. In the measured run it took about 100 ms per document.
Several fonts can have the same `m`. If the result suggests a face and
size, try generating that set and reading the document.

### 2. Collect character images

```bash
node lab/ingest.mjs mystery.pdf
node lab/harvest.mjs --doc mystery --out h1
```

`ingest.mjs` extracts the page image and OCR layer. Use `harvest.mjs`
only for **monospaced text**. For proportional text, try the [Rust
tool](rust/) `hunt harvest`. It groups connected pixels without assuming
equal character widths. Both tools produce PGM files and `index.json`.

### 3. Test the candidates

Try the families in [families.mjs](families.mjs) first. If you suspect
a particular typeface, vary its size with `--scan`. To test all available
faces, sizes, pen positions and blending rules, use `sweep.mjs`.

```bash
node lab/identify.mjs --targets h1
node lab/identify.mjs --targets h1 --scan tahoma.ttf
node lab/sweep.mjs --targets h1 --fonts all
```

**If the page uses a palette**, try the following search. In this corpus,
62% of pages used a palette. Comparing a rendered gray directly with a
palette entry can miss even a known font. The palette search applies
the page's mapping `Q` before comparing bytes, as described in
[LAWS §4](../docs/LAWS.md#4-producer-post-laws).

```bash
node lab/palettesweep.mjs --pdf mystery.pdf --targets h1 --fonts NimbusRoman-Regular.cff
```

If the blending rule is also unknown, fit the face and size first
([METHOD rule 9](../docs/METHOD.md)). The [Rust search](rust/) ran
40–45 times faster than JavaScript on the two control sweeps. Run
`npm run rust:build` and `npm run rust:certify` before using it.

### 4. Record a verified result

Add the family to [families.mjs](families.mjs) and cite the document
that establishes the match. Build the set with `tools/fontgen.mjs`,
register the pool in `tools/glyph-registry.mjs` and run `npm run gate`.
Use the reader to check the transcript.

## Check the lab against a known document

`npm run lab:selftest` tries to identify `EFTA00751637` without using
the expected result during the search. The corpus is private. The test
skips if the document is missing. A skip gives no result.

The following output shows what to check.

```
PASS  harvest advance fitted from ink alone — 7.418 px (expected 7.418)
PASS  identify verdict — 93/107          PASS  identify hit rate — 87%
PASS  no other family scores at all — 29 families, all 0
PASS  sweep winner — NimbusMonoPS-Regular.cff em64 791 fz
PASS  m-bank: EFTA00751637 — lab:NimbusMonoPS-Regular@791
PASS  m-bank refuses the post-law family at tol 0
```

Check that no other family scored on this example. Investigate any
unexpected match before accepting the result. For `nimbusrom`, the
producer changes the pixels after blending. The bank should find no
match at tolerance 0.

## Check these common sources of error

| Problem | What to check |
|---|---|
| OCR labels disagree with the image | The producer may stretch character positions to fit the ink. Use only word starts as anchors and measure the rest from pixels. The test document's manifest reported 6.001 px for an advance that measured 7.418 px. |
| A glyph has the wrong dimensions | A wide letter can cross a cell boundary. The monospaced harvester discarded 13,210 of 24,502 cells in the test document to avoid clipped images. |
| No family matches | Check which faces were installed. `identify.mjs` counts families it could not try and `sweep.mjs` reports the search range. See [METHOD rule 3](../docs/METHOD.md). |

## Deliberately not here

- The former CUDA matcher recognized 75–98% of characters at 5 ms per
  page but gave no exact certificate. In a profile of 17 examples,
  `mbank scan` spent 20% of its time reading and decompressing, 32%
  finding components and 48% matching. Use `--jobs=8` to try several
  documents in parallel.
- Use `hunt sweep --ckpt` to resume long runs. It saves a line after
  each configuration so an interruption costs at most one configuration.
- Keep one definition of ink in [pgm.mjs](pgm.mjs) and a single target
  format for both harvesters. Keep verified settings in `families.mjs`
  so the next search can use them.
