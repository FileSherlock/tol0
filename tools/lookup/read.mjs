// read.mjs — the lookup reader (engine/lookup.js) on a page of pages.mjs, beside
// the v1 readers of readers.mjs and with the same kind of answer.
import { createRequire } from 'node:module';
import { readBundle } from '../glyph-bundle.mjs';
import { loadIndex, memoryIndex } from '../lookup-index.mjs';
import { openPage } from './pages.mjs';
import { rosterHere, setOf, timed } from './readers.mjs';

const Lookup = createRequire(import.meta.url)('../../engine/lookup.js');
let index = null;
const unions = new Map();
/** the persisted index if it is built and current, else one built in memory for this process */
export const theIndex = () => (index ??= loadIndex() ?? memoryIndex(readBundle(), rosterHere()));

/** { lines, objects, report, ms }; opts go to Lookup.readPage, opts.page/quant replace the page's own */
export async function readLookup(p, opts = {}) {
  const ix = theIndex(), o = opts.page ? { page: opts.page, quant: opts.quant ?? null } : await openPage(p);
  return timed(() => Lookup.readPage(ix, o.page, { quant: o.quant, sets: setOf, unions, ...opts }));
}
