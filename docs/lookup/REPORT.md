# Looking the fonts up first: what it gains and what it misses

Measured on 27 December 2026, branch `v2-lookup`. The numbers are in
[comparison.json](comparison.json) and the earlier reads in [baseline.json](baseline.json).
It ran separately then; since 29 December [the app reads by it](#the-app-reads-by-lookup-29-december-2026). Nine parts came in between: the
[second tier](#more-sizes-the-second-tier) with more sizes, the
[bar check](#letters-at-a-redaction-bar), and the reader's own rules for
[links and bars](#links-and-bars-on-the-common-e-mail-page),
[short quote bars](#short-quote-bars), [signs at a bar](#signs-at-a-bar),
[the missing-picture icon](#the-missing-picture-icon),
[coloured ink beside a line](#coloured-ink-beside-a-line),
[gray, pale and small text](#gray-pale-and-small-text) and
[the account of all ink](#the-account-of-all-ink). Everything else describes the first tier.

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
- **More sizes read more lines, seldom whole documents.** With 20 sizes of five stock
  families the lookup certifies 1,335 lines more on 1,499 fresh documents (3.2 %) and 5
  more documents in full. It loses one line.
- **Two of three common e-mails are now certified in full:** 190 → 281 of 426 documents in a
  random sample no rule had seen, 45 → 66 %. The links were a palette effect, the bars
  faults in the reader. Some earlier certificates were wrong and are gone.
- **A sign in plain sight at a bar is read or marked.** Some certificates had passed over a `<`, a `>` or a `(`. 176 lines have
  the sign now, and 91 are no longer certified.
- **The browser's missing-picture icon is masked** where every pixel is explained. All three together, on a sample no rule had seen:
  575 → 607 of 852 common e-mails certified in full, 67 → 71 %.
- **Coloured ink wiped off beside a line now counts.** 73 of 155,124 certified lines lacked a coloured letter, sign or emoji that is
  plain to see. 12 have it now, 61 are no longer certified. [What was wrong](#coloured-ink-beside-a-line).
- **Gray, blue and small text is read now**, on a second look at the rows still open. On a sample no rule had seen: 593 → 632 of 868
  common e-mails certified in full, 68 → 73 %, and in all fonts 4,516 more lines (9 %, two thirds of them from two long documents). It costs half as much
  time again on average. [What it brought](#gray-pale-and-small-text).
- **A certificate stands on an account of all ink now.** 137 of 3,619 documents certified in full left out something in plain sight, most of them rows of dashes.
  The rows are read now, and what is left is said: on the five samples 27 documents are no longer certified, 21 others are new, and 212,320 lines are certified in place of 211,007.
  It costs 24 % more time. [What it found](#the-account-of-all-ink).
- **Gray text and the account together, on a last sample no rule had seen:** 626 → 665 of 915 common e-mails certified in full, 68 → 73 %, for 1.8 times the CPU time.
  [The last check](#the-last-check-a-sample-nobody-had-seen).
- **The app reads by lookup now**, with today's reader kept as the fallback: on 313 documents nobody had read 6,809 → 8,087 lines certified at tolerance 0, in a twentieth of the CPU time.
  No line it certifies exactly is known to be lost that does not lack a sign. [How it reads, and its gaps](#the-app-reads-by-lookup-29-december-2026).
- **Short quote bars are cleaned off the page** before it is read. In another sample no rule had seen, 550 →
  573 of 873 common e-mails are certified in full. No line is lost and no letter changed.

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

## More sizes: the second tier

The lookup has a second index: Arial, Times New Roman, Verdana, Calibri and
Georgia, four styles each, at 23 sizes, 424 sets more. It is asked only about rows
the first tier leaves open. The numbers here are from its first version, with 20 sizes and 364 sets;
[three came later](#gray-pale-and-small-text).

| | 299 documents, before | after | fresh sample, before | after |
|---|---:|---:|---:|---:|
| documents certified in full | 91 | 91 | 532 | 537 |
| pages certified in full | 171 | 179 | 871 | 893 |
| certified lines | 9,663 | 9,915 | 41,815 | 43,150 |
| rows without any reading | 2,426 | 2,113 | 30,501 | 28,831 |
| letters at a bar: refused | 18 | 18 | 50 | 51 |
| … marked, another would fit too | 19 | 19 | 60 | 65 |
| … kept but unproven | 30 | 30 | 140 | 138 |

- **The fresh sample is the fair number.** The sizes were chosen with the 299
  documents in view. The other 1,499 were drawn at random afterwards, played no part
  in the choice, and gain 1,335 lines, 3.2 % more.
- **It rarely completes a document.** 5 more of 1,499 are certified in full, of the
  299 none: for that every row of every page has to be read.
- **One certified line is lost** in both samples together (0 and 1), and none
  changed a letter. It had a `j` at a bar that stood on two pixels; with the larger
  library a `y` would fit as well, so the letter is refused.
- Eight fragments that were unfinished before are gone. Six stood beside a headline
  that is now read whole, two were a stray stroke or quote mark. The number of
  spaces in a wide gap can change, because it was estimated for the page as a whole. (One for each font since 29 December.)
- **The gained lines are the right text**, as far as a second source can say. The
  PDFs carry an OCR text layer of another maker. Of 1,516 gained lines long enough
  to compare, 1,495 are in it, word for word or nearly. The other 21, looked at one by
  one, are table rows and lines the layer has garbled or stores in another order.

### Does a neighbouring size win over the right one?

No. `node tools/lookup/prove-sizes.mjs` draws a page with every one of the 424 sets
and reads it with the whole library: all are read letter for letter, 417 under
their own name and 7 under that of a first-tier set that draws these letters alike.
With the right set taken out of the library, no neighbour certifies a wrong letter
on any page, nor did one among all 683 candidate sets at 36 sizes.

### Which sizes, and why whole rows

Whole points from 6 to 14, 16 and 18; whole pixels from 10 to 20. They were chosen
from 1,500 other random documents read with 36 candidate sizes. 99 documents had a
line in a new size, and these 20 are the sizes that at least two documents were set
in, counting the 299. The 16 left out came to at most one document each. Chosen on one
half of the 1,500, 20 sizes cover 95 % of the documents of the other half.

Which style of which family a size turns up in is chance: in the fresh sample 74 of
the then 364 sets read something, 35 of them in a single document. So every family has
the whole row.

### Short quote bars

A gray bar beside one or two quoted lines was too short to be known as a line and left a □ on
each. It is now removed in the page cleanup, with the longer ones, before any row is
searched. What makes a stroke a bar and never a letter: [LAWS §15](../LAWS.md#15-a-short-gray-stroke-is-a-quote-bar-when-it-is-all-a-bar-is).

"Before" is the code of the section above. Documents whose main font is Times New Roman at 16 px:

| sample | documents | certified in full, before | after | lines certified, before | after |
|---|---:|---:|---:|---:|---:|
| first (seed 5077) | 866 | 582 | 610 | 27,929 | 27,973 |
| second (6113) | 871 | 584 | 606 | 28,959 | 28,995 |
| third (7919) | 426 | 281 | 295 | 14,330 | 14,359 |
| fourth (8111) | 852 | 577 | 598 | 27,550 | 27,594 |
| **last (9241), read only with the finished code** | 873 | 550 | **573** | 30,408 | 30,454 |

*All fonts,* the five samples together: 3,278 → 3,390 of 5,771 documents certified in full. The number of
documents with nothing certified stays the same in each. (The main font is taken from the run
before; three borderline documents are why the first row starts six lines higher than the table above ends.)

- **Nothing lost.** In all five samples no certified line is gone and no letter of one changed. 215 lines
  are new. 55 others, mostly `On … wrote:` right above a bar, had a baseline half a pixel off and now
  agree with their page. One line has another name for the same font.
- **The fourth sample was meant as the confirmation** and gave 595. It also showed three bars the rule missed at
  redactions. They were added (598), so a new sample was drawn. In the first three the
  addition masks only lines of tables and drawings, and the reading stays the same.
- **Time:** the 74 pages with such a bar in the last two samples took 57 s in place of 68, the median page
  a quarter less. They are too few to show in the total: 3,888 → 3,860 s, both versions
  side by side under the same load.
- **One line reads less.** In EFTA00493731 the comma of `вт,` touches a Cyrillic letter the fonts lack. It was
  read and is now part of that letter's □. The line was not certified before either.
- **Left as they are:** blue or dark bars two pixels wide, in 3 of 1,913 documents.

The gate is byte-identical on all 14 entries.

## Signs at a bar

ChatGPT Astra copied 120 certified lines of the third sample from the picture alone. In one of them a `>` was missing
that stands in plain sight beside a bar. The reader had passed it over as the remnant of a hidden word. That was no single
case: of 737 certified lines with a blot at a bar in the first three samples, 208 had one that was no remnant.

A blot is now a remnant only if it can be the rest of a letter most of which is hidden. Everything else is read or
marked. Three reasons why such signs had not been read are gone too. The rule, the reasons and the evidence are in
[LAWS §8](../LAWS.md#8-redaction-boxes-a-black-body-and-edges-that-keep-the-glyph).

| | first sample | second | third |
|---|---:|---:|---:|
| certified lines with another letter now | 59 | 79 | 38 |
| … no longer certified, because something is open | 31 | 37 | 23 |
| certified lines that lost a letter | 0 | 0 | 0 |
| certified lines with a remnant at a bar | 263 → 184 | 315 → 213 | 159 → 104 |
| documents with main font Times 16 px, certified in full | 610 → 605 | 606 → 597 | 295 → 290 |
| all fonts | 782 → 776 | 756 → 746 | 370 → 363 |

The certificates that went were wrong: an unread `(`, `"`, `;`, half a telephone sign, an emoji, a signature. Each
line was looked at. In 18 of them the sign is read, a `>` or `<`, but one or two cells on the bar's soft edge are a byte
off, and nothing on the page says why. Those lines stay uncertified. In a few the □ is no text but the step where
two bars of different width meet (EFTA00366602).

## The missing-picture icon

The user's decision: the browser's icon for a missing picture is taken off the page in the cleanup, that exact icon and
nothing else. It is one picture everywhere, and the page's palette step makes 61 to 216 of its 256 pixels
differ. It is masked where every pixel is what that step makes of the original, which was found on pages
without a palette step. The evidence: [LAWS §16](../LAWS.md#16-the-browsers-icon-for-a-missing-picture-is-one-picture).

| | first sample | second | third |
|---|---:|---:|---:|
| documents with a masked icon | 68 | 72 | 29 |
| icons masked | 226 | 287 | 155 |
| documents with main font Times 16 px, certified in full | 605 → 621 | 597 → 612 | 290 → 299 |
| all fonts | 776 → 792 | 746 → 762 | 363 → 372 |

- **Said, not hidden:** the page's objects list each icon as `picture`, `pageResult` and the command line count them. 44 of the
  documents certified in full in these samples have one.
- **Left open:** 256 of 1,142 icons are not explained to the last pixel and stay on the page as ink: 121 are one to four
  pixels off for no reason found, 92 stand on coloured ground, 43 are a second version of the picture.
- **Text in the frame is still read:** `Inline image 1` of EFTA00934138 is certified now.
- Of the 20 rows with an icon in the brief 18 are closed. Two (EFTA00824960, EFTA00851919) are one and two pixels off.
- The first version of this rule lost letters that touch the icon: [see below](#coloured-ink-beside-a-line). The table has the
  corrected counts.
- In three uncertified lines the reading changed for the worse: in EFTA00563825 the right column of
  two rows beside a stack of icons is not read any more, in EFTA00556930 an `o` is a □. In EFTA00701921
  the scrap `vebo` of `alivebo` became `ali`, beside the open rest of its line.

## All three on a sample no rule had seen

Seed 10303, read by the code before the quote bars and by the finished code. The correction in the next section came after
this sample had been looked at. It cost one document (608 before it).

| | before | after |
|---|---:|---:|
| documents whose main font is Times New Roman, 16 px | 852 | 852 |
| **certified in full** | 575 | **607** |
| lines certified | 26,844 | 26,890 |
| … of these, with a remnant at a bar | 185 | 120 |
| *all fonts:* documents | 1,283 | 1,283 |
| certified in full | 716 | 748 |
| lines certified | 43,483 | 43,533 |

No line that was certified before and still is has fewer letters, and 75 have more. 54 lines and 6 documents are no longer certified; every one of
the lines was looked at. Most have a `(`, `<`, `>`, `"`, an emoji, a coloured word or a cut letter that had been passed over. In a few the □
is no text but the edge of a bar.

**Corrected.** This paragraph said that no certified line lost a letter. That was true of the lines certified before. Some of the newly certified
lines lacked their first letter, because it touches the icon.

**Cost.** About 6 % more CPU time: 262 → 277 s on 84 pages, each read twice by both versions side by side. (The
run above took 2,050 → 2,184 s; a needless call in the cleanup was found after it and removed. The 385 documents with a
bar or an icon were read again without it, and not one line differs.) A page without a green hill costs 1 ms for the
icon. Lines that now say something is open are searched in more fonts, which takes 2 s on some pages.

## Coloured ink beside a line

ChatGPT Astra copied 120 certified lines of seed 10303 without seeing our reading. One of its eight differences was our error: `Build.com`
was certified as `uild.com` (EFTA00434221 p2). The blue `B` touches the icon, and the colour step took both off the page as one blob.
Before the icon was masked, its rest left a □ on the line. After that nothing did.

**The letters at the icon.** The icon now comes off before the colours are looked at. Of the six lines reported, five read in full: `James Ce,
your Personal Genius,`, `Bloomingdale's`, `DENIM DAYS`, `Build.com`, and the four cut words in EFTA00545019. The sixth, `Sepia`, is open: the page's palette
step moved a quarter of the `S`'s dark pixels by two levels, one more than the colour step allows. Two more came to light: `ENIM DAYSHOT
SAVINGS` (so written) and `Twinsies VOLUME II`. Of 94 certified lines right of a masked icon none has ink between the two any more.

**The general case, counted before the rule was changed.** Of the 155,124 certified lines in the four samples 245, in 40 documents, had dark coloured ink
in or within 30 px of them that the colour step had taken off the page:

- 190 stand beside something 30 px tall or more: a coloured quote bar, a frame. That is no text, and they stay certified.
- 55 stand beside something as tall as a line: an emoji, a coloured word, a link, a check mark.

18 more were not in that count: 7 lines that lack a letter at the icon, 5 that lack a small coloured sign (a hyphen, a colon, a full stop) and 6
beside a cut sign or a pale link.

**The rules now** ([LAWS §9](../LAWS.md#9-coloured-ink-is-coverage)): such ink beside a line counts as left over, as ink inside it always has, and the line is not certified. A
coloured dot or hyphen up to 12 px from text whose colour fits it exactly is read with that text.

| | first sample | second | third | seed 10303 |
|---|---:|---:|---:|---:|
| certified lines with more letters | 3 | 2 | 5 | 2 |
| lines no longer certified | 32 | 13 | 2 | 14 |
| lines newly certified | 3 | 2 | 0 | 2 |
| main font Times 16 px, certified in full | 622 → 621 | 613 → 612 | 299 | 608 → 607 |
| all fonts | 793 → 792 | 764 → 762 | 372 | 749 → 748 |

- **The 61 lines:** 12 end or begin with an emoji, 12 have a check mark (one document), 12 are the `|` between two pale blue links of one e-mail footer, and 25 stand beside a
  coloured word, a link or a cut sign at a bar.
- **How it was read again:** of the 4,492 documents 1,990 have ink this can reach. Those were read again. On all others the colour step gives the same
  page, byte for byte.
- **Open lines that read less:** ten or so. In `Shop Now` (EFTA00563767) the recovered `S` is a seventh open place, and the repair through the palette
  step stops at six.
- **A frame with text in it stays:** the thin frame round a small icon is masked with it, as before. Where text touches that frame, both had been masked without a word
  (`Ti…` in EFTA00490497). They stay on the page now.
- **Not caught:** ink too pale to have a dark pixel, and anything more than 30 px from the text.
- **Cost:** 1 % more CPU time.

## Gray, pale and small text

Most rows without a reading on nearly finished e-mails were plain to read, but gray, blue or small. The causes and a first measurement came from a
prototype in another session (`tol0-rust/prototype/gray/README.md` on this machine). The code here is new, and follows
[LAWS §9](../LAWS.md#9-coloured-ink-is-coverage) and [§4](../LAWS.md#the-palette-step-is-libimagequant).

**First a wrong certificate.** Where the colour step took a whole row off the page, nothing said so, and the document could be certified.
Such a row is an open row now. A thin rule, a picture and a masked object stay what they were.

**Then a second look, at open rows only:** gray and pale words through a pen of their own, coloured words through the corrected pen, and on palette pages a
loose read that may propose letters. The redrawn palette step has to give the page's pixels, and the strict scan alone certifies.

| | first sample | second | third | seed 10303 | all four |
|---|---:|---:|---:|---:|---:|
| e-mails in Times 16 px | 866 | 871 | 426 | 853 | 3,016 |
| certified in full, before | 621 | 612 | 299 | 607 | 2,139 |
| … now | 650 | 654 | 319 | 650 | **2,273** |
| all fonts, certified in full | 792 → 825 | 762 → 808 | 372 → 393 | 748 → 801 | 2,674 → 2,827 |
| more certified lines | 973 | 1,173 | 479 | 892 | 3,517 |

**On a sample no rule had seen** (seed 11411, read by the code before and by the finished code):

| | before | after |
|---|---:|---:|
| e-mails in Times 16 px | 868 | 868 |
| **certified in full** | 593 | **632** |
| lines certified | 34,554 | 35,336 |
| rows without a reading | 1,758 | 1,097 |
| *all fonts:* documents | 1,283 | 1,283 |
| certified in full | 741 | 792 |
| lines certified | 47,904 | 52,420 |

### By step

The four samples; in brackets the unseen one. Most documents needed more than one step, so the documents do not add up to the 157 (52) newly certified.

| step | rows read whole | newly certified documents it took part in | note |
|---|---:|---:|---|
| 0. a wiped row is an open row | | 7 (1) lose their certificate | the second look gives it back to 3 |
| 1. a pen for gray | 1,829 (3,387) | 79 (21) | alone enough for 37 (9) |
| pale colours as pens | 86 (76) | 2 (0) | asked for with step 0 |
| 2. the right pen, distance in gamma space | 1,117 (902) | 101 (40) | in 105 (41) of the rows the page's pen was wrong |
| 3. a loose read proposes | 221 (93) | 16 (3) | |
| 4. 9, 12.8 and 13.6 px | 124 (42) | 4 (1) | lines |
| 5a. an underlined blank is a line | | 7 (2) | |
| 5b. gray text on a light gray panel | | | not built, see below |

**Wrong certificates removed.** Seven of 2,674: EFTA00465885 and EFTA00554361 (`On Friday …` in violet), EFTA00402172 (a name), EFTA00654812 (a `9` at a bar),
EFTA00384480 (a `+`), EFTA00485373 (an emoji alone on its row), EFTA00472614 (a blue full stop behind a bar). The first three are certified again, now with the
row in question read. In the unseen sample one: EFTA00716947, four laughing faces.

**No letter lost.** In two certified lines of the four samples the letters changed, both for the better: they have a full stop that had been missing (`75 cf. (525 lbs)`, EFTA00336073 p2, and
after `Black Family Partners,` with its bar, EFTA00960664 p1). In the unseen sample no letter changed. The spaces did, in 42 certified lines of the four samples (12 documents) and two of
the unseen one: 30 of the 42 had two spaces for one. That is [repaired](#one-space-for-each-font).

**The nine per cent more lines** of the unseen sample come mostly from two long documents: 3,140 of 4,516 (EFTA00150597, EFTA00148318).

**What was checked.**

- *The wrong pen:* 705 of 705 gray rows with the right pens, 0 of 8,460 with pens 1 to 40 levels off.
- *The page's own colours:* 7,947 new lines redrawn, every pixel **of the letters** explained. That says nothing about a letter that is missing, and some were:
  [see the correction](#corrected-signs-that-had-been-taken-for-dust) and [the account](#the-account-of-all-ink).
- *Wiped colour nobody reports,* on all 3,619 documents certified then: 71 thin gray rules in 50 documents, nine photo pages of one document, one logo
  with lettering (EFTA01171825), and two full stops of `tomorrow..` in blue (EFTA00436294 p2), which this list had first called specks.

**Cost.** On 200 random documents of the unseen sample, those of up to 15 pages (284 pages), both versions side by side on a quiet machine:

| CPU time | before | after |
|---|---:|---:|
| all pages | 259 s | 385 s |
| 141 pages with nothing open | 64.5 s | 66.4 s |
| 143 pages with open rows | 194 s | 318 s |

- With ten processes at once the whole sample took 2,516 → 4,695 s, more than the table says.
- More than half of the second look's time (55 %) goes to pages where it brings no line, nine of ten. Letting a few rows go ahead of the rest was
  tried three ways. Two of them lost 31 and 54 lines, the third saved nothing.
- The three sizes cost 3 % more time and 9 ms at the start.
- One process needs 1.32 GB in place of 1.11 GB on that list. In the bulk runs seven heavy documents of 2,561 ended at the memory
  limit; read alone all seven come through, without a line lost.

**The three sizes** were chosen as the others were, from all candidates on the 1,440 documents still open: 12.8 px in 13 documents, 9 px in 5, 13.6 px in 3. They pay for
other faces than Times too: 79 lines of 166 in Arial, Verdana, Calibri and the bold italic Times. 9 px completes no document. Of the other candidates only 32 px came to more than five
documents, always in headings.

**What did not work, or was left:**

- *Text on a light gray panel* (Google Calendar, some 11 documents). The panel is half masked as an object and its paper is not white. That needs a paper colour in the
  masks and in every ramp, which is not simple.
- *Pages with small gray print* first came out with double spaces in the lines above it, 147 lines of the unseen sample. Since 29 December [each font has its own space](#one-space-for-each-font).
- *Six lines* that a version in between certified are open in the finished one: `Chair, Trusts & Estates Group` (EFTA01031718 p2), `EXPLORE THIS PROJECT` twice (EFTA01136829 p2),
  `WORRY FREE SHOPPING` and `Tax` (EFTA00563825 p1), a fax number (EFTA01182998 p68). They were right, and are missed.
- *A word of one or two letters* whose gray no other text on the page proves stays open, as the rule wants.
- *The app did not have it* until 29 December ([below](#the-app-reads-by-lookup-29-december-2026)). Its full ladder, the fallback now, has step 0, the underlined blank and [the account](#the-account-of-all-ink).

### Corrected: signs that had been taken for dust

This section said that every pixel was explained and nothing passed over. Another session checked that and found twelve newly certified lines without a sign
that is plain to see: `373-33  3` for `373-3313`, `Conn e` for `Connie`, `Per ETC  the`, `3000` for `$3000`, `Article2` for `Article 2.` Its scripts and a trial repair are in
`tol0-rust/prototype/gray/check/` on this machine.

**Why it had not shown.** My check used the reader's own masks, and there the signs were masked as dust. The new one asks the reader for nothing: bars, frames
and pictures are known by their shape alone, and every other piece of ink on a certified line's rows that no letter covers is listed. On the 999 pages with new
lines it found 24 wrong lines of the second look, the twelve among them, and 8 of the first look: also `-stop` for `Non-stop` (12 times), `Exte` for `Extended`,
`ali` for `alivebo`.

**The causes, all repaired** (laws in brackets):

1. The cleanup's debris came back for no one, and the leftover count could not see it: it skipped what was masked, looked only between the first and the
   last letter, and let an earlier reading of the row excuse a letter this one lacks ([§9](../LAWS.md#9-coloured-ink-is-coverage)).
2. Coloured cells under a bar's edge that look too dark kept a cut letter from being read: the `$` ([§8](../LAWS.md#8-redaction-boxes-a-black-body-and-edges-that-keep-the-glyph)).
3. One □ can stand for several pieces, and only the first was booked. The others counted as explained. This one is older, and reaches the first look and the app's reader too
   ([§13](../LAWS.md#13-a-band-is-rows-a-baseline-is-a-cells)).
4. Not a fault but a gain found on the way: where two palette entries are equally near, the page can have either ([§9](../LAWS.md#9-coloured-ink-is-coverage)).

| | before | after |
|---|---:|---:|
| the twelve lines | wrong | 8 read with their sign, 4 open |
| the 999 pages with new lines: certified lines | 25,155 | 25,356 |
| … of the second look that lack something | 24 | 0 |
| 600 random documents of seed 11411 (532 rendered): certified in full | 321 | 324 |
| … certified lines | 21,321 | 21,493 |
| FBI memo of the gate: □ | 3,027 | 2,918 |

- **Lost, each looked at:** on the 999 pages 35 certified lines are gone or changed. 32 were wrong and are right or open now, two stand half a row lower with the same text, and one,
  `Number of Stops   Non-stop` (EFTA00301097 p1), is open for one pixel of the line above it. On the 600 documents three: one was wrong, and one table block
  (EFTA00780620 p2) is read as single cells, of which `SA Western` stays open and the line beside it with it.
- **Checked again on this state:** 8,125 lines of the second look redrawn: 7,795 to the pixel, 122 with ties, 203 with pixels the palette step moved. Three have the bar's or underline's
  edge named in LAWS §9. Two (EFTA00090648 p4 and p6) have one pixel each that the reader's own redrawing gives and mine does not. With wrong pens 0 of 8,496 rows certify, with
  the right ones 708 of 708.
- **Still there after this step, on the first look:** the same check over all certified lines of these pages, 25,356, leaves 24 pieces. 18 of them are signs: the bullets of three lists, the comma after
  `Jeffrey` (EFTA00777891 p1), two dots of `tomorrow..` (EFTA00436294 p2). The cleanup masks them before the first look, which does not ask for its debris. The next section says them.
- **Cost:** 399 → 409 s of CPU time on 284 pages (2.5 %), and nothing on pages with nothing open.
- **The tables above** are from before this correction. [Below](#the-account-of-all-ink) they are made anew.

### One space for each font

The reader takes a gap's number of spaces from the width of one space, and had one width for the whole page. Small print beside large print then wrote two spaces for one, in one certified line of
twenty. Now each font of the page has its own, as wide as the font file says, and a line whose gaps are all alike has one space in each. On two samples (97,597 lines) lines with wrong
spaces go from 4,951 to 68, by a count that takes one space for a quarter em. No letter moves by it.

A second review found what that count had not seen, and it is mended: `Date:Tue` for `Date: Tue` after a bold label, justified lines with one odd gap, two typed spaces taken for one,
and Arial, Calibri, Verdana and Segoe, whose space is no quarter em. The app has its own, simpler rule for spaces and was not touched.

Six smaller faults were mended with it: a black letter could prove a gray pen, open lines that a new reading did not touch were dropped, an underlined blank excused a sign on its
own rows, a row of colour kept the app's reader climbing (7 rungs for 1), a page counted as blank if it was nearly white (1,443 of 6,624 were not), and a
finished worker could end a bulk run. On the 999 pages 25,356 → 25,452 lines are certified. One right one is lost, a letter of a neighbouring size (EFTA01137466 p1).

### The account of all ink

The same fault was older than gray text, and in the app too: what the cleanup masks was gone without a word. The other session's count of the 3,619 documents certified in full found 137 that leave out something
in plain sight, 119 of them rows of dashes, stars or equals signs (`-----Original Message-----`), 12 signs between or beside bars.

**Now the last step of a page is an account** ([LAWS §18](../LAWS.md#18-a-certificate-stands-on-an-account-of-all-ink)). It asks neither the cleanup's mask nor its bars, only the page's own colours and the
finished lines. Ink a letter does not cover has to lie in a block, on a line, at a bar's edge or in something named. What is left opens its line, or is an open row of its own. It changes no
letter, and serves both looks and the app's reader.

**A box says it for one line only.** Where two rows stand close, the reader gives a sign of the upper row to the lower one as a □. The upper one was certified without it, on 68 of 140 drawn pages,
in black text and long before this branch. The account asks on whose rows the ink stands. On 38,218 pages of table cells drawn at random no certified line lacked a sign then.

Those pages had no quotes and no blanks. With them, 838 of 34,804 new ones had a certified line that lacks something: `so` for `"so"` and `its` for `it's` beside a cell a few pixels higher, `Name:` for
`Name: ______` over the letters of the next row. Such a piece is asked of both rows now, and 110 of 34,064 are left, 96 of them blanks that run into the letters of the row below, so that no seam shows. On the
1,142 real documents the rule can reach it opens one line, `Women s` for `Women's` (EFTA00465162 p1). A mark straight over a Courier letter, with rows 14 px apart, stays wrong too, on drawn pages.

**Then the lines were won back,** the most frequent first ([§14](../LAWS.md#14-a-rule-on-the-cap-line-is-the-capitals), [§8](../LAWS.md#8-redaction-boxes-a-black-body-and-edges-that-keep-the-glyph)):

- *Rows of signs* are read. They had been taken for rules. A last review found that rows of **underscores** still were, on 28 documents certified in full: they join to one stroke, and my rule
  asked only the dark one of its two pixel rows. 22 of the 28 are read whole now, six are open. A stroke is known by its seams now, which stand at one even step ([LAWS §14](../LAWS.md#14-a-rule-on-the-cap-line-is-the-capitals)), and it is read
  with the line it stands on: `Name: ______`, `______/`.
- *A strike* takes only the letters it covers by half, and costs the line its certificate. `Subjec` is `Subject:` again (EFTA00675020).
- *Signs in a bar's margin* no longer count as hidden: a `From:` that had been certified as `From` is open. Most of them cannot be read, as nothing in that margin is evidence for a letter.
- *Bullets* are marks now and no dust, but not read: the mail draws its `•` one level off every `•` of the library.

| | certified in full before | whole now | open, and something is missing |
|---|---:|---:|---:|
| the 137 documents | 137 | 118 | 19 |
| the other 3,482 | 3,482 | 3,474 | 8 |

The eight others are three commas between two bars (EFTA00420668, EFTA00636918, EFTA00873702), half a `j` at a bar (EFTA00954488), a blue `______` (EFTA00877275) and three rows of underscores
that a bar covers in part (EFTA00362598, EFTA00418842, EFTA00441255). No document lost its certificate without something missing.

#### The five samples, before and after

"Before" is the code with gray text as first written (`0dbb51a`), "after" the finished code (`23e585b`). All documents were read with the state
before the last two repairs (`08cdd4a`), and the 1,718 the repairs can reach once more with them.

| | first sample | second | third | seed 10303 | seed 11411 | all |
|---|---:|---:|---:|---:|---:|---:|
| e-mails in Times 16 px | 866 | 871 | 426 | 852 | 867 | 3,882 |
| **certified in full** | 650 → 650 | 654 → 656 | 319 → 319 | 650 → 652 | 632 → 628 | **2,905 → 2,905** |
| *all fonts:* documents | 1,300 | 1,296 | 613 | 1,283 | 1,283 | 5,775 |
| certified in full | 825 → 825 | 808 → 810 | 393 → 390 | 801 → 803 | 792 → 785 | 3,619 → 3,613 |
| lines certified | 45,178 → 45,387 | 46,173 → 46,355 | 22,811 → 23,071 | 44,425 → 44,540 | 52,420 → 52,967 | 211,007 → 212,320 |
| rows without a reading | 27,861 → 28,496 | 35,526 → 36,205 | 10,022 → 10,217 | 21,763 → 22,419 | 23,141 → 23,646 | 118,313 → 120,983 |

- **Documents:** 27 are no longer certified, and in each something is missing that is plain to see. 21 others are newly certified, most by a row of signs or a line that a gray or blue pen now reads.
- **Rows without a reading** are more because rows that went without a word are said now.
- **Same letters, other spaces:** 14,771 lines. Nearly all had two spaces for one. In 354 of them, in 90 documents, words are divided otherwise: `Date:Tue` is `Date: Tue`,
  `D A T E` is `DATE`. I went through that list and found none that got worse.

**Every certified line that is gone or changed:** 244 of 211,007. (479 more are part of a longer certified line now.)

| | lines |
|---|---:|
| the bullet of a hotel's list, 23 documents | 115 |
| the underscore of `terms_maps.html` in a link, 3 documents | 28 |
| another sign, letter or word missing or wrong: a `/`, `<`, `,` or `[` at a bar, the full stop of `Article 2.`, a blank of underscores, struck words | 91 |
| **right, and open all the same** | **9** |
| certified without its full stop, which stands at a bar and is only named there (EFTA01145603 p1) | 1 |

The nine right ones, with what opens them:

- a word or sign of another cell or column that nobody reads: `Number of Stops   Non-stop` (EFTA00301097 p1), the row with `Access Cod` (EFTA00780620 p2), `AMERICAN AIRLINES` with the next row's
  commas (EFTA00561361 p1), `America` beside upright white letters (EFTA01076908 p4), `Mexico vs Wales` beside a pale `• May •` (EFTA00420348 p3), `SOUTHERN DISTRICT OF NEW YORK`
  beside a scanned stamp (EFTA00080552 p1);
- ink that is no letter and that no rule explains: a dotted underline (EFTA00846014 p2), a stub of an underline between a bar and a `)` (EFTA00397335 p2);
- a fault of the reader: a letter of a neighbouring size (EFTA01137466 p1).

**What was checked.** The account, the redrawing and the wrong pens are from `89d46a6`; the rule for overlapping rows came after them and changes no letter.

- *The other session's account,* which shares nothing with the reader's own: all 3,612 documents certified in full then, 4,542 pages. 122 documents have tips of letters or specks at a bar, 1.4 px of ink at most
  clear of it. In 15 a rest at a bar is named, in 9 an underlined blank. The 29 other pieces were looked at one by one: named too, read in a font or size that script does not try, or letters cut by
  a bar.
- **Still certified and not whole,** as far as is known: the `[` of `From: Gmax [` (EFTA00579422 p1), all within 2 px of its bar, where the rule cannot tell it from the bar's edge; and `s` for `is`
  (EFTA00076001 p1), of whose `i` a bar leaves one column of pixels. Rows of em dashes or underscores without a seam are a line to both accounts, so neither would list them.
- *Every line of the second look redrawn:* 8,379 lines on the page's original colours. 7,856 come out to the pixel, 291 with ties between two palette entries, 221 with pixels the palette step moved. Of the other 11,
  four touch the end of an underline and one the row above it, and six have one to four pale pixels a few levels off, which the reader's own redrawing accounts for and mine does not.
- *Wrong pens:* of 1,537 gray rows all certify with their right pens, and none in 18,444 tries with pens 1 to 40 levels off.
- *What the repair of the underscores changes:* it was found by comparing the account before and after on all 9,375 pages with a certified line. The 1,033 documents that gave were read again, and later 132 more with a thin open row
  right under a line. No certified letter was lost, and three lines are open for a blank they lack or that two rows of underscores share (EFTA00586446 p1, EFTA00589589 p15).

**Cost.** On 200 random documents of any length (764 pages), both versions side by side:

| CPU time | before | after |
|---|---:|---:|
| all pages | 377 s | 467 s |
| 165 pages with nothing open | 55.6 s | 67.8 s |
| 599 pages with open rows | 322 s | 399 s |

- That is 24 % more, on top of what gray text cost: together some 1.8 times the time before gray text. In a profile of 65 pages the account itself takes about 2 %; most of the rest is the reading
  of rows that are said to be open now and are therefore tried in all fonts.
- "After" is `08cdd4a` here. On 80 other documents the repair of the underscores adds 2 %, the rule for overlapping rows nothing.
- With six processes at once the five samples took 18,820 → 22,001 s.
- Ten heavy documents of 6,636 ended at the memory limit of 1.1 GB a process. Read again with more memory all ten come through, and they are in the tables.

#### The last check: a sample nobody had seen

Seed 12853, read by the other session with the code before gray text and with `23e585b`. No rule was tuned on it.

| | before gray text | `23e585b` |
|---|---:|---:|
| e-mails in Times 16 px | 915 | 915 |
| **certified in full** | 626 | **665** (72.7 %) |
| *all fonts:* documents | 1,288 | 1,288 |
| certified in full | 750 | 792 |
| lines certified, in 1,285 documents | 116,594 | 118,078 |
| rows without a reading, in the same | 11,724 | 11,151 |
| CPU time, the same | 2,587 s | 4,732 s (1.83 times) |

- *The three documents left out of the last rows* ended at the memory limit and were read again alone. None of them is certified in full with either version.
- *Certified lines that are open or gone:* 59. 20 are a hotel's list without its bullets, 4 are two columns now and both certified, 32 lack something in plain sight. Three were right: two beside a `¥` of
  the next cell (EFTA00978456 p1), one beside the stub of a blue quote bar (EFTA00388073 p2). Ten documents lost the certificate, nine of them rightly.
- *Newly certified lines:* 3,926. 3,146 are letter for letter what the PDF's own text layer has. How the other 780 differ was gone through by kind, and twelve were looked at. One fault came out: `Dear`
  was certified for `Dear ███,` without a word about the comma, two columns of which show behind the bar (EFTA00359627). **Repaired after it** (`8f71fa9`): of 16,637 pages of all six samples 17 can change. On
  them six lines do, none in a letter: five get a named rest, one is open, rightly (`To`, EFTA01177813 p1).
- *All ink on the 792 documents certified in full:* nothing in plain sight is missing. One readable sign stands within 2 px of its bar, the `:` of a `From:` (EFTA00502058 p1).

## The app reads by lookup (29 December 2026)

Until now Recto read a page with 127 fonts, pass after pass, and took the best pass for the whole page. Now it looks the fonts up, with the first tier only.
Not live when this was written.

**How a page is read** (`engine/readlookup.js`):

1. *The lookup*, at tolerance 0, with the page's palette if it has one. A page of few grays, or one whose grays lack 127 and 128, may be read a second time through the map of its own grays, and that
   read counts row by row, only where it has every line the first look certified. A row that lacks a sign or two is read once more with all fonts of its size, and
   that read counts only if the row is whole then. Rows whose letters all touch (`AAAArwAA`) show no font and are read with the fonts of the page's certified lines.
2. *A tolerance for what stays open.* Some faces the library has from another build only, a level or two off: Calibri, Cambria. If a page has many unread rows for its
   certified lines, up to four of them are tried at ±2 with all fonts, for at most ten seconds. Only if those read do the other open rows follow, at ±1 and ±2.
3. *Row by row together.* A certified exact line always stays: a tolerant reading that would cost one its certificate is not taken. **Every line says itself how it was read** (`tol`: 0, 1 or 2). The old reader had one word for the page, so an exact line on a ±2 page
   was called tolerant.

The other passes at tolerance 0 are gone: they hold the same fonts as the index, and in the study they certified nothing more on the rows left open. ±10 is gone too: it gave dots and strokes.

**What the app loads.** Glyphs and index are one file, `library.glz` (`engine/library.js`), 5.1 MB in place of 17.8, so the two cannot be of different builds. It is checked by its hash before it is used.
If it does not load or does not open, the app reads as before, with a warning in the console. In Recto each box has its line's own tolerance, a letter in gray or blue its own ink, and
the status line counts exact lines and tolerant ones apart.

**Measured.**

| what | result | how |
|---|---|---|
| 73 documents drawn anew (119 pages), today's exact passes with all 127 fonts → the site's reader | certified lines 2,162 → 2,218: 64 are new or longer, one is lost; documents with every line certified 26 → 27; 88 more lines whole at ±1 or ±2 | runs A and B below |
| the same, CPU time | 2,949 → 302 s; a page 15.5 → 1.9 s in the median, 24.8 → 2.5 s on average | A was stopped after 90 s of CPU on 6 pages; two documents more ran out of their time in A and are left out |
| 149 documents of the same draw (257 pages), exact passes with the 22 fonts of `--roster app` → the site's reader | certified lines 4,271 → 5,118; CPU time 3,400 → 551 s | runs C and B. The app has all 127 fonts, so this says less about it |
| 180 pages of 124 documents, today's whole ladder → the lookup and its tolerant part | certified letters 114,631 → 128,782; a page 18.7 → 1.2 s in the median | the study; its rules were chosen on these pages |
| the gate's documents | all 30,789 lines the certified pools read are certified alike, no letter and no space differs; 473 lines more | `node tools/gate.mjs` |
| Recto's pixel view on 48 pages | 1,181 of 1,182 boxes certified at tolerance 0 are the page to the pixel, among them all 133 in gray or colour | by the session that built it |

*Certified lines that are gone, each looked at.* Against all 127 fonts it was one, and today's reader was right: a full stop in Arial Italic at the end of an Arial line (EFTA00463249 p6), read since (below). Against the 22 fonts, on twice the documents, it is eight. In each of them that reader had named a letter of which a bar
leaves a sliver, 1 to 14 pixels. Three lines are certified without that letter now (EFTA00644023 p1, EFTA00504098 p1, EFTA00449696 p1). Five were nothing but such a letter (EFTA00367973 p1 and p3, EFTA00452674 p2) and are leftovers of the bar now,
one of them said as an open row. The new lines of these runs were not looked at one by one.

*The gate* reads every document the site's way too, and a certified line that is lost or changed is red
([its README](../../fixtures/gate-ref/README.md#the-same-documents-as-the-site-reads-them)). All 473 new lines were held to the page image, a text that repeats once, and are right.

**Known gaps.**

- **A row or two of another build** on a page that is otherwise certified gets no tolerant read. It stays open and says so.
- **The ten seconds are the clock's.** On a slow or busy machine a Calibri page can stay unread. No certified line hangs on it. The gate reads without the limit.
- **Slow pages are left:** 20 s for the slowest of the 257, 34 s for a Cambria page in the study.
- **A page reduced to a few grays** loses a letter more than half under a bar, if another letter fits what is left (EFTA00154213).
- **Seven lines whole at ±2 today and right are open now**, in 409 pages: a row with one □, or a little ink left over, on a page whose fonts were found (`U□smev`, EFTA00981057 p1), a row of asterisks (EFTA00348967 p1). And two
  rows of small print that today's app reads in part have no reading now (EFTA00700796 p1). They say that they are open. A tolerant read for such rows cost 3 % of the time and up to 10 s on single pages, and two of the lines today's app has at ±2 there are wrong.
- The spaces the app writes are by a rule of its own (`blindocr.js` `lineEntries`). Neither the gate nor the bulk runs see them.
- The second tier is not in the app.

```
node tools/gate.mjs --jobs 2                       # both reads; --only big, --no-site
node tools/site-read.mjs --pdf X.pdf               # one document as the site reads it
S="--in <corpus> --sample 150 --seed 20261230 --inventory <I>"      # nine of the 150 were in an earlier sample
node tools/bulk.mjs read $S --limit 75 --glyphs <all 127 of the registry's SETS> --ladder tol0 --page-budget 90 --out <A>
node tools/bulk.mjs read $S --reader site --out <B>
node tools/bulk.mjs read $S --roster app --ladder tol0 --out <C>
python3 tools/lookup/app-diff.py <A> <B>
```

### Checked before it goes live (30 December 2026)

Six sessions looked for faults in the finished build: drawn pages of known text, documents nobody had read, the app in a browser, bars painted over known text. What this change had brought or made worse is
repaired, each with a test that fails without the repair:

| found | repair |
|---|---|
| a full stop in Arial Italic, and a `<` that only the other version of Times has, were lost with their line's certificate (EFTA00463249 p6, EFTA00527055 p1) | a row that lacks a sign or two is read once more with the fonts of its size that have a sign for the ink there (`readWhole`, `fontsAt`) |
| one piece of ink was a □ on two rows of a table: `Description:` (EFTA00575869 p1), 22 lines of the memo | it is one, on the row it can belong to (`onceSaid`) |
| the look through the map of a page's grays was taken for the whole page and cost single lines (drawn pages) | taken row by row, and only with every line the first look certified |
| a tolerant reading could open a certified line in the column beside it (drawn pages) | such a reading is not taken (`mergeSafely`) |
| a row at ±1 with a pixel left over was not tried at ±2, which certifies it (a page made gray) | it is |
| a comma or full stop over the next row's bar was passed over: `New York  NY` (five lines in three documents; three of them are so in today's app too) | they are open now ([LAWS §8](../LAWS.md#8-redaction-boxes-a-black-body-and-edges-that-keep-the-glyph)) |
| a letter refused at a bar left no trace, and Recto measured the bar as if nothing showed there: four bars "Exact" or "Likely" with a wrong width | the line names the columns where it shows (`tips`), and the refiner takes them |
| ink at a bar that is no letter went without a word on certified lines | the status line counts such lines, and the pixel view names the places |

The repairs once more on 500 other documents (seed 70001, 772 pages, `bulk.mjs read --reader site` before and after, `tools/lookup/app-diff.py`): 11,719 → 11,715 certified lines. The four and one more
are the five that lacked a comma or full stop, open now; one line is new; no other line changed. It also showed that `fontsAt` asked a drawing of 843 pixels pixel by pixel (22 s for a page of 3 s,
EFTA00649311 p2): it asks three pixels, and nothing of more ink than a letter has.
| between words in two faces a bar was "Exact" in one of them, off by 4 to 6 px | "Likely", each name measured in both |
| a library that failed to load once left its document's poorer read in the browser for good, and the next documents without the lookup | not stored; tried again at the next document, and past the browser's cache |

**Unseen documents**, read as the app reads them, up to three pages each: today's whole ladder with all 127 fonts against the finished build. Neither sample had been read before it was drawn; the first one showed some of the faults above.

| | 240 documents, 318 pages (seed 60013) | 73 documents, 91 pages (seed 9301230) |
|---|---:|---:|
| lines certified at tolerance 0 | 5,145 → 6,161 | 1,664 → 1,926 |
| lines whole at ±1, ±2 or ±10 | 664 → 0 | 197 → 0 |
| open rows | 1,952 → 1,560 | 236 → 215 |
| pages with nothing open | 160 → 184 | 53 → 61 |
| CPU time | 12,984 → 607 s | 2,843 → 204 s |
| CPU time of a page, median and slowest | 24.1 → 1.0 s, 753 → 12 s | 17.7 → 1.4 s, 125 → 12 s |
| certified before, not now | 1: a `<` of which one pixel shows at a bar, named in `tips` (EFTA00631041 p1) | 0 |
| whole at a tolerance before, open now | 8: three lack a sign or had one too many, five are right (Known gaps) | 2 |

- Seed 60013 was drawn by a generator of its own, the other is Python's `random.sample` of 150 of the corpus's names, less the seven that had been read before; of the 143, the 73 that today's reader finished in the time there was.
  Today's reader was stopped after 120 s of CPU on 39 and 10 pages, so a few of its lines may be missing.
- Of the 262 lines newly certified in the second sample 234 have the text today's reader has at a tolerance or with a □ elsewhere, 17 more stand so in the PDF's text layer, and 11 are in neither: an address the layer has cut, small gray print, names
  between bars. One page of these was looked at.
- On 110 other documents (141 pages) the last repairs opened two lines, both of which lack a comma, and closed one.

*Not repaired, because older than this change:* the list in [NEXT.md](NEXT.md#the-app-reads-by-lookup-29-december-2026).

## What it costs

| | first tier | second tier, 20 sizes | with 23 sizes |
|---|---:|---:|---:|
| sets | 127 | 364 | 424 |
| glyph pictures on disk | 18 MB | 57 MB | 63 MB |
| index on disk | 3.6 MB | 11.1 MB | 13.0 MB |
| loading, once | 30 ms | 98 ms | 107 ms |

- **Time:** 27 ms for the search on a median page that asks (70 % of the pages of
  the fresh sample do), 65 ms for the slowest 5 %. With the reading, 7 % more CPU
  time over the whole sample.
- **Memory:** one process went from 555 to 612 MB when the second tier was loaded,
  and to 651 MB after the 29 test pages.
- The search first notes which patterns the open rows show and takes only those from
  the index. That made preparing a page seven times faster, measured with the 683
  candidate sets, and helps the first tier too.

### What stays as it was

`glyphs.bin` was one bundle that the browser app downloaded whole, so the new sets are
not in it. They have a file of their own, `assets/glyphs/lookup/sizes/`, that only the
lookup opens. The app, the bulk reader with its 48 fonts and the certified pools load
what they loaded before; a test holds that. The sets are drawn from your own font
files by `node tools/lookup-sizes.mjs` in 7 seconds and are ignored by git, like the
fonts. A machine without them has a lookup with one tier.

### Still unread

28,831 rows of the fresh sample have no reading. The 42 documents of the first
sample that match no stock font were left alone, as were the second drawing law and
older builds of the fonts at other sizes.

89 % of those rows are in 108 documents of which nothing is certified, a third in one
alone; many look scanned or exported again. The next step is therefore the common
e-mail page, not more fonts: [NEXT.md](NEXT.md).

## Links and bars on the common e-mail page

This is about documents whose main font is Times New Roman at 16 px, in three random
samples. The rules were found on the first (seed 5077). The second (seed 6113)
confirmed them, and looking at its lost lines corrected several, so it is no
longer independent. The third (seed 7919) was read once, with the finished code.
No sample contains a document of an earlier run. The last rule, on strikes, can only touch a line
with a struck span; in the first two samples just the 32 documents that have one were read again for it.

| | first, before | after | second, before | after | **third, before** | **after** |
|---|---:|---:|---:|---:|---:|---:|
| documents | 866 | 866 | 871 | 871 | 426 | 426 |
| **certified in full** | 378 | **582** | 378 | **584** | 190 | **281** |
| nothing on them certified | 6 | 5 | 2 | 2 | 1 | 1 |
| lines read | 28,640 | 28,671 | 29,773 | 29,795 | 14,765 | 14,768 |
| lines certified | 27,196 | 27,923 | 28,165 | 28,959 | 13,980 | 14,330 |
| … of these, with a blot at a bar | 416 | 174 | 426 | 194 | 208 | 103 |
| rows without a reading | 1,285 | 1,274 | 1,412 | 1,387 | 786 | 778 |
| *all fonts:* documents | 1,300 | 1,300 | 1,296 | 1,296 | 613 | 613 |
| certified in full | 537 | 753 | 520 | 732 | 261 | 356 |
| nothing on them certified | 110 | 107 | 106 | 107 | 44 | 44 |
| lines certified | 43,150 | 44,177 | 43,903 | 44,954 | 21,868 | 22,299 |

**Links.** The underline is not the cause. The producer's palette step hands small
rounding errors on to the next pixel, and only colour ramps are coarse enough for that to
show. Reproduced, it gives 598 of 601 prints of one footer to the last pixel, where the
nearest palette entry gives 433. The reader redraws a line it could not certify through that step,
and only a pixel that comes out exactly as on the page counts. In the first sample 469
certified lines rest on it, with 1,293 pixels. Of the 176 link lines in the brief 166 are certified.
The rule and the evidence: [LAWS §4](../LAWS.md#the-palette-step-is-libimagequant).

**Bars.** The ink left over was the bar's own soft edge, not a letter. It had not been
recognized because a blue link shows through it. Of the 93 lines 74 are certified. The rules are
in [LAWS §8](../LAWS.md#8-redaction-boxes-a-black-body-and-edges-that-keep-the-glyph).

**Some certificates were wrong.** The old rule for remnants at a bar also passed over
whole letters standing above the *next* line's bar: `p ease`, `Au 11, 2019`,
`gma l com` were certified. These letters are now read, or marked as unread. Four other
gaps of the kind are closed: the white between two bars was hidden with everything on it, a
sign glued to a bar could be hidden with it, a comma right above a bar lost its evidence, and
a table border or a row of letter tops could strike a word out (156 certified lines
had a struck span, now 6). In the first two samples 606
certified lines have more letters than before, mostly `<` and `>` beside bars.

**What was lost.** In the first two samples 79 certified lines and five documents, each
looked at. None of the lines lost had a letter that was read rightly and is now read wrongly. In most, something on the
row had gone unread without notice: a letter, a row of `=====`, a link in the next
column, an emoji. Four were no text but the side of a bar read as `|l`, or lines that had been counted
in pieces. In a few the □ is not text: a bar too narrow to be recognized as one, or
the soft top row of a bar in two shades. Another 93 lines have the same letters with another number of
spaces, another name for the font, or a baseline half a pixel away. In the third sample it was 13 lines and one
document: each had passed over a letter, a comma or an emoji.

**Correction (27 December, later).** This looked only at the lines that were lost. Among the lines *gained*, letters
that had been read were missing: `> wrote:` of EFTA00381241 p1 came back as `wrote:` and certified, with the
`>` in plain sight beside the bar. The rule for remnants at a bar was at fault. It is corrected, and what else it had
passed over is counted under [signs at a bar](#signs-at-a-bar).

**Second source.** In the first two samples 3,053 lines are newly certified or fuller. Their parts between
bars that are long enough to compare number 3,548. The PDFs' own text layer has 2,187 of them
word for word and 1,115 nearly. The other 246 are mostly brackets beside bars, rows of dashes, table rows
and lines the layer itself has garbled.

**Cost.** About a quarter more CPU time: 5,328 s in place of 4,214 over the three samples. In
a separate test on 60 documents, read twice each with both versions in turn, the median page
took 1.26 times as long. The sum was 1.38 times, because of one page of scraps nobody can read
(EFTA00577178 p1, 20 → 35 s). The second look at open lines is about a third of the extra time.

**What a certificate still does not say.**

- A letter more than half of which is under a bar is a remnant and does not count against the line. So is a blot
  of one or two open pixels, and a strip one pixel thick along the bar. (Until the
  [correction](#signs-at-a-bar) every narrow blot at a bar was one, signs in plain sight too.)
- White lettering on a dark panel is not read, and nothing says so (EFTA00448879 p1).
- Ten hyphens that touch are taken for a drawn line and left out (EFTA00848450 p1).

To repeat it: `bulk.mjs compare … --sizes --lines` with the code before and after, then
`node tools/lookup/runs-diff.mjs <before> <after>`.

## What it costs

One process on the Ryzen 7 3800X, 29 test pages:

| | |
|---|---:|
| index on disk, 127 fonts | 3.6 MB |
| building it (offline) | 1.1 s |
| loading it | 30 ms |
| first page, everything cold | 523 ms |
| a page once warm, median | 192 ms |
| a page once warm, 95 % below | 1.1 s |
| of that, sending the index through the page's palette, median | 12 ms |
| of that, finding the fonts (scan and choice), median | 34 ms |

Eight of these pages with every font, as the plan's prototype measured it:
13.0 s without the lookup, 2.2 s with it.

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

## Left for later

- The browser app, Rust and threads: sections 3 to 5 of the plan, not started.
- Other fonts in the second tier. It holds five stock families; the 42 documents that
  match none of them need a look one at a time.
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

- A blue quote bar, two pixels wide, is read as `I` (EFTA00562609 p1). Gray ones no longer are:
  [short quote bars](#short-quote-bars).
- A letter crossing an underline seemed to be off by one gray value in one pixel. It was the
  palette step, not the underline: [see above](#links-and-bars-on-the-common-e-mail-page).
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

node tools/lookup-sizes.mjs                          # the second tier, from your own fonts
node tools/bulk.mjs compare --list <300 paths> --inventory <I> --sizes --out <C>
node tools/bulk.mjs compare --in <corpus> --sample 1500 --seed 5077 --except <A>,<run the sizes were chosen on> --inventory <I> --sizes --out <D>
node tools/lookup-report.mjs --only-bulk --sizes known=<C>,fresh=<D>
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
