# Letters that a black bar cuts

How well can a letter be read from its pixels when a black bar hides part of it?
tol0 reads page images: it draws each letter again and compares every pixel.

## The answer

- **Of 3,754 letters with at least one ink pixel left open, 99.5 % are read right.** On other pages
  like these, expect 99.2 to 99.8 %. Before this work it was 56.1 %. 18 letters stay open. One is
  wrong, and it is marked as doubtful.
- **Right is not always certain.** 78.2 % are certain. The other right ones carry a warning.
- **Very little ink is enough.** Of the letters that show a twentieth of their ink or less,
  96 % are read right, 28 % with certainty.
- **A letter that shows nothing is not read.** 291 more letters only darken the bar's gray edge. Of
  those 78 % are read right, none with certainty.

The numbers come from 145 pages of documents kept apart while this step was made. They
hold for pages that tol0 reads without an error, in a font it knows.

![Two charts, before and now: what becomes of cut letters, by how much of their ink stays visible](cut-letters/share.svg)

An example. Three bars cut 21 of 30 letters. 18 of them still show ink, and all 18 are read. The
`ain` of "again" shows nothing and stays open:

![A line of text with three bars, and what is read before and now](cut-letters/example.svg)

## How it was measured

1. Take a page that tol0 reads without an error. So every letter and its place are known.
2. Paint black bars over some of the letters.
3. Read the page again and compare.

There are five kinds of bars. Two end in the middle of a letter, one on its left and one on its
right side. One leaves the **tops** of the letters open, one the **feet**. The fifth is drawn like
most bars in the archive, the collection of PDF files these pages are from: it covers the line, and
only tails (`g`, `p`, `y`) and the outer letters darken its gray edge.

All numbers here are from bars the test tools painted. No line beside a bar of the document
itself is used.

One document in eight was put aside before the work began. The first table comes from those. That
run was made three times on the same pages, because the program was corrected twice after the first:
"certain" became stricter, and two letters went from wrong to right. The share read right was
99.5, 99.4 and 99.5 %. The later tables use other documents, some of them seen during the work.

The program was changed again after that: for bars that touch or stand close to each other, and for
what two other assistants found when they examined it (Astra and Carbon, 31 December 2026). The run
was not made again for it. On 776 bars of other documents the shares stayed as they were, to a tenth
of a percent.

## Result

| Visible ink | Letters | Before: right | Now: right | certain | only an accent in doubt | marked doubtful | Open |
|---|---:|---:|---:|---:|---:|---:|---:|
| none | 3,657 | 0 % | 0 % | 0 % | 0 % | 0 % | 100 % |
| only through the bar's gray edge | 291 | 0 % | 78.0 % | 0 % | 0 % | 78.0 % | 22.0 % |
| up to 5 % | 193 | 10.9 % | 96.4 % | 28.0 % | 2.1 % | 66.3 % | 3.6 % |
| 5 to 10 % | 145 | 11.7 % | 100 % | 44.8 % | 4.1 % | 51.0 % | 0 % |
| 10 to 20 % | 428 | 7.5 % | 98.6 % | 70.3 % | 9.6 % | 18.7 % | 1.4 % |
| 20 to 50 % | 1,270 | 31.3 % | 99.5 % | 79.0 % | 17.4 % | 3.1 % | 0.4 % |
| 50 to 80 % | 1,222 | 93.9 % | 100 % | 88.7 % | 9.7 % | 1.6 % | 0 % |
| over 80 % | 496 | 99.0 % | 100 % | 86.5 % | 12.5 % | 1.0 % | 0 % |
| **any open ink** | **3,754** | **56.1 %** | **99.5 %** | **78.2 %** | **12.1 %** | **9.2 %** | **0.5 %** |

The three columns after "Now: right" are its parts. An accent is in doubt where the bar could hide
one, as in `é`. "None" allows up to 3 of 255 gray levels: one dash was read from that.

**Bars like the archive's leave far less.** Of all letters under them 8.8 % are read right, and none
is certain. Seven of eight show nothing at all.

**The kind of bar matters.** With the tops open 88 % are certain, with the feet open 53 %, because an
accent may be hidden. 65 % of the letters in the table have their tops open.

## How a cut letter is read

tol0 knows how the program that made the page draws each letter: every pixel, at every quarter
of a pixel.

1. **Try every letter at every place.** Under the bar anything may stand. Outside it, every
   pixel must have the right shade of gray.
2. **Join the letters that fit from left to right.** Together they must explain all ink that is
   still visible between the last whole letter before the bar and the first one after it. If no
   text does, take those that leave the least unexplained.
3. **Read a letter only if every such text has it.** Where two texts explain the ink, the letters
   in which they differ stay open.

**When is a letter certain?** The hidden text may be in another font, and a sliver of it can look like
a letter of the first font by chance. So all 119 fonts and sizes tol0 knows were compared with each
other, for a bar of any place and size. What counts are pixels that differ from the one above and
the one to the left, because the rows of a straight stroke are all the same. In 104 of the 119 a
wrong letter never has more than four such pixels, in the others up to eight. A letter is certain if
it has more than any wrong one can have in its font: five in most, up to nine in the others.

