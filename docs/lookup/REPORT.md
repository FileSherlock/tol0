# Looking the fonts up first: what it gains and what it misses

Measured on 27 December 2026, branch `v2-lookup`. The numbers come from
[comparison.json](comparison.json); [baseline.json](baseline.json) holds the
current reader before any change. The lookup runs beside the reader. Nothing a
user sees has changed.

## In short

- **Same text, a fraction of the time.** On 299 documents (541 rendered
  pages) the lookup gets 116 documents fully right, the current bulk reader
  114. It needs 7 minutes of CPU time in place of 120 minutes: 16 times less.
- **It puts the right fonts together by itself.** On the 29 test pages its
  automatic pools lose no line against the hand-made, certified pools, and read
  a few more.
- **It misses almost nothing the library can read.** Rows it left open were read
  again with all 127 fonts: 1,260 rows, one more clean line.
- **It does not read many more documents by itself.** What is still unread lacks
  its font in the library, and mostly not a new family: a *size* of Arial, Times
  or Verdana that nobody has added.

## The 300 documents

The usual corpus drive was not mounted, but all 300 documents of the earlier
sample are also on the internal disk. Both readers accept exact pixels only.

| | current reader | lookup |
|---|---:|---:|
| fonts to choose from | 48 | 127 |
| documents fully right | 114 | 116 |
| pages with nothing left open | 198 | 204 |
| clean lines | 8,923 | 9,725 |
| rows without any reading | 3,337 | 2,439 |
| CPU per page, median | 7.1 s | 441 ms |
| CPU per page, slowest 5 % from | 51.3 s | 2.8 s |
| CPU, slowest page | 224.9 s | 9.0 s |

Of the current reader's 8,923 clean lines the lookup returns 8,903, with the same
letters (41 of them with a different number of spaces in a wide gap), and 808 more. The 20 lost ones, looked at one by one:

- 11 end in one or two letters beside a redaction bar that the lookup refuses (see
  "Noticed on the way");
- 6 contain strokes that are no text: a ruled line read as dashes, a bar's edge as `|`;
- 2 were wrong before and are right now: a name with a missing letter
  (EFTA00511060 p5), an address with a dot too many (EFTA00694278 p3);
- 1 is a real loss: one word in a table whose rows are 9 px apart (EFTA00511060 p5).

The gain comes from the wider choice of fonts. 619 of the 808 lines are one
21-page document in Times at 24 px, 101 are in Calibri at 14 px; both sizes are in
the library but not among the bulk reader's 48 fonts, which are few because each one
costs it time. Held to the same 48 fonts the lookup reads the same text: 22 lines
more, 20 fewer. The times are CPU time with several processes running at once, so
the factor is approximate.

Rows that were unfinished before and still are can differ in single letters. The
one pattern in them: in underlined links the current reader gets a `j` or `/`
from a look-alike Times, and the lookup leaves a gap there. Such a row is marked unfinished by both.

## What it costs

One process on the Ryzen 7 3800X, 29 test pages:

| | |
|---|---:|
| index on disk, 127 fonts | 3.6 MB |
| building it (offline) | 1.3 s |
| loading it | 28 ms |
| first page, everything cold | 527 ms |
| a page once warm, median | 208 ms |
| a page once warm, 95 % below | 1.0 s |
| of that, sending the index through the page's palette, median | 31 ms |
| of that, finding the fonts (scan and choice), median | 29 ms |

Eight of these pages with every font, as the plan's prototype measured it:
15.1 s without the lookup, 2.2 s with it.

In the 300 documents the palette step took 22 ms (median) and 408 ms at worst, so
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
the library grows. A page cut off by a limit says `BUDGET_EXHAUSTED`; it is never
reported as "font not found".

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

## Noticed on the way

These are in the current reader and were not touched.

- **A letter beside a redaction bar can rest on one or two pixels.** Given only a
  page's own fonts, the reader accepts it if no other letter *of those fonts* fits:
  a `K` from two pixels, a `j` from one. The lookup asks all fonts of that size and
  refused 27 such letters in 19 documents. Some are probably right (the first letter
  of a known address), but the pixels do not prove them. Anyone who bases a claim
  about a redaction on a narrow font list should know this.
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
node tools/bulk.mjs read --list <300 paths> --roster bulk --ladder tol0 --out <A>
node tools/bulk.mjs compare --list <300 paths> --against <A> --out <B> --recall 20
node tools/lookup-report.mjs --bulk <B>
```

`compare --parts` also switches the parts of the lookup off one at a time.
