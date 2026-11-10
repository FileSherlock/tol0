# synth — example PDFs whose every answer is known

The gate's documents are real government PDFs that are never committed, so a
fresh clone reads none of them. The pages here are the other half: drawn by
mupdf in the free faces of `fonts/`, the way the corpus producers drew theirs,
and committed with everything a test needs to know about them. Make your own
when a document shows something the engine gets wrong: a bar it misses, a
logo it calls a bar, a line it cannot read. Copy the case onto a page, give it
the answer it should get, and it becomes a test anyone can run.

```bash
node synth/build.mjs                  # every spec in synth/specs/ → synth/out/
node synth/build.mjs shapes           # just one
node synth/build.mjs --check          # rebuild in memory; exit 1 if synth/out/ differs
node test/synth.test.js               # read every example, hold it to its answer (part of npm test)
node tools/gate.mjs --only synth_     # the same examples through the gate (bundle needed: node tools/export-glyphs.mjs)
```

Reading one by hand is the corpus routine, without the corpus:

```bash
node tools/rasterize-mupdf.mjs --pdf synth/out/email.pdf
node tools/blind-read.mjs --pdf synth/out/email.pdf --all --pool nimbus791 --truth synth/out/email.truth.txt
```

## How a page is made

`build.mjs` draws a spec onto a 96-dpi 8-bit gray pixmap with mupdf (the
version in `node_modules`, recorded in each answer): text through `fillText`
at float pens, one glyph after another, as a producer's text run reaches it;
bars, rules and shapes as filled paths; everything in the order the spec
gives it, so a bar drawn after its text hides it (LAWS §8). The pixmap becomes
the only image of a PDF page — the shape of every corpus document — so the
reader takes it exactly as it takes those: `rasterize-mupdf` decodes the
image, nothing is rendered (LAWS §7).

Text is **read** only in a free face at a size a committed glyph set has
(PROVENANCE `src: 'free'`, plain blend law, black ink):

| face | file | em64 | set |
|---|---|---:|---|
| `mono` | NimbusMonoPS-Regular.cff | 791 | `nimbus791` |
| `roman` | NimbusRoman-Regular-1.12.0.cff | 1024 | `nimbusrom1024` |
| `roman-bold` | NimbusRoman-Bold.cff | 1024 | `nimbusrombd1024` |
| `roman-italic` | NimbusRoman-Italic.cff | 1024 | `nimbusromi1024` |
| `dejavu-serif` | DejaVuSerif.ttf | 786 | `dejavuserif786` |

