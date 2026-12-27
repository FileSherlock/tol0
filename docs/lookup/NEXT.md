# Next: the common e-mail page

*Session brief, 27 December 2026, branch `v2-lookup`. Delete it when its open
items are closed; what lasts belongs in [REPORT.md](REPORT.md) and
[LAWS.md](../LAWS.md).*

**Decided by the user:** work on the common type of text only, Times New Roman at
16 px (12 pt), as in most e-mails. Pages that were exported again in an unknown way
and messy scans are set aside. So are the plan's sections 3 to 5 (missing fonts, the
separate redraw check, growth and Rust): documented, not dropped.

## Where it stands

The lookup finds the fonts, pools them and asks a second tier of 364 sizes. On 1,499
fresh documents that tier took the rows without a reading from 30,501 to 28,831. It
lost one certified line, a `j` beside a bar resting on two pixels that could now also
be a `y`, and changed no letter of a certified line. All numbers: [REPORT.md](REPORT.md).

## Why "rows without a reading" is not the number to work on

Of the fresh sample 1,300 documents have rendered pages. Their 28,831 open rows are
very unevenly spread:

| documents | number | rows without a reading | |
|---|---:|---:|---:|
| nothing on them certified | 108 | 25,552 | 88.6 % |
| … the largest one alone (EFTA00237816, 258 pages) | 1 | 9,691 | 33.6 % |
| some lines certified, some rows open | 290 | 3,279 | 11.4 % |
| every row read, but not every line certified | 365 | 0 | |
| certified in full | 537 | 0 | |

One page each of six of the seven largest was looked at (59 % of the open rows). Four
look scanned or scaled after drawing: letters of one kind differ from each other, with
specks or gray around them. The inventory calls them rendered because their background is
white, and no font size will read them exactly. The other two (EFTA00197371,
EFTA00588286) look cleanly drawn, in a font or a scaling the library lacks.

## The common type

Documents whose main font is `times16`, in the fresh sample:

| | |
|---|---:|
| documents | 866 of 1,300 |
| certified in full | 378 |
| every row read, some line not certified | 310 |
| some row open | 172 |
| nothing certified | 6 |
| lines read / certified | 28,640 / 27,196 |
| rows without a reading | 1,285 |

488 of them fall short of certified, and most by very little: 188 by one line, 97 by two.

## What stops them

Those with one or two open lines were read again: 285 documents, of which 283 still
had an open line, 380 in all.

| what is open | lines | documents | held back by this alone |
|---|---:|---:|---:|
| **blue underlined link, one spot off** | 176 | 161 | **120** |
| line with a redaction bar | 93 | 81 | 45 |
| black text, no bar | 44 | 39 | 25 |
| row of text with no reading | 31 | 29 | 14 |
| scrap up to 6 px high | 24 | 20 | 15 |
| coloured text, no underline | 12 | 11 | 6 |

The groups were sorted by simple rules (colour in the row, a dark run of 30 px or more,
a bar on the line), so take single counts as approximate.

**Links.** 69 of the 176 lines have every letter and a leftover of 1; 99 have a single
□. Of 44 looked at closer, 34 are the same sentence, the footer "… return e-mail or by
e-mail to jeevacation@gmail.com, and". REPORT.md already names a likely cause: a letter
that crosses the underline is off by one gray value in one pixel. In others a letter
is missing (the `j`, or an `a` after the `v`). The cause itself has not been traced.

**Bars.** 57 of the 93 lines have all their letters and leftover ink, mostly 7 to 20.
REPORT.md found remnants of the bar in the few it looked at; whether that holds for
these is open.

## What to do, in this order

1. **Links.** Find out what the producer does where a letter meets the underline
   (LAWS.md, on underlines and on coloured ink) and reproduce it exactly. If that
   closes all of them, up to 120 more documents of this sample are certified:
   537 → about 657.
2. **Leftover ink beside bars.** Tell the remnants of a bar from the ink of a letter
   by a rule that can be stated and tested.
3. Then count again before choosing between black text, open rows and scraps.

**The rule is exactness.** Leftover of 1 must be explained by how the page was
drawn, not allowed. A tolerance that lets it through would make "certified" mean less.

## How to measure it

- **Score:** certified documents and certified lines among those with main font
  `times16`. Report all documents beside it, and those with nothing certified on a line
  of their own.
- **Must not happen:** a certified line lost, or a letter of one changed. Look at every case.
- **Fair sample:** this brief looked at the fresh sample (seed 5077), so it is no
  longer fresh for this work. Tune on it, then confirm on a new seed that leaves out
  all earlier runs (`--except`).
- **The engine is shared.** The link rule lives in `engine/ocr-engine.js`, which the
  bulk reader and the app use too. Run the gate, look at every transcript that changes
  before touching a reference, and leave Recto alone.

```
node tools/bulk.mjs compare --in <corpus> --sample 1500 --seed <new> --except <all earlier runs> --inventory <I> --sizes --out <D>
```

The runs behind this page are in `bulk-out/sizes-fresh/` on this machine. The scripts
that sorted them are in `~/code/tol0-rust/prototype/common/`, outside this repository.
