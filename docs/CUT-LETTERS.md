# Letters that a black bar cuts

How well can a letter be read from its pixels when a black bar hides part of it?
This page gives the answer, how it was measured, and what it does not show.

## The answer

- **Of the letters that still show some ink, 99.5 % are read right** (95 % interval 99.2 to 99.8).
  Without the new step it was 56.1 %. Of 3,754 letters 18 stay open and one was wrong. That one
  was marked as doubtful.
- **Very little ink is enough.** Of the letters that show a twentieth of their ink or less,
  96 % are read right.
- **A letter that shows nothing is never read.** No pixel of the page tells what it was.
- **This is close to the limit.** For 99.3 % of these letters only one character of the
  keyboard fits the open pixels. For the rest, several do.

The numbers come from 145 pages of documents that nobody used while the program was made. They
hold for pages that tol0 reads without an error, in a font it knows.

![Two charts, before and now: what becomes of cut letters, by how much of their ink stays visible](cut-letters/share.svg)

An example, drawn with a free font. Three bars leave 27 of 30 letters some ink, and all 27 are
read. The `ain` of "again" shows nothing and stays open:

![A line of text with three bars, and what is read before and now](cut-letters/example.svg)

## How it was measured

1. Take a page that tol0 reads without an error. So every letter and its place are known.
2. Paint black bars over some of the letters, as a PDF program would.
3. Read the page again and compare.

There are five kinds of bars. Two end in the middle of a letter, one on its left and one on its
right side. One leaves the **tops** of the letters open, one the **feet**. The fifth is drawn like
most bars in the archive: it covers the line, and at most the tails of `g`, `p` or `y` stick out.

Only bars painted for the test are read. Bars that were in a document are left alone, and no line
beside one is used. One document in eight was put aside before the work began. The result above
comes from those, from a single run at the end.

## Result

| Visible ink | Letters | Before: right | Now: right | certain | only an accent in doubt | marked doubtful | Open |
|---|---:|---:|---:|---:|---:|---:|---:|
| none | 3,657 | 0 % | 0 % | 0 % | 0 % | 0 % | 100 % |
| only through the bar's soft edge | 291 | 0 % | 78.0 % | 26.5 % | 2.7 % | 48.8 % | 22.0 % |
| up to 5 % | 193 | 10.9 % | 96.4 % | 51.8 % | 4.1 % | 40.4 % | 3.6 % |
| 5 to 10 % | 145 | 11.7 % | 100 % | 75.2 % | 4.8 % | 20.0 % | 0 % |
| 10 to 20 % | 428 | 7.5 % | 98.6 % | 82.5 % | 10.5 % | 5.6 % | 1.4 % |
| 20 to 50 % | 1,270 | 31.3 % | 99.5 % | 80.6 % | 17.5 % | 1.5 % | 0.4 % |
| 50 to 80 % | 1,222 | 93.9 % | 100 % | 89.6 % | 9.8 % | 0.6 % | 0 % |
| over 80 % | 496 | 99.0 % | 100 % | 86.7 % | 12.5 % | 0.8 % | 0 % |
| **any open ink** | **3,754** | **56.1 %** | **99.5 %** | **82.8 %** | **12.4 %** | **4.3 %** | **0.5 %** |

"Only an accent in doubt" means that the letter is right, but the bar could hide an accent over it,
as in `é`. In this archive that is rare: 57 of 798,270 letters read without an error have one.

**Most real bars leave far less.** Of all letters under bars drawn like the archive's, 8.8 % are read
right, and 1.4 % are certain. Seven of eight such letters show nothing at all.

## How a cut letter is read

tol0 knows how the program that made the page draws each letter: every pixel, at every quarter
of a pixel. So the question is only what fits.

1. **Try every letter at every place.** Under the bar anything may stand. Outside it, every
   pixel must have the right shade of gray.
2. **Join the letters that fit from left to right.** Together they must explain all ink that is
   still visible between the last whole letter before the bar and the first one after it.
3. **Read a letter only if every such text has it.** Where two texts explain the ink, the letters
   in which they differ stay open.

A letter is **certain** if at least five pixels speak for it that do not just repeat their
neighbours. The reason: the hidden text may be in another font, and a sliver of it can look
like a letter of the first font by chance. A search for the worst such cases found up to four pixels.

## How sure is "certain"?

In all final runs 19,589 cut letters were called certain. None was wrong. These attacks tried to
change that:

| Attack | Tried | Wrong and called certain |
|---|---:|---:|
| Hidden text in bold, italics, another font or size, gray, letter-spaced, with accents, moved up or down | 9,418 letters | 0 |
| The worst slivers of another font a search could find, alone | 753 bars | 0 |
| The same after a sign such as `(` | 750 bars | 1 |
| The same behind a word in the line's own font | 738 bars | 0 |
| The same **inside** a word | 748 bars | 17 |
| A second program, written apart, looks for another text with the same open pixels | 5,147 letters | 0 |