`sans`, `sans-bold`, `dejavu-mono` and `carlito` can be drawn at any size, as
can every face above at another size or in another gray: that text is
decoration (a logo's initials, white lettering on a plate) and stays out of
the transcript. mupdf's `fillText` is what the sets were certified against
(`npm run certify:render`), so a page made here must read byte-exactly; when
it does not, the reader is wrong, and the page is the regression test.

## What the answer says, and how it is worked out

`synth/out/<name>.truth.txt` is the transcript the reader must write, row for
row. It is computed, never typed: a glyph whose ink lies wholly under a bar is
hidden; each line's shown glyphs, at the ¼-px pens mupdf put them on and with
their set's advances, go through the reader's own `withSpaces` with the page's
space from `Engine.spaceCalib` — so a bar between two words is the one space
the reader writes there, and a table's column gaps are the spaces it will
count. A spec whose answer would be a guess is refused rather than built: a
character its set lacks, a bar over part of a glyph's ink, a mark that touches
text the transcript counts on, ink off the page.

`synth/out/<name>.answer.json` holds the rest: how to read the page (`read`),
the faces and their hashes, every line (baseline, first pen, runs, the text
as drawn when a bar changed it), and every mark with its rectangle in page
pixels and what the engine must make of it (`expect`).

## The spec

```json
{
  "about": "one line: what the page is for",
  "read": { "pool": "nimbus791" },
  "pages": [ { "items": [ … ] } ]
}
```

`read` is a pool from `tools/glyph-registry.mjs`, or `{ "glyphs": "a+b,c",
"tol": 0 }`. A page is 816 × 1056 px (Letter at 96 dpi) unless it says
`"w"`/`"h"`. All coordinates are page pixels. Items are drawn in order.

**Text** — `{ "at": [x, y], "face": "mono", "em64": 791, "lines": [...],
"leading": 17 }`, or `"text": "one line"`. `x` is the first pen (float), `y`
the first baseline (whole px). A line is a string or a list of runs:
`[{ "t": "FROM:", "face": "roman-bold" }, " the rest in the item's face"]`.
`""` keeps a blank line's place. `"gray": 255` draws white; `"read": false`
draws black text that is not read (a size no set has). Items on the same
baseline are one line, as the reader sees them. `"every": true` sets every
glyph of the face's set, in groups of ten, four times over at pens ¼ px apart
(`"width"` wraps it).

**Marks** — each with an optional `"expect"`, `"note"`, `"gray"` (0 = black),
`"residue": true` (below) and `"touches": true` (allow contact with read text):

| mark | drawn | expect by default |
|---|---|---|
| `{ "bar": "words" }` | over those words (first on the page; `{ "over": "w", "nth": 2 }`, `"over": ["line 1", "line 2"]` for a block, `"pad": [x, y]`, default `[0, 1]`) — the glyphs' advances, the line's full height | `bar` |
| `{ "bar": [x0, y0, x1, y1] }` | that rectangle | `bar` |
| `{ "rect": [x0, y0, x1, y1] }` | a filled rectangle | `bar` |
| `{ "rule": [x0, y, x1], "weight": 6 }` | a horizontal rule | `rule` (≤ 4 rows), else `lone rule` |
| `{ "band": "top", "size": 18 }` | along an edge: top, bottom, left, right | `page edge` |
| `{ "plate": [x0, y0, x1, y1], "label": "TEXT", "face": "sans-bold", "em64": 1024 }` | a black plate with centred white lettering | `dark shape` |
| `{ "disc": [cx, cy, r] }` | a filled circle | `dark shape` |
| `{ "poly": [[x, y], …] }` | a filled polygon | `dark shape` |

`expect` is what `detectObjects` and `barShapes` must make of the mark's
pixels: `bar` (a box at the bar's own pixels, ±1, called a bar), `bars` (bars
that touch arrive as one run on the rows they share: every box over it a bar,
together covering it), `dark shape`, `lone rule`, `page edge`, `sliver` (every
box over it no bar, one of them for that reason), `rule` (a rule object, no
bar), `none` (nothing over it called a bar), `any` (not judged). On every page
no box may be called a bar where no bar was drawn.

`residue` says the engine leaves ink of this mark unexplained — a seal its
object masks cut into pieces keeps its round caps, a triangle its point — so
the test lets □ stand inside the mark's rectangle, and nowhere else. A page
with no such mark must read with no □ at all.

## The examples

| example | pages | what it holds |
|---|---:|---|
| `email` | 3 | the `nimbus791` family: an e-mail's wrapped Received headers, a DKIM signature, bars over an address, a name and a three-line paragraph, a quoted reply, a base64 attachment with a bar inside one line, and every glyph of the set at every pen phase |
| `memo` | 2 | Nimbus Roman 12 pt, regular, bold and italic on one line, under a letterhead: a seal of white initials, a 6-px rule, a 2-px rule, bars over names on lines running, a table whose header is white headings on a black row and one of whose cells is barred, a black footer band of white lettering; every glyph of the three faces at every pen phase |
| `shapes` | 1 | which dark boxes are bars: EFTA01987274's 39 × 7 bar beside its label, bars a separator apart, a bar touching a taller block, a bar drawn a row higher than its neighbour; a triangle, a reversed-out wordmark, a disc, an `EMPLOYEE 22` plate, a scanner's band, a heading's thick rule, a signature line |

What they found on the day they were made (2026-11-10), both fixed in
`engine/ocr-engine.js`: a Times `=` at pen phase 0 is two bars three rows
apart, and the short-underline rule took the lower one for an underline under
the upper one and masked the sign (`56789:; ?@`); and the black between a
seal's two white letters, cut off from the rest of the seal's core by the
letters, rested on a taller piece of the seal and so was exempt from the
lone-rule test — a bar.

## Licence

Everything in `synth/out/` is drawn from the free faces in `fonts/`
(LICENSES.md) and from the text in the specs, which is invented: no corpus
pixel and no corpus text is in it, which is why it may be committed when the
corpus may not.
