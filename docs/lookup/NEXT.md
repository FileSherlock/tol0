# Next: the common e-mail page

*Session brief, 27 December 2026, branch `v2-lookup`. Delete it when its open
items are closed; what lasts belongs in [REPORT.md](REPORT.md) and
[LAWS.md](../LAWS.md).*

**Decided by the user:** work on the common type of text only, Times New Roman at
16 px (12 pt), as in most e-mails. Pages that were exported again in an unknown way
and messy scans are set aside. So are the plan's sections 3 to 5 (missing fonts, the
separate redraw check, growth and Rust): documented, not dropped.

**Left out by the user's decision, for simplicity:** `®` and `å`. They are not added to the glyph sets and
stay marked as unread. In the first sample that is 13 lines, and 10 documents are held back by nothing
else.

**Done:** links and leftover ink beside bars
([what it brought](REPORT.md#links-and-bars-on-the-common-e-mail-page)), and short quote
bars ([what it brought](REPORT.md#short-quote-bars)).

**Open: what comes next is the user's choice.** The counts for it are below.

## Where it stands

Documents whose main font is `times16`. "At the start" is before links and bars.

| | first sample | second | third | fourth | last, untouched |
|---|---:|---:|---:|---:|---:|
| documents | 866 | 871 | 426 | 852 | 873 |
| certified in full, at the start | 378 | 378 | 190 | | |
| … with links and bars | 582 | 584 | 281 | 577 | 550 |
| … with short quote bars, now | 610 | 606 | 295 | 598 | 573 |
| every row read, some line not certified | 93 | 104 | 54 | 93 | 121 |
| some row open | 158 | 159 | 76 | 161 | 178 |
| nothing certified | 5 | 2 | 1 | 0 | 1 |

In the first sample 256 are short of certified, 96 of them by one line and 33 by two.

## What stops them

The documents of the first sample with one or two open lines, sorted by the same simple rules
as before (127 documents, 160 lines). Take single counts as approximate.

| what is open | lines | documents | held back by this alone |
|---|---:|---:|---:|
| black text, no bar | 40 | 36 | 32 |
| row of text with no reading | 38 | 35 | 26 |
| scrap up to 6 px high | 29 | 24 | 19 |
| line with a redaction bar | 26 | 23 | 18 |
| underlined link | 16 | 15 | 12 |
| coloured text, no underline | 11 | 9 | 5 |

All 40 lines of black text were looked at:

| | lines | documents | held back by this alone |
|---|---:|---:|---:|
| `®`, in "BlackBerry®" (left out) | 10 | 8 | 7 |
| `å`, in "från" (left out) | 3 | 3 | 3 |
| emoji and the browser's sign for a missing picture | 11 | 10 | 9 |
| others: `th` set high, Cyrillic, a single dot or dash, letters at a bar | 16 | | |

The other groups have not been looked at line by line.

## Suggestions, in this order

1. **The rows with no reading and the scraps:** look first, 67 lines. Set aside for another session.
2. **Emoji and pictures** are no text. Whether a line with one may count as certified is a question
   of what "certified" should mean, and so the user's.
3. The lines with a bar or a link that are still open, 42 in all.

## Why "rows without a reading" is not the number to work on

Of the first sample 1,300 documents have rendered pages. Their 28,719 open rows are
very unevenly spread: 25,368 are in 107 documents on which nothing is certified, a third of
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
- **Fair sample:** seeds 5077, 6113, 7919, 8111 and 9241 have all been looked at now. Tune on them, then
  confirm on a new seed that leaves out all earlier runs (`--except`).
- **The engine is shared** with the bulk reader and the app. Run the gate, look at every
  transcript that changes before touching a reference, and leave Recto alone.

```
node tools/bulk.mjs compare --in <corpus> --sample 1500 --seed <new> --except <all earlier runs> --inventory <I> --sizes --lines --out <D>
node tools/lookup/runs-diff.mjs <D of the code before> <D of the code after>
```

The runs behind this page are in `bulk-out/` on this machine: `links-known-…`, `links-fresh-…` and `links-third-…`
(`-before` and `-after` links and bars), `quote-known-after`, `quote-fresh-after` and `quote-third-after`
(short quote bars, held against the `links-…-after` runs), `quote-new-…` (seed 8111) and
`quote-last-…` (9241), both `-before` and `-after`.
