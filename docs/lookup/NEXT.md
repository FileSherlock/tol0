# Next: the common e-mail page

*Session brief, 27 December 2026, branch `v2-lookup`. Delete it when its open
items are closed; what lasts belongs in [REPORT.md](REPORT.md) and
[LAWS.md](../LAWS.md).*

**Decided by the user:** work on the common type of text only, Times New Roman at
16 px (12 pt), as in most e-mails. Pages that were exported again in an unknown way
and messy scans are set aside. So are the plan's sections 3 to 5 (missing fonts, the
separate redraw check, growth and Rust): documented, not dropped.

**Done:** links and leftover ink beside bars, the first two items of this brief. What it
was and what it brought: [REPORT.md](REPORT.md#links-and-bars-on-the-common-e-mail-page).

**Open: what comes next is the user's choice.** The counts for it are below.

## Where it stands

Documents whose main font is `times16`:

| | first sample | second | third, untouched |
|---|---:|---:|---:|
| documents | 866 | 871 | 426 |
| certified in full, before | 378 | 378 | 190 |
| certified in full now | 582 | 584 | 281 |
| every row read, some line not certified | 113 | 118 | 64 |
| some row open | 166 | 167 | 80 |
| nothing certified | 5 | 2 | 1 |

In the first sample 284 are short of certified, 108 of them by one line and 46 by two.

## What stops them

The documents of the first sample with one or two open lines, sorted by the same simple rules
as before (152 documents, 198 lines). Take single counts as approximate.

| what is open | lines | documents | held back by this alone |
|---|---:|---:|---:|
| black text, no bar | 66 | 56 | 45 |
| row of text with no reading | 46 | 43 | 28 |
| line with a redaction bar | 30 | 27 | 21 |
| scrap up to 6 px high | 29 | 24 | 19 |
| underlined link | 16 | 15 | 12 |
| coloured text, no underline | 11 | 9 | 5 |

**The black text is hardly ever text.** All 66 lines were looked at:

| | lines | documents | held back by this alone |
|---|---:|---:|---:|
| a quote bar beside one or two lines, too short for the reader to know it as a line | 27 | 21 | 14 |
| `®`, in "BlackBerry®": the font sets have no such sign | 10 | 8 | 7 |
| emoji and the browser's sign for a missing picture | 11 | | |
| others: `å`, `th` set high, Cyrillic, a single dot, letters at a bar | 18 | | |

The other groups have not been looked at line by line.

## Suggestions, in this order

1. **Short quote bars.** A gray line (204) one pixel wide beside a line of text. The reader
   knows it from about three lines on. Small, and it can be stated and tested; it also stops
   the bars that are read as letters (`l`, `|`).
2. **`®` and `å`** in the glyph sets of Times 16. No rule changes, only two more pictures.
3. Then the rows with no reading and the scraps: look first, 75 lines.

Emoji and pictures are no text. Whether a line with one may count as certified is a question
of what "certified" should mean, and so the user's.

## Why "rows without a reading" is not the number to work on

Of the first sample 1,300 documents have rendered pages. Their 28,731 open rows are
very unevenly spread: 25,367 are in 107 documents on which nothing is certified, a third of
all in one alone (EFTA00237816, 258 pages). One page each of six of the seven largest was
looked at. Four look scanned or scaled after drawing: letters of one kind differ from each
other, with specks or gray around them. No font size will read them exactly. The other two
(EFTA00197371, EFTA00588286) look cleanly drawn, in a font or a scaling the library lacks.

## How to measure it

- **Score:** certified documents and certified lines among those with main font
  `times16`. Report all documents beside it, and those with nothing certified on a line
  of their own.
- **Must not happen:** a certified line lost, or a letter of one changed. Look at every case.
- **The rule is exactness.** What is left over must be explained by how the page was drawn,
  not allowed.
- **Fair sample:** seeds 5077, 6113 and 7919 have all been looked at now. Tune on them, then
  confirm on a new seed that leaves out all earlier runs (`--except`).
- **The engine is shared** with the bulk reader and the app. Run the gate, look at every
  transcript that changes before touching a reference, and leave Recto alone.

```
node tools/bulk.mjs compare --in <corpus> --sample 1500 --seed <new> --except <all earlier runs> --inventory <I> --sizes --lines --out <D>
node tools/lookup/runs-diff.mjs <D of the code before> <D of the code after>
```

The runs behind this page are in `bulk-out/` on this machine: `links-known-before` and `-after`,
`links-fresh-…` and `links-third-…`.