## How sure is "certain"?

In all runs without an attack 18,031 cut letters were called certain, half of them on drawn pages.
None was wrong. These attacks tried to change that:

| Attack | Tried | Wrong and called certain |
|---|---:|---:|
| Hidden text in bold, italics, another font or size, gray, letter-spaced, with accents, moved up or down | 7,496 letters | 0 |
| The same text with a dot or comma set over or under its letters | 466 letters | 43 without the mark |
| The worst slivers of each of the 119 fonts, alone and inside a word | 4,636 drawn lines | 0 |
| The worst slivers of five fonts on real pages: alone, after a sign, inside a word, behind another word | 3,467 bars | 0 |
| 16 kinds of bars and pages, as two bars side by side, underlined words, a bar to the end of the line | 34,477 letters | 0 |
| A second program, written apart, looks for another text with the same open pixels | 5,638 letters | 0 |

The third attack is why the number differs by font. With five pixels for all, 52 of 308 drawn lines in
three of the fonts were read wrong and called certain.

What stays open: a mark that no letter of the font has, and a font that was not compared.

## Other fonts and other pages

145 pages chosen by font. "One fits": only one character of the keyboard has these open pixels,
wherever it stands. The letters beside it can settle a few more.

| Font | Size in pixels | Pages | Letters | Right | Certain | One fits |
|---|---|---:|---:|---:|---:|---:|
| Times New Roman and its copies | 13 to 24 | 68 | 1,881 | 99.7 % (99.4–99.9) | 74.3 % | 99.7 % |
| Courier | 12.4, 16 | 12 | 259 | 100 % | 89.2 % | 100 % |
| Cambria | 16 | 5 | 298 | 98.3 % | 69.1 % | 96.3 % |
| Arial | 12 to 16 | 23 | 698 | 98.0 % (96.5–99.2) | 69.9 % | 98.3 % |
| Verdana | 13.3, 16 | 10 | 307 | 96.4 % (95.0–98.9) | 70.0 % | 94.5 % |
| Calibri | 14.7, 16 | 11 | 241 | 96.3 % (91.3–99.0) | 74.3 % | 94.6 % |

Tahoma, Georgia and Segoe UI had fewer than 80 letters each. With only the feet open, 91.5 % are right in
fonts without serifs and all 778 letters in the others: without serifs `l`, `i` and the left stem of `h` are the
same pixels there. On drawn pages in all 119 fonts and sizes 96.4 % were right.

The same bars on pages that other programs could have made (20 pages, about 400 letters each):

| Page | Right |
|---|---:|
| as it is | 99.8 % (99.4–100) |
| white bar instead of black | 99.5 % (98.7–100) |
| bar with a wide soft edge | 99.5 % (98.7–100) |
| saved again with 256 colours | 99.3 % (98.6–100) |
| blue text | 95.8 % (93.2–98.3) |
| dark gray bar | 95.3 % (85.6–100) |
| gray text | 91.8 % (86.0–97.8) |
| bar with round corners | 91.8 % (86.1–95.8) |
| saved again with 16 grays | 89.3 % (83.8–94.1) |
| saved again with 64 grays | 53.2 % (29.7–76.0) |
| every inked pixel up to one gray level off | 6.5 % (0.7–16.4) |
| saved as JPEG | 0 % |

In the last three rows the ordinary reader already loses many lines, or all of them. Then there is
nothing to start from.

## What this does not show

- **It is the best case.** Only pages that tol0 reads perfectly are used: 28 % of the pages with text
  in 15,000 files from one part of the archive. Scans are out of reach.
- **Nobody can check it on real bars**, so no rate is known for them.
- **The letters are not independent.** They stand on 513 different lines, and ten of these hold 39 %.
  The intervals allow for letters that share a page, not for lines that come back.
- **It is mostly one font.** 74 % of the letters in the first table are Times at 16 pixels.
- **In the first table every bar leaves whole letters on both sides of it.**

**How to be safe:** draw the bar higher and wider than the text by a few pixels on every side, and
delete the text below it. The width of the gap still tells something.

## Repeat it

```bash
npm install
node --test test/cuts-solver.test.mjs test/cuts-shapes.test.mjs test/cut-twins.test.mjs
```

These tests draw their own pages. The same measurement on one page that comes with the program:

```bash
node tools/export-glyphs.mjs && node tools/lookup-index.mjs
printf 'email.pdf\t1\n' > pages.tsv
node tools/cut-bench.mjs --list pages.tsv --pdfs synth/out --out now
CUTS=0 node tools/cut-bench.mjs --list pages.tsv --pdfs synth/out --out before
node tools/cut-figures.mjs --run now --before before --out figures
```

The numbers above need the archive, and fonts that may not be passed on.

The other tools: `tools/cut-drawn.mjs` (all fonts and sizes), `cut-worst.mjs` and `cut-twins.mjs` (letters
that look alike), `cut-foes.mjs` (hidden text of other kinds) and `cut-rivals.mjs` (other texts that fit).
The code is `engine/cuts.js`. The rules behind it are in [LAWS.md, section 8](LAWS.md#8-redaction-boxes-a-black-body-and-edges-that-keep-the-glyph).
