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
([what it brought](REPORT.md#gray-pale-and-small-text)), and the account of all ink, on which every certificate now stands
([what it found](REPORT.md#the-account-of-all-ink)). Merged to master on 29 December. The app has the account since then. Gray text comes to it with [the lookup](#the-app-reads-by-lookup-29-december-2026).

**Open: what comes next is the user's choice.** The counts for it are below.

## Where it stands

Documents whose main font is `times16`. "At the start" is before links and bars. The last two samples were first read
with the code before gray text, and no rule was tuned on the very last one.

| | first sample | second | third | seed 10303 | seed 11411 | seed 12853 |
|---|---:|---:|---:|---:|---:|---:|
| documents | 866 | 871 | 426 | 852 | 868 | 915 |
| certified in full, at the start | 378 | 378 | 190 | | | |
| … with links and bars | 582 | 584 | 281 | 575 | | |
| … with short quote bars | 610 | 606 | 295 | | | |
| … with signs at a bar read or marked | 605 | 597 | 290 | | | |
| … with the icon masked | 622 | 613 | 299 | 608 | | |
| … with coloured ink beside a line read or marked | 621 | 612 | 299 | 607 | 593 | 626 |
| … with gray, pale and small text | 650 | 654 | 319 | 650 | 632 | |
| … with the account of all ink, now | 650 | 656 | 319 | 652 | 628 | 665 |

In the first four samples 738 are short of certified, 317 of them by one line and 117 by two. The table below was counted before the account, when it was 320 and 119.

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

## The app reads by lookup (29 December 2026)

Live on unbarpdf.com since 30 December 2026 (Recto `abf5f14`, engine of `1b5fef5`).

What stays open most often, on 500 documents nobody had read (seed 70001; 53 of them miss by one to three rows): letters or remnants at a bar (about 14 of the 53), gray, blue or purple text read in part (6),
a heading in another face (5), the comma or full stop behind an underlined link (5), a lone speck far to the right (4), the full stop of `contained on that site.` in Arial 16 (3), an underscore inside a link (2).
The sign behind a link, the speck, that full stop and the underscore are the cheapest: about 14 of the 53 together.

Built and measured: Recto finds a page's fonts by the lookup's first tier and reads with those, then tries a tolerance on what stays open. Every line says how it was read. Without the new
library file it reads as before. On 313 documents nobody had read 6,809 → 8,087 lines are certified at tolerance 0, in a twentieth of the CPU time.
[How it works, the numbers and the gaps](REPORT.md#the-app-reads-by-lookup-29-december-2026).

The gate is green, with the site's read of every document. What was found in the checks before it goes live, and is repaired, is listed
[in the report](REPORT.md#checked-before-it-goes-live-30-december-2026).

What today's app still does better: a few rows at a tolerance, seven lines whole at ±2 in 409 pages (Known gaps, there). No line certified at tolerance 0 is known to be lost
that does not lack a sign in plain sight; one comes back without a `<` of which a bar leaves one pixel, and names the place (EFTA00631041 p1). After any later change of an engine file: `node tools/sync-recto.mjs`, then
`node tools/recto-cache.mjs`, then Recto's tests. Both repositories go live together.

Known, and older than this change:

- a wrong letter beside a bar whose top row runs into the tops of `i` and `l` (drawn pages only, 1 letter in 570 pages). Cutting such a row back to its bar repairs the one case tried, and changes no line on 138 pages;
- typed underscores that run into a bar and are taken for a drawn line (drawn pages only). A stroke that goes on from a `_` already read has to count as typed;
- `New York. New York 10022` for `New York, …` at an underline over the next row's bar (EFTA00880826 p1): the comma's tail lies in the underline's pad, which is no evidence there;
- where rows overlap by several pixels, ink of the row above can turn a letter into another that fits (`it` read `ít`; drawn pages only, 2 letters in 2,167 pages).

Later, if wanted: a tolerant read for the one or two rows of another build on a page that is otherwise certified, and the second tier (26 of 1,286 documents more, for an index of 4.5 MB and glyphs fetched by size).

## Recto

Before the lookup it was synced on 29 December 2026 (Recto `6c13654`, engine of `0ad3e8a`): rows of dashes and underscores are read there, and the account of all ink runs. With it went two changes in Recto's own files:

- the reader gets the colours a page is shown in (`shown`) also where it has more than 256 of them. Without it the account does not run on such a page, and nothing says so;
- an open row more than twice as tall as the page's lines, a photograph or a logo, has no say in how tall a line of text is, and with it which black bars count as redactions (`box-rules.js`).

Read the app's way on 118 documents, 2,598 → 2,603 lines are certified with nothing left over: 15 rows are new, two are open that lacked a sign in plain sight. CPU time +14 %.

Not done, both optional and in `~/code/tol0-rust/prototype/gray/check/round3/`:

- `fewer-open-rows.diff`: crumbs up to three rows of pixels apart become one open row, so small print on a gray panel is marked less often. It takes six empty rows from the gate's `fbimemo` and changes no text.
- `review3.json`, `app-3`: on a line the account opens, the exact stretches could still be measured from (`unsaid` says where the ink stands). One page of 171 with bars gains by it.

## Noticed, not fixed

- **The gate does not see** a line that is opened by left-over ink alone: it counts □. The summary of `blind-read` could count such lines.
- **Known to go without a word** ([LAWS §18](../LAWS.md#18-a-certificate-stands-on-an-account-of-all-ink) and §14): rows of em dashes or underscores without a seam; a sign that is all within 2 px of a bar;
  a letter of which a bar leaves one column of pixels, which is then not named either (`is` read as `s`, EFTA00076001 p1 y319); white words on a coloured cell; a picture with smooth shading;
  `|` under `|` in four tight rows or more, which counts as a drawn line (EFTA00524160, for example p107 y867 to y904; older than this branch, and one document in some 8,100). The seam rule for underscores turned
  upright finds them, but frees vertical lines on 195 pages of 69 documents, borders of real tables among them (EFTA00620955). It needs something that tells the two apart.
- **Rows that overlap** (cells 9 to 14 px apart, drawn): a blank that runs into the letters of the row below can still go without a word. Not seen on a real page.
- The colons that frame a court caption are said, two open rows for each, and not read (EFTA00065716 p1).
- **Text on a light gray panel** (Google Calendar, some 11 documents) needs a paper colour of its own in the masks and the ramps.
- **Said, but not read** ([the account](REPORT.md#the-account-of-all-ink) opens these lines, and they could be won back):
  - the bullets of a hotel's list, 115 lines in 23 documents of the five samples (EFTA00287890 p2). The mail draws its `•` one level off every `•` of the library;
  - an underscore in an underlined link, 29 lines in 4 documents (`terms_maps.html`, EFTA00344992 p5): it lies in the underline's own row but for a pale one under it;
  - signs beside and between bars, some 35 lines: most of the sign is in sight, but in the bar's margin, where nothing counts as evidence for a letter;
  - two dots of a blue `...` (EFTA00436294 p2), two levels off their pen, and a blue comma (EFTA00916409 p1).
- **Time.** Gray text and the account together make the lookup some 1.8 times as slow as before both, and the account's part, 24 %, is mostly the reading of rows that are
  open now and were not before ([Cost](REPORT.md#the-account-of-all-ink), a profile of 65 pages). To give such a row up earlier is the place to look.
- White paper between bars still goes under the mask with what stands on it (`Barbara Strauch`, EFTA00694840 p1): one box over two bars. The account says so; the words are not read.
- A coloured line whose colours the palette step moved by two levels is not read (`Sepia`, EFTA00628998 p2). The colour step allows one.
- The repair through the palette step stops at six open places in a line. `Shop Now` (EFTA00563767 p2) has seven.
- `test/bulk.test.js` ("the rest goes on beside it") fails when other programs take all 16 threads, and passes on a free machine.
- White lettering on a dark panel is not read (EFTA00448879 p1). Since 29 December an open row says so.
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
- **Fair sample:** seeds 5077, 6113, 7919, 8111, 9241, 10303, 11411 and 12853 have all been looked at now. Tune on them, then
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
`gray-final3` is the code with gray text on the 2,561 documents of the four samples it could change, `gray-new-before` and `-after3` are seed 11411.
**The state `23e585b` on all five samples (the later `8f71fa9` opens one line more, `To` in EFTA01177813) is `account-five`** (6,626 documents, read by `08cdd4a`) with `account-five-alone` (ten that ended at the memory limit), and over them, in this order,
`typed-five`, `typed-more`, `own-five` and `last-five`, the 1,718 documents the last two repairs can reach. The later record of a name counts. EFTA00067130 (110 pages of seed 11411, missing in `gray-new-before`) is left out; `account-five-last` has it.
Seed 12853 is `check-new-before` and `check-new-after`, with `check-new-after-alone`, `-alone2` and `-alone3` for three documents that ended at the memory limit.

`baseline.json` beside this file is the reader of 27 December. Spaces and some lines have changed since, on purpose, so `--verify` against it reports differences; the tests compare the letters only.
