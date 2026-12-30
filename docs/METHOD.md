# Method

Use these nine checks when investigating a document or changing the reader.

1. **Measure the pixels again.** If a measurement contradicts a document,
   correct the document and identify the old value. For example, the
   [horizontal grid](LAWS.md#1-the-pen-lattice) has four phases. An earlier
   description gave eight.
2. **Compare complete results.** Run `npm run gate`. Investigate every
   difference from the [committed references](../fixtures/gate-ref/README.md).
   Record new output only for intended changes and explain each difference.
   One regression came from changing the [raster mode](LAWS.md#5-colour-and-why-the-raster-mode-is-not-a-detail).
3. **Record the fonts you searched.** A failed search rules out only the
   candidates you tried. On Windows, check `%LOCALAPPDATA%/Microsoft/Windows/Fonts`
   as well as `C:/Windows/Fonts`. The first directory held `TimesNewRoman8`.
4. **Combine only fonts that share a line.** A bold label and a regular
   value can belong together. An unrelated glyph may match a fragment
   exactly and take the place of the correct character.
5. **Keep the tested tolerance.** Document any need for slack, such as JPEG
   noise or palette quantization. Increasing tolerance can hide a wrong
   typeface. At `--tol 16` the `report` footer turned into a string of dots.
6. **Investigate ties.** Two faces that tie at one size may both appear
   in the document. Different producers can also use the same face.
7. **Compare shapes and versions.** Metadata can misidentify a face.
   Calibri 1.02 and 6.2x draw different shapes. Two DejaVu Serif builds
   differed only in `t` and `D`, enough to change a result.
8. **Use quick checks to rank candidates.** Render the finalists. In one
   test the advance-vector filter ranked the correct face 15th of 387
   and missed its size by one.
9. **Repeat the producer's steps.** A palette changes the final bytes to
   `Q(law(coverage))`. Comparing the bytes before that step can reject
   the correct font. For an unknown rule, fit a monotone curve from
   coverage to byte value with a separate subpixel phase for each target.
   The correct face then had a residual of 0.0–0.1 bytes and the nearest
   alternative had 3. A shared phase gave an error of 20 for the correct face.

## Which check to run

| Compare | Command |
|---|---|
| Rasterizer with MuPDF `fillText` | `npm run certify:ftclone` |
| Engine with synthetic pages and expected text and bars | `npm test` |
| Reader with committed transcripts and site results | `npm run gate` |
| Shared files with Recto's copies | `npm run sync:recto:check` |
