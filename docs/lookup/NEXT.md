# Next: the common e-mail page

*Session brief, 27 December 2026, written on the branch `v2-lookup`, which went into
`master` on 28 December. Delete it when its open items are closed; what lasts belongs in [REPORT.md](REPORT.md) and
[LAWS.md](../LAWS.md).*

**Decided by the user:** work on the common type of text only, Times New Roman at
16 px (12 pt), as in most e-mails. Pages that were exported again in an unknown way
and messy scans are set aside. So are the plan's sections 3 to 5 (missing fonts, the
separate redraw check, growth and Rust): documented, not dropped.

**Left out by the user's decision, for simplicity:** `®` and `å`. They are not added to the glyph sets and
stay marked as unread. In the first sample that is 13 lines, and 10 documents are held back by nothing
else.

**Done:** links and leftover ink beside bars
([what it brought](REPORT.md#links-and-bars-on-the-common-e-mail-page)), short quote
bars ([what it brought](REPORT.md#short-quote-bars)), signs in plain sight at a bar
([what was wrong](REPORT.md#signs-at-a-bar)) and the browser's missing-picture icon
([what it brought](REPORT.md#the-missing-picture-icon)). Coloured ink that the cleanup takes off beside a line is read or marked
([what was wrong](REPORT.md#coloured-ink-beside-a-line)). The app has all of it since 28 December: it hands the reader
the page's own colours, and measures nothing from a letter with fewer than three open pixels.

**Open: what comes next is the user's choice.** The counts for it are below.

## Where it stands

Documents whose main font is `times16`. "At the start" is before links and bars. The last sample was read only
with the finished code.

| | first sample | second | third | last (seed 10303) |
|---|---:|---:|---:|---:|
| documents | 866 | 871 | 426 | 852 |
| certified in full, at the start | 378 | 378 | 190 | |
| … with links and bars | 582 | 584 | 281 | 575 |
| … with short quote bars | 610 | 606 | 295 | |
| … with signs at a bar read or marked | 605 | 597 | 290 | |
| … with the icon masked | 622 | 613 | 299 | 608 |
| … with coloured ink beside a line read or marked, now | 621 | 612 | 299 | 607 |
| every row read, some line not certified | 96 | 109 | 56 | 107 |
| some row open | 145 | 148 | 70 | 139 |
| nothing certified | 4 | 2 | 1 | 0 |

In the first sample 245 are short of certified, 90 of them by one line and 33 by two.

## What stops them

The documents of the first sample with one or two open lines, sorted by the same simple rules
as before (121 documents, 154 lines). Counted before the last step, which opened one document more (an emoji). Take single
counts as approximate.

| what is open | lines | documents | held back by this alone |
|---|---:|---:|---:|
| black text, no bar | 38 | 34 | 29 |
| line with a redaction bar | 34 | 30 | 21 |
| row of text with no reading | 33 | 31 | 23 |
| scrap up to 6 px high | 20 | 17 | 13 |
| underlined link | 18 | 17 | 12 |
| coloured text, no underline | 11 | 9 | 6 |

The black text, looked at line by line:

| | lines | documents | held back by this alone |
|---|---:|---:|---:|
| `®`, in "BlackBerry®" (left out) | 10 | 8 | 7 |
| `å`, in "från" (left out) | 3 | 3 | 3 |
| emoji | 7 | 6 | 6 |
| others: `th` set high, Cyrillic, a single dot or dash, letters at a bar | 18 | | |

The rows with no reading and the scraps were sorted by another session with ChatGPT Astra
(`tol0-rust/prototype/astra/README.md` on this machine). Of its 75 rows 27 are closed now. Most of the open ones are readable
text, gray, blue or small.

## Suggestions, in this order

1. **Gray, blue and small text** in rows with no reading: the largest group left.
2. **Lines with a bar.** The largest causes: a `(` or `<` of a link with a stub of its underline between it and the bar, a `"` in a
   font the page's pool lacks, and the step where two bars of different width meet, which is no text.
3. **Emoji.** Whether a line with one may count as certified is a question of what "certified" should
   mean, and so the user's.

## Noticed, not fixed

- **Bullets are taken for dust.** The cleanup masks a 3 × 3 `•` some 14 px left of the text, and the line is certified
  without it: 15 lines in 3 documents of the third sample (EFTA00301097 p2, baselines 644 to 698). None of the three documents is
  certified in full.
- A coloured line whose colours the palette step moved by two levels is not read (`Sepia`, EFTA00628998 p2). The colour step allows one.
- The repair through the palette step stops at six open places in a line. `Shop Now` (EFTA00563767 p2) has seven.
- `test/bulk.test.js` ("the rest goes on beside it") fails when other programs take all 16 threads, and passes on a free machine.
- White lettering on a dark panel is not read, and nothing says so (EFTA00448879 p1).
- Quote bars two pixels wide, blue or dark, are not masked: 3 of 1,913 documents.
- 256 of 1,142 missing-picture icons are not explained to the last pixel and stay open.
- Once, in one of some 400 processes, under a very high load, the build before the last read all its pages without finding a single short
  quote bar, and never again in 180 tries. No cause found. The saved runs do not have it: all
  385 documents with a bar or an icon were read again, and every line is the same.

## Why "rows without a reading" is not the number to work on

Of the first sample 1,300 documents have rendered pages. Their 28,530 open rows are
very unevenly spread: 25,300 are in 106 documents on which nothing is certified, a third of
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
- **Fair sample:** seeds 5077, 6113, 7919, 8111, 9241 and 10303 have all been looked at now. Tune on them, then
  confirm on a new seed that leaves out all earlier runs (`--except`).
- **The engine is shared** with the bulk reader and the app. Run the gate, look at every
  transcript that changes before touching a reference. Recto gets a change by a sync, when
  the user asks for one.

```
node tools/bulk.mjs compare --in <corpus> --sample 1500 --seed <new> --except <all earlier runs> --inventory <I> --sizes --lines --out <D>
node tools/lookup/runs-diff.mjs <D of the code before> <D of the code after>
```

The runs behind this page are in `bulk-out/` on this machine: `links-…` (links and bars), `quote-…` (short quote bars, seeds 8111
`-new-` and 9241 `-last-` as well), `sign-…` (signs at a bar), `icon-…` (the icon), `final-new-before` and `-after` (seed 10303) and
`lost-known`, `-fresh`, `-third`, `-new` (the finished code on all four, put together from the runs before and the 1,990 documents read again).
