# Looking the fonts up first: what it gains and what it misses

Measured on 27 December 2026, branch `v2-lookup`. The original comparison is in
[comparison.json](comparison.json) and the earlier reads in [baseline.json](baseline.json).
The lookup still runs separately. The [bar check](#letters-at-a-redaction-bar)
below measures the warnings added since that comparison.

**Corrected the same day after a review.** The first version counted a line as
clean when it had no □, even if ink was left over that no letter explains. Below,
"certified" means neither; the old count is given beside it. What else changed is
at the end.

## In short

- **Same text, a fraction of the time.** On 299 documents (541 rendered
  pages) the lookup certifies 91 documents in full, the current bulk reader
  88. It needs 9 minutes of CPU time in place of 134 minutes: 15 times less.
- **It puts the right fonts together by itself.** On the 29 test pages its
  automatic pools lose no line against the hand-made, certified pools, and read
  a few more.
- **It misses almost nothing the library can read.** Of the rows it left
  open, 977 were read again with all 127 fonts: 2 of them certified
  that way, and those because less of the row is read. (274 more rows were not reached
  within 20 seconds a document.)
- **It does not read many more documents by itself.** What is still unread lacks
  its font in the library, and mostly not a new family: a *size* of Arial, Times
  or Verdana that nobody has added.

## The 300 documents

The usual corpus drive was not mounted, but all 300 documents of the earlier
sample are also on the internal disk. Both readers accept exact pixels only.

| | current reader | lookup |
|---|---:|---:|
| fonts to choose from | 48 | 127 |
| documents certified in full | 88 | 91 |
| pages certified in full | 162 | 171 |
| certified lines | 8,803 | 9,663 |
| counted the old way, without □: documents | 114 | 116 |
| … pages | 198 | 204 |
| … lines | 8,899 | 9,758 |
| rows without any reading | 3,345 | 2,426 |
| CPU per page, median | 7.9 s | 613 ms |
| CPU per page, slowest 5 % from | 52.8 s | 3.3 s |
| CPU, slowest page | 247.7 s | 12.3 s |

Of the current reader's 8,803 certified lines the lookup certifies 8,792 as well, with the same
letters (35 of them with a different number of spaces in a wide gap), and 865 more. The 11 lost ones, looked at one by one:

- 4 end in a letter beside a bar that the lookup refuses because another would fit too;
- 2 have one character more than before beside a bar, and 1 the same letters: what is
  left over there are remnants of the bars, not of text;
- 2 contain strokes that are no text;
- 1 was wrong before and is right now: a name with a missing letter (EFTA00511060 p5);
- 1 is a real loss: one word in a table whose rows are 9 px apart (EFTA00511060 p5).

Most of the gain comes from the wider choice of fonts. 617 of the 865 lines are one
21-page document in Times at 24 px, 101 are in Calibri at 14 px; both sizes are in
the library but not among the bulk reader's 48 fonts, which are few because each one
costs it time. Held to the same 48 fonts the lookup certifies 82 lines more and 11 fewer.
The times are CPU time with several processes running at once, so the factor is
approximate.

Rows that were unfinished before and still are can differ in single letters. The
one pattern in them: in underlined links the current reader gets a `j` or `/`
from a look-alike Times, and the lookup leaves a gap there. Such a row is marked
unfinished by both.

## What it costs

One process on the Ryzen 7 3800X, 29 test pages:

| | |
|---|---:|
| index on disk, 127 fonts | 3.6 MB |
| building it (offline) | 1.2 s |
| loading it | 32 ms |
| first page, everything cold | 543 ms |
| a page once warm, median | 247 ms |
| a page once warm, 95 % below | 1.2 s |
| of that, sending the index through the page's palette, median | 23 ms |
| of that, finding the fonts (scan and choice), median | 44 ms |

Eight of these pages with every font, as the plan's prototype measured it:
14.3 s without the lookup, 2.7 s with it.

In the 300 documents the palette step took 38 ms (median) and 505 ms at worst, so
palettes need no cache. What is left is the exact reader itself: a single scrap
of 78 × 8 pixels can cost it three seconds.

The largest savings are pages nobody can read. Two documents are set in fonts the
library lacks. The one of 17 pages kept the current reader busy for 17 minutes, the
one of 33 pages was cut off after 25; the lookup says "unknown font" after 7 and
24 seconds.

## Automatic pools against certified pools

All comparable pages read at tolerance 0. No clean line is lost.

| page | certified pool | automatic |
|---|---:|---:|
| nimbusrom p5 | 6 clean, 29 marks unread | 7 clean, 21 unread |
| EFTA00173953 p5 | 34 clean, 24 unread | 41 clean, 17 unread |
| report | 33 clean, 2 unread | 34 clean, 1 unread |
| nimbusrom p1 | 16 clean, 573 letters | 17 clean, 616 letters |
| all others | same | same |

The gains are quotes, dashes and small signs from a font the hand-made pool does
not contain. The two Calibri pages (EFTA00038617, EFTA01649149) cannot be
compared: their pool is certified with a tolerance, and the lookup accepts exact
pixels only. It finds their fonts, but no line of them is exact.

## Limits for a first pass

| limit | now | largest seen | suggestion |
|---|---:|---:|---|
| fonts tried on a page | 16 | 7 (test pages: 9) | 12 |
| pixel comparisons on a page | 3,000,000 | 25,622 | 250,000 |
| ink a font must explain alone | 12 px | | keep |
| width of a row tried without a font found on it | 80 px | | keep, one pass only |
| time for one row | none | 3.5 s a pass | 1 s, then mark it as cut off |

No page reached a limit, so tighter ones change no result here. They matter once
the library grows. On a page cut off by a limit every unread row says
`BUDGET_EXHAUSTED`, never "font not found".

## Tried and dropped

- **Patterns of 3 × 4 pixels for pages with few grays.** Of 1.06 million rendered
  pages in the corpus 692 have 3 to 16 grays, and only 17 of those carry more than
  two rows of ink. None gave a clean line with either pattern. Without them the
  index is half the size.
- **All fonts of the page in one pool** as a pass of its own: not one line changed
  on 6,387, and it cost 7 % of the time.
- **Pools before single fonts**: a quarter faster, same clean lines, but it can
  take a letter from the wrong font where two draw it alike. Not done.

Kept, with what they bring on those 6,387 lines: the pass with a taller window
(12 clean lines), narrow rows in which no font was found (7 clean lines). The
search for lone quotes and dashes changed nothing there, but reads
an apostrophe on a test page (nimbusrom p5) and costs nothing measurable.

## Which fonts to add next

No new family yet: **more sizes of fonts the library already has.** 61 of the 299
documents have pages with three or more rows whose font the lookup cannot name.
Those pages were searched for 32 stock Windows fonts at 30 sizes:

- 19 documents are in Arial, Times, Verdana, Calibri or Georgia at a size or style
  the library lacks. With those sizes built for a test, the unread rows on
  their 40 pages fall from 428 to 132 and the clean lines rise from 383 to 568.
- Seen in two documents each, in pixels: Arial and Arial Bold 15, Times and Times
  Bold 13⅓, Times Bold Italic 16. Once each: Arial 9⅓, 10⅔, 18, 21⅓ and 24, Times
  14 and 17⅓, Verdana 10 and 18, Calibri and Georgia 10⅔, and a few more. The sizes
  are scattered, so whole rows of sizes are worth more than single ones.
- The other 42 documents match none of these. 30 of them were also tried with
  Nimbus and Liberation and with the second drawing law: nothing. By eye they are
  Calibri-, Times-, Courier- and Helvetica-like text; several look like scans or
  were scaled after drawing, which no font would solve. They need a look one at
  a time.

More sizes are what the lookup makes affordable: searching those 960 font sizes at
once took 35 ms on a median page (with 20 characters of each).

## Left for later

- The second index tier (many more fonts and sizes), the browser app, Rust and
  threads: sections 3 to 5 of the plan, not started.
- The first tier holds all 127 fonts of the registry. Nothing is in a second one.
- One of the 300 documents is missing here: 33 pages in an unknown font, on which the
  current reader hit the limit of 25 minutes.

## Letters at a redaction bar

**Keep the character and flag it as unproven if fewer than three matching
ink pixels lie clear of the bar.** Matches through a soft edge help the
reader fit the image. Counting them here would miss six warnings. A line
can account for all its pixels and still contain a doubtful character.

| Open pixels matched | Bulk characters | Also fit another character of that size | Kept by the lookup in its own read |
|---|---:|---:|---:|
| 1 | 4 | 4 | 0 |
| 2 | 29 | 0 | 30 |
| 3 or more | 37 | 1 | 36 |

- **Bulk** flagged 33 of 70 clipped characters in 28 of the 299 saved
  documents. Of the 29 two-pixel reads, 24 were `j` or `f`. Rereading
  the saved pass on all 49 pages with clipped characters reproduced the
  old reads apart from the new evidence. All 14 gate transcripts matched
  byte for byte, with no warnings in 619 pages. All 29 baseline pages
  also reproduced their saved reads.
- **Other fonts of the same size** gave alternatives for five bulk readings,
  including the pixel between two bars on EFTA00511060 p17.
  EFTA00149603 p2 had 13 open matches and four alternatives.
  Three pixels do not prove identity.
- **The lookup** chooses its own fonts. On the same 541 rendered pages it
  refused 18 clipped readings in 11 documents and kept 66, flagging 30 in
  25 documents. Separately it marked 19 characters at least half visible
  with alternatives. The counts of certified lines were unchanged.

To repeat the narrow-pool test, run `node tools/clip-pixels.mjs`. On
7,544 placements of letters and digits from 29 other fonts at 16 px,
the reader had only Times and Times Bold to choose from. It claimed 520
characters. It got 253 of 320 one-pixel readings wrong, 16 of 126 on two
pixels, and none of 74 on three pixels.
The warning caught all 269 errors and also marked 177 correct readings.
The test counts pixels the reader matched. In 30 cases it matched just
one of several pixels left exposed. This test used hard edges only.

**Claims check.** All 332 verdicts on 32 bars held. On EFTA00038617 p2,
bar F, the right-hand comma had two open matches and four through the
edge in the certified Calibri pool at tolerance 2. Its reported −0.30 px
width fit is now unknown. Leaving that comma out of the spacing estimate
also moved width fits on that line by up to 0.28 px on E and 0.03 px on J.
See [how to read the warning](../LAWS.md#8-redaction-boxes-a-black-body-and-edges-that-keep-the-glyph).

## Noticed on the way

- A quote bar beside a mail is read as letters (EFTA00562609 p1).
- A letter crossing an underline is off by one gray value in one pixel, which
  leaves a □ in many links.
- How far above a row the reader looks depends on the tallest font in the pool, so
  close table rows read differently with another font list.
- The font search of the browser app (`observedSets`) uses one palette map for all
  ink colours; the lookup had the same flaw and lost lines to it.

## Measuring it again

```
npm run lookup:index
node tools/lookup-baseline.mjs                       # writes gate-out/lookup/baseline.full.json, which git ignores
node tools/bulk.mjs inventory --in <corpus> --out <I>   # says which pages are scans, blank, small or drawn
node tools/bulk.mjs read --list <300 paths> --roster bulk --ladder tol0 --inventory <I> --timeout 1500 --out <A>
node tools/bulk.mjs compare --list <300 paths> --against <A> --out <B> --recall 20
node tools/lookup-report.mjs --bulk <B>
```

Without the inventory the 82 pages that are not rendered text would be read
too. `comparison.json` names the versions of the lookup, the index, the job and the
saved read that the run itself recorded.

`compare --parts` also switches the parts of the lookup off one at a time.

## Corrections after the review

An outside review found these on the same day. Each has a test now.

- **Clean was not certified.** See the table: 25 of the 116 documents that have no □ do have
  ink left over, 26 of 114 with the current reader. The older bulk reports count the same
  way; `read-report.mjs` now prints both numbers.
- **The check of letters beside bars was wrong in both directions.** It missed rivals
  that a font has only at the other half-row position, and it lost letters that
  nothing speaks against, because it read a narrow window again: 9 of the "27
  refused letters" of the first version. It is now a direct comparison of pixels.
- **Ink under a bar counted as evidence for a font.** It no longer does. That exposed
  a tie between two versions of Times, 5 pixels in 54,000 apart, of which the wrong
  one won: the near twin of a font is now tried on the rows that stay open.
- **Limits were not kept.** The search now stops at the exact number of comparisons,
  and the second look with all fonts at its 20 seconds or a moment later (longest: 21 s,
  before: 161 s; 20 of 167 documents cut off).
- **An outdated index loaded without a word.** It now stops with the command to run.
- The report skipped compressed results, the saved baseline did not notice leftover
  ink, and the comparison went by file names alone. All three are fixed.
