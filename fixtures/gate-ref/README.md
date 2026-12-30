# gate-ref — the expected numbers

These files **are** the expected output. `npm run gate` re-reads every gate
document and byte-compares its whole transcript (`<name>.txt`) and its counts
(`<name>.summary`) against the file next to this one. There is no assertion to
tune and no threshold to argue about: any change in any number is the signal.

Recorded 2026-07-26 (step 4 of the port), 18 documents (`email` re-recorded
2026-09-21, `nimbusrom` 2026-09-23 — see below; `fbimemo`, added 2026-09-23,
is a regression guard for a family read, not a certified document — see the
end of this file). Since 2026-11-10 the `nimbus791` block is 3 documents, not
11, and three synthetic pages (`synth_*`) stand beside them — the one block a
fresh clone can read (also at the end):

| | lines | glyphs | □ |
|---|---:|---:|---:|
| v3 | 1,785 | 122,886 | 0 |
| big | 18,307 | 1,338,833 | 0 |
| email | 1,908 | 113,749 | 0 |
| report | 34 | 2,034 | 2 |
| courier_1 | 1,552 | 114,817 | 0 |
| courier_2 | 4,899 | 374,462 | 0 |
| nimbusrom | 223 | 13,034 | 155 (135 coloured) |
| nimbus791 block (3 docs) | 1,449 | 103,264 | 0 |
| fbimemo | 1,100 | 49,611 | 2,951 (421 coloured) |
| **total (the 10 certified)** | **30,157** | **2,183,079** | **157 (135 coloured)** |
| synth_email | 71 | 4,127 | 0 |
| synth_memo | 58 | 2,886 | 12 (inside its seal and its table's black header row) |
| synth_shapes | 12 | 252 | 1 (the point of its triangle) |

~55 s — the one number here that is *not* compared, because it is the machine's,
not the reader's. The `nimbus791` documents also carry truth transcripts, and every one
of them matches **every row, including spacing** — 1,448 of 1,449 rows
letter-exact and space-exact (all 11 did, 5,028 of 5,028, when the block was 11).
The one that differs has a letter more than its truth, a `P` cut by a bar
(below). The `synth_*` pages are held to a truth too, one that
was computed as they were drawn: every row of all three, letter- and
space-exact.

## The same documents as the site reads them

Since 29 December 2026 the gate reads every document a second time, the way the
site does (`tools/site-read.mjs`: the font lookup, then a tolerance for what
stays open), and holds that against the read above. `<name>.site` has the counts
of both and then only what the site reads otherwise, line by line; lines both
certify alike are counted, their text is in `<name>.txt`. The marks: `=` certified
by the site and not above, `~1` and `~2` whole at that tolerance and **not**
certified, `□` open. `LOST`, `CHANGED` and `SPACES` name a certified line the site
does not have, has with another letter, or with other spaces. These are red even while
the files are recorded again, unless `site-known.json` says for that line what
was seen on the page:

```json
{ "fbimemo": { "p26 y690": "what the page shows there, and which side is right" } }
```

It is empty: no such line had to be accepted. Recorded on 29 December, each difference
held to the page image:

| | certified above | certified by the site | at a tolerance | open, above → site |
|---|---:|---:|---:|---:|
| v3 | 1,785 | 1,785 | 0 | 0 → 0 |
| big | 18,307 | 18,307 | 0 | 0 → 0 |
| email | 1,907 | 1,907 | 0 | 1 → 1 |
| report | 33 | 34 | 0 | 2 → 1 |
| courier_1, courier_2 | 6,451 | 6,451 | 0 | 0 → 0 |
| nimbusrom | 194 | 198 | 0 | 166 → 163 |
| nimbus791 block | 1,449 | 1,449 | 0 | 0 → 0 |
| fbimemo | 524 | 992 | 1 | 1,423 → 794 |
| synth_ | 139 | 139 | 0 | 7 → 7 |
| calibri_EFTA00038617 | not read | 0 | 39 | 6 |

- `big`: three short lines of base64, `AAAArwAA` and two like it, show no font to the lookup, since no `A` stands free of its neighbour.
  They are read with the fonts of the page's certified lines (`readTouching`).
- `report`: the date `2017.08.02`, a size its pool lacks. `nimbusrom`: two lines of the letterhead, one of small print, and a heading of which its pool read `1'` for a quote and a bracket.
- `fbimemo`, 468 lines more: the banner and the numbers beside the seal on every page, the page numbers, the dot leaders with their
  page numbers, the warnings in 8 pt red, some table cells. They repeat a great deal. The first 240 and every text that had not come before were looked at, and all are right.
  The last 22, second lines of table cells such as `PROTECTION`, came on 30 December: they had lost their certificate to a mark that is the cell's beside them. One line is read at ±2 (p45 y92).
- `calibri_EFTA00038617` has no read above. It stands for the pages that need a tolerance: Calibri from another build than the library's, 39 lines
  whole at ±1 or ±2 and none certified. All 39 say what the page says. The text of this document stands nowhere else in this repo,
  so its `.site` keeps each line by its length and a hash.

## The □, one by one

Since 2026-09-03 coloured ink is read as coverage ([LAWS §9](../../docs/LAWS.md#9-coloured-ink-is-coverage))
instead of being whitened, and the summary counts the clusters that lie in
coloured ink apart: **135 of the 157 □ are coloured** — the blue Helvetica-bold
section headings of `nimbusrom` (a face its pool does not carry). (The underlined
blue links of `email` were the others until 2026-12-27, below.) They were always on the page; before, the reader
said nothing about them. The 29 neutral □ are the 40 of the census below minus
the letterhead clusters that the census itself called coloured (they are now
counted as such; 28 with the two phantom bands below removed). The census
stands as written for the neutral ink.

**2026-09-21: `email` 14 □ → 7.** Half of `email`'s □ were not the palette's
doing at all: they were the **dots** of its underlined links. A browser draws a
link's underline one row under the glyphs' feet, a rule is masked with a ±2-row
don't-care pad, and a `.` has 7 of its 9 pixels in that pad — too little
evidence, and it was refused. A byte that sits in a lone rule's pad exactly as
on white paper now counts as evidence for a glyph that touches nothing else
(`detectObjects` mask 4, `scanLine` tryCand). Four lines changed, each gaining
its dots and nothing else — `visacentral.com`, `www.americanexpress.com`,
`www.adobe.com/…/readstep.html`, `jeevacation@gmail.com` — and the other 17
documents are byte-identical. On 300 randomly drawn corpus documents: 272
lines better, none that read clean lost, 307 dots gained, no glyph lost.

**The same day: 7 □ → 4, the transcript untouched.** Three of the seven were
not unread ink either. A browser breaks a link's underline around every
descender, and between two breaks — the `@` and the `g` of `…@gmail.com` — a
sliver of it survives: one pixel at 3 % on the rule's row, touching the `g`.
(It looked like a glyph question; a 64-phase pen sweep with the rasterizer
clone put `@` and `g` exactly on mupdf's ¼ lattice, 127/129 and 66/67 pixels
inside the palette band, and left two pixels over — both on the underline's
row, at the two ends of the gap.) At fail time the sliver's component is the
still-unread `g`, so it is recorded; `scanLine` now judges the record again
when the line is done: survivors that lie on a rule's OWN rows, within a
skip-ink gap's reach of it, are the rule's. 300 random corpus documents:
**documents right at tolerance 0 55 → 99 (18.3 % → 33.0 %)**, pages clean
97 → 169, 161 lines better, none worse, no text changed. The 4 that remain in
`email` are `/` and letters inside the links.

**2026-12-27: `email` 4 □ → 0.** The four were `/`, `/`, `d` and `6`, and none of them
was hard to read: a speed filter dropped them before a pixel was compared, because it
held a coloured pixel to its recovered byte and not to the range it stands for
([LAWS §9](../../docs/LAWS.md#9-coloured-ink-is-coverage)). Two transcript rows changed,
each gaining exactly those characters: `visacentral.com/amex`, `866-529-6553` and
`www.adobe.com/products/acrobat/readstep.html`. The text layer another program left in
the PDF has the same.

**2026-12-29, after a second review: spaces by the font's own width, cells from top to bottom.** Three entries changed, no letter in any. `email` (12 lines) and
`report` (9 lines, justified) in their spaces only, `fbimemo` in the order of table cells, 8 lines' spaces, and 12 open rows fewer: crumbs of the seal beside a □ that says it (2,963 □ → 2,951).

**2026-12-29, last: rows of signs are read, and every page ends with an account of its ink** ([LAWS §14](../../docs/LAWS.md#14-a-rule-on-the-cap-line-is-the-capitals),
[§18](../../docs/LAWS.md#18-a-certificate-stands-on-an-account-of-all-ink)). Two entries changed. `fbimemo` 48,754 glyphs → 49,611: 857 dots of the leaders in its table of
contents, 58 rows, no other letter. 2,918 □ → 2,963: open rows for the seal at the head of nearly every page and for headings on gray panels, which had been
masked with not a word. `synth_memo` 12 □ → 13: the white lettering on the black band at the foot of page 1, which nobody reads. The spec says so now (`residue`).

**2026-12-29, later: one space for each font** (`spacing` in tools/read-core.mjs). The transcripts of six entries changed, in their spaces
only: letter for letter they are the same, and no word of a sentence is joined or cut. `courier_1` 39 lines, `report` 6 (`attorneys  for  the` → `attorneys for the`),
`courier_2` 3 (`To:BorisNikolic` → `To: Boris Nikolic`), `nimbusrom` 4, `email` 1 (`> IDI3…`, one row more is space-exact against its truth: 663), `fbimemo` 311,
nearly all of them its leaders and table columns.

**2026-12-29: a □ has the pixels of all it stands for** ([LAWS §13](../../docs/LAWS.md#13-a-band-is-rows-a-baseline-is-a-cells)). One entry
changed: `fbimemo` 48,569 glyphs → 48,754, 3,027 □ → 2,918. Table cells on seven pages (9, 20 to 23, 25, 26), every one held to the page: `E  STEIN` →
`Jeffrey Edward` / `EPSTEIN`, `New    ork, N` → `New York, NY`, `ank` / `Trus` → `Deutsche Bank` / `Trust Company` / `Americas/`, account numbers
whole (`20        91` → `20111191187434`). Nothing that was read before is gone.

**2026-12-28: wiped colour is an open row** ([LAWS §9](../../docs/LAWS.md#9-coloured-ink-is-coverage)). One entry
changed: `fbimemo` 3,021 □ → 3,027. The six are its headings `Financial Information`, black on a gray panel with a
tint, which the colour step takes off whole. No letter and no other line changed.

**2026-12-27, later: a sign in plain sight at a bar is read or marked** ([LAWS §8](../../docs/LAWS.md#8-redaction-boxes-a-black-body-and-edges-that-keep-the-glyph)).
Three entries changed, each row looked at:

- `n791_EFTA00754474`: `…LFxjpI` → `…LFxjpIP`. A bar cuts the `P`; its 16 open pixels are exact
  and every other letter of the font has two or more wrong. The truth was taken from the
  text layer, which ends before the bar.
- `fbimemo`: 48,424 glyphs → 48,569, 3,069 □ → 3,021, fragments 97 → 88. Letters beside bars, most
  of them in the banner `SENSITIVE BUT UNCLASSIFIED` and in `Date of Report`; page 22 gains the
  `K` that stands before a bar.
- `synth_memo`: the transcript is the same, 4 fragments are □ now: the outline of the black seal
  with white letters is no remnant of a hidden letter.

**The same day: `fbimemo` 48,206 glyphs → 48,424, 2,994 □ → 3,069, box fragments 156 → 97.**
Three rules for bars and table borders ([LAWS §8, §14](../../docs/LAWS.md)) reach this memo, and its
transcript was compared row by row. Text that stood between two bars, or that a border
had struck out, is there now: `and are signors for LLC.`, `HSBC Private`, `(Target 6)`,
`Paris, 75008 France`, `Geneva 3 CH1211`, seven `Qtr. B3`, more of `UNCLASSIFIED` in six page
heads (checked against the pixels of p22, p25 and p26). The □ grew because ink that had gone uncounted is counted. One table
cell reads worse, with its □: `20111191187434` (p26), which was whole. Cells on three
baselines share that row, and the text now visible beside the bars splits it at another height.
`synth_memo` counts one blot in its
seal or header row as a □ that was a fragment, its transcript unchanged. All other documents are
byte-identical.

A □ is ink the reader refused to guess at, so the count is only meaningful if
someone has looked at what is under it. Censused from page pixels 2026-07-26.
**24 of the 40 are ordinary black text** — this is unfinished reading, not
inherently unreadable ink, and the older record said otherwise (below).

`report` — **2**

- **1 glyph: a `b`** at baseline y313, column 229 (`…1843kb4f‸e4d30c69…`). It
  reads at `--tol 1` and at no cost elsewhere, so it misses by a single byte.
  It sits where the preceding `f`'s top hook overhangs the `b`'s stem — the
  reader accepted that `f` with 3 pixels still pending — so this is the known
  AA-overlap ±1 at a composite junction, not an unknown glyph.
- **1 band** at y≈996: an 18-glyph footer of digits in a face the `linear` pool
  does not contain. Raising tolerance does **not** find it — at `--tol 16` it
  decays into `"......   . ..'  ..'....."`, which is what a *wrong face* looks
  like, as opposed to a close one. It needs an identification, not slack.

`nimbusrom` — **38**

| where | □ | what the pixels say |
|---|---:|---|
| P1 y131, y152 | 10 | letterhead clusters beside the DOJ seal — genuinely **coloured**: 111–180 of each cluster's ~200 ink px have channel spread up to 117 |
| P1 bands y158/179/188/948 | 4 | bands containing the seal graphic and the P1 footer. Charged per band, and the band really does contain a graphic — but each also carries ~1,100 px of *neutral* ink surviving colour-whitening (x86–350), i.e. real text rides along |
| P2–P12 band y982 | 11 | **the correction.** The red legend is there (1,345 coloured px) and is whitened away exactly as designed. What blocks the read is a *separate* **1,276 px of neutral black text**, x96–719, in an unidentified face |
| P5 y745 | 8 | a bold heading, `3. CLOSE OBSERVATION` — pure neutral ink, channel spread **0** |
| P10 y830 · P12 y301, y343, y407 | 5 | in-text clusters on ordinary body lines — neutral, spread 0 |

**What this supersedes.** `char_training`'s `ocr/FINDINGS-nimbusrom.md` says
"every remaining □ being the red footer legend or the P1 seal graphic". That
holds for the 10 coloured letterhead clusters and is defensible for the 4 P1
bands, but it is wrong for the other 24: 11 footer bands whose blocking ink is
neutral rather than red, and 13 in-text clusters the census never mentioned at
all. Those 24 are unread *text*, and they are the honest next target.

The distinction matters because it changes what to do. Colour and graphics are
correctly refused and always will be. Neutral unread text means a face is
missing from the pool — which is a hunt, and a winnable one.

## Re-recording

Only after an **intended** output change, and say what changed:

```bash
node tools/gate.mjs --out fixtures/gate-ref --ref none
```

## What this reference has already caught

**Dropping the headless-Chrome rasterizer was not free** (2026-07-26). Swapping
in `rasterize-mupdf.mjs` — certified on `courier_1`'s 25 pages, and measured on
all 18 documents before Chrome was deleted — moved exactly two:

- **`nimbusrom` broke outright**, 223 lines / 13,034 glyphs / 38 □ becoming
  203 / 4,957 / **472 □**, because mupdf wrote a mode-2 raster where Chrome
  wrote mode 3 ([../../docs/LAWS.md §5](../../docs/LAWS.md#5-colour-and-why-the-raster-mode-is-not-a-detail)).
  Fixed in the writer; the document then reproduced exactly.
- **`email` gained one glyph** — 113,599 → 113,600, still 0 □: a comma on P36
  (`…by e-mail to <redacted>,`) that the legacy colour flood had erased. This is
  the one place the reference was deliberately re-recorded — a strictly better
  raster reading one more real character, at tolerance 0.

The other five of those seven were byte-identical through the change — `report`
trivially so, since it has no PDF at all, only a surviving page raster. (The 11
`nimbus791` documents were rastered by mupdf from the start.) Net: Chrome is
gone, no transcript was lost, and the repo has one rasterizer.

**Glyphs fused to redaction bars** (2026-09-03). `detectObjects` took a box
row's extent from its ≤1px-bridged dark run, so a glyph flush against a bar
was part of the bar for those rows, split the box into rule-typed slivers and
vanished under their ±2-row padding. Bounding the bar body by its column
profile (dark on ≥ min(8, body rows) rows) moved exactly three lines, all of
them glyphs glued to a bar, and each row now matches its truth transcript
letter for letter:

- **`v3` P5 y176** — `href=3D >https://w=` → `href=3D" ">https://w=` (two
  quotes; 122,883 → 122,886 glyphs, truth rows differing 6 → 4)
- **`v3` P6 y303** — `<br><br> br><br>Thank =` → `<br><br> <br><br>Thank =`
  (the `<` of the second `<br>`)
- **`big` line 18247** — `"> /a>&gt;` → `"> </a>&gt;` (one `<`; 1,338,832 →
  1,338,833, one box fragment fewer, truth rows differing 34 → 33)

The other 15 documents were byte-identical, summaries included.

**Glyphs clipped by redaction boxes** (2026-09-03, [LAWS §8](../../docs/LAWS.md#8-redaction-boxes-a-black-body-and-edges-that-keep-the-glyph)).
A glyph mostly under a black box now reads from the column or two it leaks
outside plus its composite in the box's edge line, when it is the only
character in the pool that fits. Three glyphs, on two documents:

- **`report` y695** — `EPSTEIN, including and GHISLAINE MAXWELL.` →
  `EPSTEIN, including S … and GHISLAINE MAXWELL.`: the S's first column is
  outside the bar and its second under the bar's 196 edge, 18 pixels exact, 44
  destroyed; 2,033 → 2,034 glyphs, the box fragment gone.
- **`n791_EFTA00754474` P1 y558 and y595** — `…decombobulator_bl` gained its
  `a` (12 open pixels exact, 18 destroyed) and `…yscI <` gained a `J` (the 4
  pixels of its hook, 23 destroyed; among 4,407 (glyph, pen) pairs covering
  that column only the J fits). 30,607 → 30,609 glyphs, 17 → 15 box fragments.
  The truth transcript had been written without the two leaked letters and was
  corrected to carry them, so the document stays 432 of 432 rows exact.

The J is the least evidence the rule has accepted so far, and it is recorded
here for that reason: if a 4-pixel unique fit is ever shown wrong, this is the
entry to revisit.

**A bar always splits the line** (2026-09-05). The separator rule asked
whether the padded bar fitted inside the gap between one glyph's advance end
and the next glyph's pen, so a quote flush against the bar (its advance
overlaps the bar by half a pixel) or a clipped glyph (its advance runs on
under the bar) failed it, and those lines came out as one run of measured
spaces — `From: "                                    "` — where the bar is;
Recto then drew one text box across the bar instead of two. The rule is now
`boxBetween`, shared by the transcripts and Recto's adapter: the bar's own
edge starts between the two pens and the bar reaches past the previous
glyph's advance; and a line's bars are only the boxes that cover its
x-height, not a neighbour's bar touching its descender rows. Every changed
transcript line is a run of spaces across a bar becoming one space — 14
documents, no glyph moved; the 11 Courier truth transcripts were re-spaced on
exactly those rows (33 rows) and stay 5,028 of 5,028 rows exact. In Recto
every bar now yields two boxes, left and right, with no spaces.

**Coloured ink is coverage** (2026-09-03, [LAWS §9](../../docs/LAWS.md#9-coloured-ink-is-coverage)).
Rasters carry RGB now and coloured text is converted to the black-ink
coverage it was drawn as, instead of whitened. Two documents moved, in the
direction of honesty and one glyph:

- **`email`** — 1,908 → 1,907 lines, 113,600 → 113,601 glyphs, 0 → 38 □ all
  in coloured ink: the underlined blue links (`www.americanexpress.com/…`, a
  phone number) are ink now; a palette-quantized colour ramp reads exactly only
  where the palette happens to hold it, so most of them stay □ at tolerance 0.
  The one glyph gained is a hyphen of the phone number; the line lost is a
  `>` that merged with a link band. No neutral text changed.
- **`nimbusrom`** — 38 → 162 □, of which 135 coloured: the blue Helvetica-bold
  section headings of every page (a face the pool does not carry) and the
  letterhead clusters the census already called coloured. All 223 text lines
  are byte-identical; only empty (unread, coloured) lines were added.

The other 16 documents were byte-identical, summaries included — after a
first draft of the law had moved twelve of them: a rule-extension step meant
for underlines also widened the thin slices of redaction boxes and grew a
false "rule" along a line of base64 serifs. Underline pieces are now absorbed
in the scanner with the rules known, and the detector is untouched.

**The below-band baseline sweep, guarded** (2026-09-03). Every unread band used
to pay for a sweep of baselines *below* the band (bot+1 … bot+maxAsc, every set
and phase) that exists for separator rows whose ink lies entirely above their
baseline. On a page of coloured lines no set reads it was half of all probe
time (EFTA00009865 p1: 3.4 of 6.4 s per pass). It now runs only for bands too
short to hold a text line, bands with a rule starting just under them, and the
upper segment of a split band — the last one measured: without it nimbusrom's
`U.S. Department of Justice` (y131, a segment ending at 129 beside the seal) was
lost. Net effect on the reference: one empty line fewer on `email` and one on
`nimbusrom` — an unread coloured band each that the sweep had been pinning to a
phantom baseline and reporting twice; 37 and 161 □, every text line identical.

**Coloured text compared in colour space** (2026-09-04, [LAWS §9](../../docs/LAWS.md#9-coloured-ink-is-coverage)).
A palette page quantizes the pen's ramp, so several coverages share the colour
that survives and the single byte the reader recovered was a guess. It now
compares against the RANGE of coverages that colour admits, and a dot beside
converted ink is adopted as that ink. `email` moved, alone:

- 1,907 → 1,908 lines, 113,601 → 113,738 glyphs, 37 → 14 □ (all coloured).
  The links read: `http://visacentral com amex`, `866-529-  553`,
  `http://www americanexpress com/privacy.`,
  `return e-mail or by e-mail to jeevacation@gmail com`.
- Rows letter-exact against truth are unchanged at 1,897; rows differing go
  10 → 11, because a row that used to be blank now carries partial text. No
  character changed from right to wrong: every glyph gained matches the page,
  and what is missing is a □.
- The 14 that remain are periods and commas lying entirely inside an
  underline's ±2-row padding, which rules keep blanket on purpose.

The other 17 documents are byte-identical, summaries included.

## `fbimemo` — a family read, held still (2026-09-23)

`EFTA00173953.pdf` (69 pages; not distributed — gitignored under
`fixtures/corpus/`) is a Word memo through the eDiscovery native-render chain:
mupdf, its built-in URW Nimbus Roman standing in for an unembedded Times New
Roman, the linear law, a palette per page — `lab/families.mjs`
`nimbusromlin942`, found from pixels alone in one day (the method is in
`lab/palettesweep.mjs` and docs/METHOD.md). Read with the registry's
`nimbusrom942` pool. **1,071 lines, 48,115 glyphs, 3,047 □** (recorded
2026-09-23 at 978 / 46,721 / 3,807; re-recorded 2026-09-24 with LAWS §13 —
side lines for table cells on their own baselines and the table's borders
kept as rules where they cross a redacted column, 3,014; then 3,030 with the
±2-row guard the corpus A/B asked for: black-text □ 1,105 → ~450; then
2026-10-19 48,115 / 3,047 — see "capitals on the cap line" below; then
2026-11-09 48,206 / 2,994 — see "vertical rules that swallowed a column")
— it is far from clean, and the entry exists so that number cannot drift
unnoticed: 415 of the
□ are the 8 pt red warning blocks (Nimbus at em64 685; they read at ±2 and not
at 0, because the colour inversion in `colourInk` does not yet apply this
family's +1 — open), ~900 are the agency seal's converted colour (the whitened
part is masked — see `nimbusrom` above), the rest dingbat checkboxes, table
borders and text inside black redaction blocks.

**`nimbusrom` 161 □ → 155 (2026-09-23):** the neutral pieces of the DOJ seal
that survive whitening — a big component whose padded bbox is ≥ 15 % whitened
colour — are a graphic's residue and are masked (`detectObjects`); one seal
band fewer in the transcript, no text line changed.


**Capitals on the cap line are not a rule (2026-10-19).** The flat tops of
capitals standing side by side — `SIFIED` in every "SENSITIVE BUT
UNCLASSIFIED" banner of `fbimemo`, `+7Tf7TFR` in a line of base64 — join into
a 40-px dark run on the CAP LINE, which `detectObjects` types as a rule. The
line's scan then had those rows as don't-care, and the strike-through test
voided the span: the letters under it vanished with no □ to say so. A rule
that lies exactly on the rows where the line's set draws the tops of
T E F Z 5 7 is now read again as ink — the line re-scanned with that rule
unmasked, kept only if it explains at least as much (and it is then certified
on the bar's rows too) — and a band no probe could pin because it OPENS with
such a run ("7TTTT…") gets one more probe with the rules in its top rows
unmasked. `fbimemo`: every banner reads to the end, 47,537 → 48,115 glyphs;
□ 3,030 → 3,047 — the 17 are the red banners' unread pieces, ink the voided
span used to hide, now honestly unread. The other 18 documents are
byte-identical, summaries included; a 291-document corpus A/B (seed 2026) is
line-for-line identical (CPU ×1.03). On EFTA01150379's 2,427 pages of base64
it is the difference between 232 corrupted lines and none.

**Vertical rules that swallowed a column (2026-11-09).** `detectObjects`
joined a column's dark run to the rule beside it when they shared 80 % of
the SHORTER run, so the columns of a black block or of a table's shaded
header joined the 1-px border running past them, column after column — one
"vertical rule" as wide as the block and as tall as the border, masking
everything under it (EFTA00403318 p1: 754 × 987 px, 87 % of the page).
Now they must share 80 % of the LONGER run; the block's own columns merge
among themselves and are dropped as living inside it. And that drop counts
the rows its boxes cover once: two boxes over the same rows of a shaded
header were counted twice, and the table's column line, 155 rows, went as
"inside a box" (`fbimemo` p25: 96 rows, in truth 56) — its □ in every row
below. `fbimemo`: the margins and cell edges those rules hid read —
`etails:` → `Details:`, `FinCEN BS` → `FinCEN BSA ID`, `3100004059` →
`310000405940`, `eutsche Bank Tru` → `Deutsche Bank Trust`; 48,115 →
48,206 glyphs, □ 3,047 → 2,994. The same change closes a dark run at the
page's right or bottom edge (the sentinel was one blank, a run closed on two),
and makes stacks and overhangs into the boxes they are (`barShapes`, LAWS
§8). The other 18 documents are byte-identical, summaries included.

**Synthetic pages, and eight documents retired (2026-11-10).** `synth/`
draws pages with mupdf in the free faces — text at float pens, bars over
words, logos, plates of white lettering, rules, bands — and computes the
transcript the reader must write and what each dark mark must be called
(synth/README.md). They are committed, so `synth_email`, `synth_memo` and
`synth_shapes` are the gate's first entries a fresh clone can read; their
truths are their own, so the summaries certify rows (`vs truth: 71 rows
letter-exact (71 also space-exact)`). `synth_email` is the `nimbus791` set on
mupdf's own drawing: e-mail headers, base64, bars, and every glyph of the set
at each of its four pen phases. With that in the gate, the `nimbus791` block
keeps one document per batch of its producer's numbering — EFTA00751637
(7516xx), EFTA00754474 (7543xx, the most bars: 15 box fragments) and
EFTA00756980 (7569xx, the most lines) — and retires EFTA00751644, 751650,
751656, 754398, 754462, 756928, 756935 and 756958. All eight read 0 □ and
every truth row exactly on the day they left; their references are in git
history (2c79d9a), and `blind-read --pool nimbus791 --truth` still checks any
of them in two seconds. The same day's engine changes — the short-underline
rule no longer takes an `=` sign's lower bar for an underline under its upper
one, a thin slice of a stack takes the stack's `barShapes` verdict — leave
every other transcript and summary byte-identical.
