// prove-sizes.mjs — does the right size win? Every set of the lookup's second
// tier draws a page of its own, and the lookup reads it with the whole library:
//
//   node tools/lookup/prove-sizes.mjs [--every N] [--wide]
//
//   named     the set that drew the page is the font of every line, or a set
//             that draws these letters alike (another build, a shared picture)
//   read      every line certified, letter for letter
//   withheld  the same page without that set in the library: nothing is
//             certified with letters that are not on the page. A neighbouring
//             size may explain a dash or a full stop, never a word.
//
// Exit 1 if a page fails one of the three. The pages are drawn with the sets'
// own pixels, so this proves that sizes do not get in each other's way, not
// that a document was set in one of them.
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SIZES_DIR, WIDE_DIR, loadSizeSet, loadSizes } from '../lookup-sizes.mjs';
import { draw } from './cases.mjs';
import { records } from './compare.mjs';
import { theIndex } from './read.mjs';
import { setOf } from './readers.mjs';

const Lookup = createRequire(import.meta.url)('../../engine/lookup.js');
const TEXT = ['The quick brown fox', 'Jumps 42 lazy dogs', 'Invoice 10-37, due'];

/** one set's page read twice: { name, named, read, wrong: letters certified wrongly with the set withheld, ms } */
export async function prove(s, second, dir = SIZES_DIR, loaded = new Map()) {
  const sets = n => { if (!loaded.has(n)) loaded.set(n, n.includes('@') ? loadSizeSet(n, dir) : setOf(n)); return loaded.get(n); };
  const step = Math.ceil(s.px * 1.6) + 4, lines = TEXT.map((text, i) => ({ font: s.name, text, x: 20, y: 20 + step * (i + 1) }));
  const page = () => draw(lines, { w: Math.ceil(s.px * 14) + 60, h: step * 4 + 40, sets });
  const look = async without => { const c = page(); return Lookup.readPage(theIndex(), c.page, { quant: c.quant, sets, more: () => second, without }); };
  const r = await look([]), recs = records(r.lines);
  const read = recs.length === TEXT.length && recs.every((L, i) => L.clean && L.text.replace(/\s+/g, ' ') === TEXT[i]);
  const named = recs.every(L => L.font === s.name);
  const truth = new Map(recs.flatMap(L => L.glyphs?.map(g => [L.baseline + '|' + g[1], g[0]]) ?? []));
  const w = records((await look([s.name])).lines), wrong = read ? w.filter(L => !L.unread && L.clean && L.glyphs.some(g => truth.get(L.baseline + (L.phy ? 1 : 0) + '|' + g[1]) !== g[0])).map(L => [L.font, L.text]) : [];
  return { name: s.name, named, font: named ? null : recs.map(L => L.font), read, text: read ? null : recs.map(L => L.text), wrong, second: r.report.second?.fonts ?? 0 };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2), every = argv.includes('--every') ? +argv[argv.indexOf('--every') + 1] : 1, wide = argv.includes('--wide'), dir = wide ? WIDE_DIR : SIZES_DIR;
  if (process.send) {
    const second = loadSizes(dir), all = second.sets.map((name, i) => ({ name, px: second.sizeOf[i] })).filter((_, i) => i % every === 0), [i, n] = argv.at(-1).split('/').map(Number), loaded = new Map(), out = [];
    for (const [k, s] of all.entries()) if (k % n === i) { out.push(await prove(s, second, dir, loaded)); for (const x of [...loaded.keys()]) if (x.includes('@')) loaded.delete(x); }
    process.send(out, () => process.disconnect());
  } else {
    const n = Math.min(6, availableParallelism()), t = performance.now();
    const got = (await Promise.all(Array.from({ length: n }, (_, i) => new Promise((ok, no) => { const c = fork(fileURLToPath(import.meta.url), [...argv, `${i}/${n}`], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }); c.on('message', ok); c.on('error', no); c.on('exit', code => { if (code) no(new Error('a worker failed')); }); })))).flat();
    const bad = got.filter(r => !r.read || r.wrong.length), other = got.filter(r => !r.named);
    for (const r of bad) console.log(JSON.stringify(r));
    console.log(`${got.length} sizes drawn and read: ${got.filter(r => r.read).length} certified letter for letter, ${got.length - other.length} under their own name; withheld: ${got.filter(r => r.wrong.length).length} pages with a wrong letter certified; ${((performance.now() - t) / 1000).toFixed(0)} s`);
    for (const r of other.slice(0, 20)) console.log(`  ${r.name} read as ${r.font.join(', ')}`);
    process.exit(bad.length ? 1 : 0);
  }
}
