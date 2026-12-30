// Read a TrueType font by path. The browser and this wrapper share the tested
// parser in engine/ftraster.js. It handles cmap formats 4 and 12 and simple and
// composite glyf outlines in font units, with y increasing upwards.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const R = createRequire(import.meta.url)('../engine/ftraster.js');
export function loadFont(path) { return R.loadTTF(readFileSync(path)); }
