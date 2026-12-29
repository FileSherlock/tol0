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
the page's own colours, and measures nothing from a letter with fewer than three open pixels. Then gray, blue and small text
([what it brought](REPORT.md#gray-pale-and-small-text)), on this branch only: the app does not have that.

**Open: what comes next is the user's choice.** The counts for it are below.

## Where it stands

Documents whose main font is `times16`. "At the start" is before links and bars. The last sample (seed 11411) was read only
by the code before gray text and by the finished code.

| | first sample | second | third | seed 10303 | seed 11411 |
|---|---:|---:|---:|---:|---:|
| documents | 866 | 871 | 426 | 852 | 868 |
| certified in full, at the start | 378 | 378 | 190 | | |
| … with links and bars | 582 | 584 | 281 | 575 | |
| … with short quote bars | 610 | 606 | 295 | | |
| … with signs at a bar read or marked | 605 | 597 | 290 | | |
| … with the icon masked | 622 | 613 | 299 | 608 | |
| … with coloured ink beside a line read or marked | 621 | 612 | 299 | 607 | 593 |
| … with gray, pale and small text, now | 650 | 654 | 319 | 650 | 632 |

In the first four samples 741 are short of certified, 320 of them by one line and 119 by two.

## What stops them

The documents of the first four samples with one or two open lines (439 documents), sorted by simple rules. Take single counts as approximate.

| what is open | documents | held back by this alone |
|---|---:|---:|
| black text, no bar | 130 | 101 |
| line with a redaction bar | 124 | 93 |
| row of text with no reading | 100 | 74 |
| link | 72 | 60 |
| coloured text, no link | 21 | 17 |
| gray or coloured text the second look reads in part | 23 | 19 |
| row of colour with no reading | 19 | 11 |

An earlier count of the black text, line by line and in the first sample only: `®` in "BlackBerry®" 10 lines and `å` in "från" 3 (both left out), emoji 7,
others 18: `th` set high, Cyrillic, a single dot or dash, letters at a bar.

The rows with no reading are now other fonts, icons that stand on each other, `Couldn't load plugin.` in a bold gray, and rows cut by a bar.

## Suggestions, in this order

1. **Lines with a bar.** The largest causes: a `(` or `<` of a link with a stub of its underline between it and the bar, a `"` in a
   font the page's pool lacks, and the step where two bars of different width meet, which is no text.
2. **Missing fonts** (Garamond, Trebuchet, Comic Sans): left out of the last step on purpose.
3. **Emoji.** Whether a line with one may count as certified is a question of what "certified" should
   mean, and so the user's.

## Noticed, not fixed

- **A rule at a line's edge can void its letters.** They are taken for struck out, dropped without a word, and the line is certified: `Subjec` for `Subject:` in
  EFTA00675020, a document certified in full. A wrong certificate, older than this branch's last step. Seven such lines in the four samples (also EFTA00351836 p2, EFTA00163638 p3,
  EFTA01116190, EFTA00420348, EFTA00080552, EFTA00696738), beside one real strike (EFTA00873585).
- **Text on a light gray panel** (Google Calendar, some 11 documents) needs a paper colour of its own in the masks and the ramps.
- **Signs are still taken for dust on the first look**, as on the second until 29 December ([what was wrong](REPORT.md#corrected-signs-that-had-been-taken-for-dust)): the comma after `Jeffrey`
  (EFTA00777891 p1), two dots of `tomorrow..` (EFTA00436294 p2). The cleanup names its debris now (`mask._debris`), the first look does not ask for it.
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
- **Fair sample:** seeds 5077, 6113, 7919, 8111, 9241, 10303 and 11411 have all been looked at now. Tune on them, then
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
`lost-known`, `-fresh`, `-third`, `-new` (the code before gray text on all four, put together from the runs before and the 1,990 documents read again).
`gray-final3` is the finished code on the 2,561 documents of the four samples it could change, `gray-new-before` and `-after3` are seed 11411.
