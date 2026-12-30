# The only font binaries in this repo

Every face here is redistributable. Nothing may be added to this directory
without recording its licence in the table below.

| file | face | licence |
|---|---|---|
| `Carlito-Regular.ttf` | Carlito (Łukasz Dziedzic) | SIL Open Font License 1.1 |
| `DejaVuSerif.ttf` | DejaVu Serif | DejaVu Fonts License (Bitstream Vera derivative; permissive) |
| `DejaVuSansMono.ttf` | DejaVu Sans Mono 2.37 (Ubuntu's fonts-dejavu-core) | DejaVu Fonts License (Bitstream Vera derivative; permissive) |
| `NimbusMonoPS-Regular.cff` | URW Nimbus Mono PS | URW++ base-35, GPL with the font exception |
| `NimbusRoman-Regular.cff` | URW Nimbus Roman | URW++ base-35, GPL with the font exception |
| `NimbusRoman-Regular-1.12.0.cff` | URW Nimbus Roman, rev 1.12.0 | URW++ base-35, GPL with the font exception |
| `NimbusRoman-Bold.cff` | URW Nimbus Roman Bold | URW++ base-35, GPL with the font exception |
| `NimbusRoman-Italic.cff` | URW Nimbus Roman Italic | URW++ base-35, GPL with the font exception |
| `NimbusSans-Regular.cff` | URW Nimbus Sans | URW++ base-35, GPL with the font exception |
| `NimbusSans-Bold.cff` | URW Nimbus Sans Bold | URW++ base-35, GPL with the font exception |

## Which fonts to use

- `npm run certify:ftclone` tests TrueType with Carlito and CFF with
  Nimbus Mono PS, MuPDF's built-in Courier.
- `node tools/glyph-sets.mjs --verify` renders the 24 included sets
  again and compares their payloads byte for byte.
- Use Nimbus Roman 1.12.0 for the ECF court briefs. The newer revision
  draws different shapes. See [Fonts and glyph sets](../docs/FONTS.md).

## Fonts you supply

Run `node tools/glyph-sets.mjs --plan` for instructions on rebuilding
missing sets from your own fonts. Check the exact build. For example,
Calibri 1.02 and 6.2x differ.

Keep the explicit exceptions in `.gitignore`. Adding an ignore rule
does not remove a file that Git already tracks. This directory lists
licences but does not contain their full texts.