The weak point is a change of font inside a word, where the few open pixels were picked to look like
another letter. When the text was chosen at random it did not happen.

The second program found two letters for which another text would do if letters could stand anywhere.
Both are an `i` that could be a `j` in Courier, half a pixel further left. All letters of Courier
are equally wide, so their places are known, and that settles it.

## Other fonts and other pages

Letters with some open ink, on 150 pages chosen by font. A wide interval means few letters.

| Font | Size in pixels | Letters | Right | Certain | Could be told at all |
|---|---|---:|---:|---:|---:|
| Times New Roman and its copies | 13 to 24 | 2,070 | 99.3 % (98.9–99.7) | 80.6 % | 99.6 % |
| Arial | 12 to 16 | 771 | 98.7 % (97.6–99.4) | 81.7 % | 98.4 % |
| Courier | 12.4, 16 | 297 | 98.7 % (97.6–99.7) | 82.2 % | 98.0 % |
| Cambria | 16 | 317 | 96.5 % (94.6–98.9) | 76.0 % | 96.2 % |
| Verdana | 13.3, 16 | 283 | 92.9 % (88.5–96.1) | 78.1 % | 92.6 % |
| Calibri | 14.7, 16 | 234 | 90.6 % (84.1–96.0) | 76.5 % | 90.6 % |

Fonts without serifs do worse because their letters are more alike: with the top hidden, `l`, `i` and
the left stem of `h` are the same pixels. On drawn pages in 119 fonts and sizes from 10 to 27 pixels,
96.3 % were right where 96.4 % could be told.

The same bars on pages that other programs could have made (12 pages, 273 letters each):

| Page | Right |
|---|---:|
| as it is | 99.6 % (98.7–100) |
| white bar instead of black | 99.3 % (98.1–100) |
| bar with a wide soft edge | 98.9 % (97.4–100) |
| saved again with 256 colours | 98.5 % (96.5–99.7) |
| bar with round corners | 94.5 % (87.5–98.9) |
| blue text | 93.4 % (89.8–96.7) |
| dark gray bar | 90.1 % (76.7–99.1) |
| gray text | 89.0 % (78.6–96.8) |
| saved again with 16 grays | 91.2 % (87.0–94.7) |
| saved again with 64 grays | 48.7 % (20.9–78.1) |
| every inked pixel up to one gray level off | 0 % |
| saved as JPEG | 0 % |

The last two rows are the end of this method: it compares exact shades of gray. With 64 grays the
ordinary reader already loses whole lines, so there is nothing to start from.

## What this does not show

- **It is the best case.** tol0 reads the pages of the first table perfectly. Such pages are 28 % of the
  archive's pages with text. Scans and photos are out of reach.
- **Nobody can check it on real bars.** Whoever has the hidden text does not need the method.
  So no rate is known for them.
- **The letters are not independent.** Several stand on one page, and some lines come back on many
  pages. The 3,754 letters stand on 513 different lines. The intervals allow for pages, not for lines.
- **The first table is mostly one font.** 74 % of its letters are Times at 16 pixels, 15 % Courier at 13.
- **A mark that is no accent** and that no font here has, such as a dot under a letter, is not looked for.

`readCuts` reads only at bars the caller names, and only the test tools call it. What is learned here
goes into warnings before a document is published.

**How to be safe:** draw the bar higher and wider than the text by a few pixels on every side, and
delete the text below it. A letter that shows no pixel cannot be read this way. The width of the
gap still tells something, but that is another question.

## Repeat it

```bash
npm install
node --test test/cuts-solver.test.mjs test/cuts-shapes.test.mjs
```

These tests draw their own pages and need no documents. With a folder of PDFs and a list of pages
that are read without an error (`file<TAB>page`):

```bash
node tools/cut-bench.mjs --list pages.tsv --pdfs <folder> --seed 1 --pages 120 --out now
CUTS=0 node tools/cut-bench.mjs --list pages.tsv --pdfs <folder> --seed 1 --pages 120 --out before
node tools/cut-figures.mjs --run now --before before
```

| Tool | Question |
|---|---|
| `tools/cut-bench.mjs` | How many cut letters are read? `--fonts` by font, `--papers` on other pages |
| `tools/cut-drawn.mjs` | And in all 119 fonts and sizes of the library? |
| `tools/cut-foes.mjs` | Can hidden text of another kind fool it? |
| `tools/cut-twins.mjs` | Which slivers of two fonts look most alike? |
| `tools/cut-rivals.mjs` | Is there another text with the same open pixels? |
| `tools/cut-figures.mjs` | Draws the two pictures of this page |

The code is `engine/cuts.js`. The rules behind it are in [LAWS.md, section 8](LAWS.md#8-redaction-boxes-a-black-body-and-edges-that-keep-the-glyph).
