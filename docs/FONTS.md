# Fonts and glyph sets

A fresh clone contains **24 of 127 registered glyph sets**. To see which
sets you have, run `node tools/glyph-sets.mjs`. The counts below describe
the registry, regardless of which files exist on your machine.

## Why a glyph set is a licence question

Each `assets/fonts/*.npz` file stores character images for one typeface,
size, set of pen positions and blending rule. This project applies the
font's redistribution restrictions to those images too.

Keep the explicit file list in `.gitignore`. Check the licence before
adding an exception. Ignoring a file does not remove it from Git's index.

## The four classes

Check `PROVENANCE` in [the registry](../tools/glyph-registry.mjs) for
the source and rendering settings of each set.

| class | n | ships? | how you get it |
|---|---:|---|---|
| `free` | 24 | **yes** | already here; face is in `fonts/` |
| `system` | 87 | no | regenerate from your own stock system font |
| `build` | 10 | no | needs one *specific* font build, not the current install |
| `corpus` | 6 | **never** | cut from document pixels — no reproduction path |

```bash
node tools/glyph-sets.mjs            # what you have and what you don't
node tools/glyph-sets.mjs --plan     # the exact command for each missing set
node tools/glyph-sets.mjs --verify   # prove the 24 shipped sets rebuild byte-exactly
```

### free — verify the included sets

The sets use URW Nimbus, DejaVu Serif and DejaVu Sans Mono. See the
[font list](../fonts/LICENSES.md). The `--verify` command runs the
`fontgen` recipes and compares the bytes the engine reads. Comparing
the entire archive would include machine-specific metadata such as paths.

You can use `nimbus791`, `nimbusromCourt` and `nimbusrom942` with the
included sets.

### system — regenerate from your own fonts

These sets use Windows fonts such as Arial, Times New Roman, Courier New,
Tahoma, Segoe UI, Calibri, Cambria, Georgia, Verdana, Century Schoolbook.

```bash
node tools/fontgen.mjs --set cour13 --font C:/Windows/Fonts/cour.ttf
```

On Linux, copy the Windows font folders into `lab/.fontstage/windows/` and
`lab/.fontstage/winuser/` (gitignored — `*.TTF` in capitals would slip past a
`*.ttf` rule) and pass `--font lab/.fontstage/windows/cour.ttf`; the lab reads
the same folders, and any other folder there as an older build.

Use `--set` to load the size, pen phases, blending rule and character
list from the registry. A default character list can produce different
bytes without raising an error. Some lists also contain shell punctuation.

#### A regenerated legacy set will not match the original bytes

On 26 July 2026 the tested `phasesY: '0'` sets regenerated exactly.
All seven tested `'0,0.5'` sets differed at the half-pixel phase. For
`times16` and `cour13` all 684 and 428 integer-phase images matched.

The older pipeline rounded the vertical position and shifted the image
([LAWS §1](LAWS.md#1-the-pen-lattice)). `fontgen` uses the actual
half-pixel position. The `--plan` output flags these sets.

With all seven regenerated sets, the 18 transcripts in that run still
matched across 2.44 million glyphs. Half-phase baselines moved down one
pixel, changing 13 coordinate labels in two summaries.

**Unresolved differences.** `timesilin16` also differs in 82 of its 428
y-phase-0 rasters (`timesbdlin16` 11, `timeslin16` 6), bounding boxes off by a
pixel at particular x-phases. No y-rounding story accounts for that, and no gate
document exercises those glyphs. Investigate those glyphs separately.

### build — a specific font build, not just a font

These sets depend on a specific font version or processing step.

- Calibri 1.02 (`calibri-jondot.ttf`) draws different shapes from 6.2x.
- Cambria needs the Windows 11 build.
- `dejavuserif786law` reads EFTA01150379 at tolerance 0. It uses the
  included DejaVu Serif (hash `75707371a24d48cf`) with the predecessor's
  `lab/transform.mjs`. That script is unavailable here.
- Look for `TimesNewRoman8.ttf` in `%LOCALAPPDATA%/Microsoft/Windows/Fonts`
  as well as `C:/Windows/Fonts` ([METHOD](METHOD.md), rule 3).

Regenerating the Times sets exposed two problems in the recipe.

- `tnr8lin10`'s em64 is **682, not the 683** on record. At 683, 404 of 428
  y-phase-0 rasters differ from the original; at 682, 30 do.
- Its advances need the **unquantized** size, which `fontgen` could not express
  at all until `--size` ([LAWS §6](LAWS.md#6-size-em64-and-advances-are-two-numbers)).

With both corrections the three `tnr8` sets regenerate and `report`
matches byte for byte. Stock `times.ttf` gives the same advances but
differs in 16 of 856 images, all for `<` and `~`. Neither occurs in
`report`, so that document alone cannot distinguish the builds.

### corpus — no reproduction path

6 sets (`bullet16`, `bullet16b`, `bulleto16`, `fedline_page`, `ftrfouo_page`,
`hdrles_page`) were never rendered from a font. They were cut from the pixels of
two source documents, so they can be neither shipped nor regenerated.
`fontgen --set` refuses them with that explanation rather than producing
something wrong. Only the `calibri` pool needs them.

## The lookup's own sizes

`node tools/lookup-sizes.mjs` draws Arial, Times New Roman, Verdana, Calibri and
Georgia, four styles each, at 23 sizes from your own fonts: 424 sets the registry
does not have. They are for the font lookup only (`engine/lookup.js`, which asks
them about rows its first tier leaves open) and lie in
`assets/glyphs/lookup/sizes/`, not in `glyphs.bin`. The app, the bulk reader and
the certified pools never see them.

The class is `system`: the fonts are taken from `--fonts <dir>`, from
`$TOL0_WINDOWS_FONTS` or from `lab/.fontstage/windows`, their hashes are kept in
`fonts.json` beside the sets, and nothing of it is committed. `--check` draws all
of it again and compares. A set is named by its file and em64: `arial@960` is
`arial.ttf` at 15 px.

## Build and check your local bundle

1. Use `--plan` to find missing sets. Check the font versions before
   rebuilding. Different revisions can produce different pixels.
2. Run `node tools/export-glyphs.mjs`. The bundle includes only the sets
   on this machine. Git ignores it.
3. Run `node tools/export-glyphs.mjs --check` to compare the bundle with
   your local archives. Use `node tools/glyph-sets.mjs --verify` to
   compare the included sets with new renders.
4. Run `npm test`. The tests require the free sets. The gate reports
   missing inputs separately for each document.
