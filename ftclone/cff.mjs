// Pass a font path here to read CFF/Type 2 outlines from the bundled URW fonts.
// engine/ftraster.js parses the bytes. Supply the glyph ID from MuPDF
// encodeCharacter on those same bytes.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const R = createRequire(import.meta.url)('../engine/ftraster.js');
export function loadCff(path) { return R.loadCFF(readFileSync(path)); }
