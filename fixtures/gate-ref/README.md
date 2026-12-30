# Gate reference results

Run `npm run gate` from the repository root before accepting a reader
change. Use `node tools/gate.mjs --jobs 2` to limit parallel work,
`--only big` for one case or `--no-site` to isolate the pool result.
Allow up to 1 GB per job. Check what ran. The gate can skip checks
if PDFs, glyph files or lookup data are missing. A skipped check is
never a pass, even if the command exits successfully. Keep corpus
PDFs local. The project does not redistribute them. See
[setup](../../README.md#the-gate).

The gate compares each pool's `.txt` transcript and `.summary` with
the recorded files byte for byte, ignoring elapsed time. The files
here are authoritative. Ten corpus cases, one partial memo and three
synthetic cases test fixed font pools. Calibri runs only in site mode.

## Read the pool result

A `□` marks an unread cluster. One may cover a band or a single
glyph. Inspect the image because a rising count can expose previously
ignored text. Even with no `□`, `email` has one line open for residual
ink. Check [LAWS §18](../../docs/LAWS.md#18-a-certificate-stands-on-an-account-of-all-ink)
before counting certificates.

| Case | What to check |
|---|---|
| `report` | Only the raster survives. Of two gaps, a `b` under the hook of `f` (y313 x229) reads at ±1. The footer near y996 is `2017.08.02`. The site certifies it at baseline 1005 in a smaller size (`tnrlin768`) missing from the pool. At ±16 the pool reads punctuation. |
| `nimbusrom` | 155 gaps, 135 coloured. Use RGB mode 4. The older Chrome cache retained spread in mode 3. A mode 2 channel sum lost text. Inspect neutral ink beside the seal, black footer text, p5 heading and body gaps as well as the red legend. |
| `nimbus791` | Three documents cover different batches and bars. 1,448 of 1,449 rows match the reference text. A clipped `P` is absent from that text. |
| `fbimemo` | The [69-page memo](../../docs/NEXT-bulk.md#check-the-fbi-memo) has 2,951 gaps, 421 coloured. Check table order, especially p26, dot leaders, seals and panel headings. Supply `EFTA00173953.pdf` in the shared PDF folder (`PDFS` or `../pdfs`) or `fixtures/corpus/`. |
| Synthetic cases | All text rows match including spaces. `synth_email` tests all four pen phases. `synth_memo` has 13 gaps including the seal and black bands. `synth_shapes` has one at the triangle tip. |

When checking clipped letters, inspect `n791_EFTA00754474` p1 y595.
Only four pixels of the `J` fit. Recheck this case if another glyph
can explain those pixels. For table splits, check the number
`20111191187434` on memo p26 where cells share three baselines.
For raster changes compare `email` p36 too. Colour removal can erase
the comma beside the bar.

For the email link test (37 gaps down to 14, 137 more glyphs) and
the earlier `nimbusrom` and `fbimemo` counts in `lab/families.mjs`,
see `git show baa5a0e:fixtures/gate-ref/README.md`. Use the table
above for today’s gate.

## The same documents as the site reads them

`tools/site-read.mjs` uses the site's font lookup and tolerant retries.
It omits Recto's photo filter and redaction classification. It uses
tol0's spacing so the transcripts are comparable.

Without the bundle or index the gate skips the site read. With a
partial bundle it compares the site with the pool but skips comparison
with the saved `.site` files. Use a full bundle before re-recording or
you could replace complete results with partial ones.

Each `.site` file lists totals and differences. For identical certified
lines, see the pool's `.txt` file.

| Mark | Site result |
|---|---|
| `=` | Only the site certified the line. |
| `~1` or `~2` | The site read the line at that tolerance. It remains uncertified. |
| `□` | The line remains unresolved. |
| `LOST` | The site failed to certify a line the pool certified. |
| `CHANGED` | A letter differs. |
| `SPACES` | Spacing differs under [tol0’s rule](../../docs/lookup/REPORT.md#how-the-site-reads-a-page). Check Recto’s spacing separately. |

The last three marks fail the check even when recording unless
`site-known.json` documents the exception. It is empty.
Record the case, page, row, visible text and which reading is right.

```json
{ "fbimemo": { "p26 y690": "what the page shows there, and which side is right" } }
```

The site retains all 30,789 pool certificates. It adds the report
date, four `nimbusrom` lines and 468 memo lines. The memo still has
one ±2 line (p45 y92). `calibri_EFTA00038617` uses another font
build. All 39 complete lines need ±1 or ±2 and six remain open.
Its `.site` stores lengths and hashes to keep that text out of the
repository.

## Re-recording

Inspect every changed transcript, summary and site result against
the page. Record only an intended change and explain why it is right.
Run the full gate again and check for skips.

```sh
node tools/gate.mjs --out fixtures/gate-ref --ref none
```
