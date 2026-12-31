// The parts of the benchmark for cut letters that need no page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { byFont, ceiling, choosePages, coverAt, interval, paint, paletteOf, rngOf, score, setAside, under } from '../tools/cut-bench.mjs';
import { placedAs, stepsOf } from '../tools/cut-papers.mjs';

test('a painted bar has the edge bytes counted on the archive\'s own bars', () => {
  const rows = (up, down) => [[100 - up, 100 - Math.ceil(up)], [100 + down, 100 + Math.floor(down)]].map(([, y]) => under(255, coverAt({ x0: 0, x1: 9, y0: 100 - up, y1: 100 + down }, 4, y)));
  assert.deepEqual(rows(14.267, 3.4), [187, 153]);          // 16 px lines
  assert.deepEqual(rows(10.894, 3.894), [27, 27]);          // 13 px lines
  assert.equal(coverAt({ x0: 0.1, x1: 8.7, y0: 0.3, y1: 5 }, 4, 2), 255);
});

test('nothing of what is fully under a bar reaches the painted page, its palette included', () => {
  const w = 40, h = 20, rnd = rngOf('t'), bar = { x0: 5.4, x1: 30.6, y0: 4.3, y1: 15.8 }, open = Buffer.alloc(3 * w * h, 255);
  for (let i = 0; i < w * h; i++) if (rnd() < 0.3) open.fill(17 * Math.floor(rnd() * 15), 3 * i, 3 * i + 3);
  const other = Buffer.from(open);
  for (let y = 5; y < 15; y++) for (let x = 6; x < 30; x++) other.set([x, y, 7], 3 * (y * w + x));       // colours the page has nowhere else
  const painted = body => { const rec = { mode: 4, w, h, body: Buffer.from(body) }; rec.palette = paletteOf(rec, [bar]); paint(rec, bar); return rec.body; };
  assert.ok(paletteOf({ mode: 4, w, h, body: other }).length > paletteOf({ mode: 4, w, h, body: open }).length);
  assert.deepEqual(painted(other), painted(open));
});

test('a wrong letter counts as wrong wherever its pen is, and what is left at the bar as made up', () => {
  const t = [{ ch: 'n', pen: 100, adv: 8 }], reach = [105, 130];
  assert.equal(score(t, [{ ch: 'n', pen: 100.25, adv: 8 }], reach).out[0].verdict, 'right');
  assert.deepEqual(score(t, [{ ch: 'h', pen: 98.75, adv: 8 }], reach), { out: [{ verdict: 'wrong', as: 'h', doubt: false, under: false }], extra: [] });
  assert.equal(score(t, [], reach).out[0].verdict, 'open');
  const both = score(t, [{ ch: 'r', pen: 100, adv: 5 }, { ch: 'l', pen: 105.25, adv: 4 }], reach);
  assert.equal(both.out[0].as, 'r'); assert.deepEqual(both.extra.map(g => g.ch), ['l']);
});

test('a ceiling asks for every open byte and for white paper', () => {
  const glyph = (ch, rows) => { const w = rows[0].length, bytes = rows.flat(), at = bytes.map((_, i) => i).filter(i => bytes[i] < 255); return { ch, w, h: rows.length, dx: 0, dy: -rows.length, phx: 0, bytes, inkC: at.map(i => i % w), inkR: at.map(i => Math.floor(i / w)), inkB: at.map(i => bytes[i]), adv: w + 1 }; };
  const n = glyph('n', [[255, 40], [90, 0], [90, 0]]), h = glyph('h', [[90, 40], [90, 0], [90, 0]]), m = glyph('m', [[255, 41], [90, 0], [90, 0]]), a = glyph('\u00e1', [[255, 40], [0, 0], [90, 0]]);
  const ask = (font, bar) => ceiling({ ch: 'n', pen: 50, rec: n }, font, { baseline: 100 }, bar, new Set());
  const low = { x0: 45, x1: 60, y0: 98, y1: 104 };                  // only the first row stays open: one byte, 40, and paper left of it
  assert.equal(ask([n, h, m], low).typedPlaced, true);
  assert.equal(ask([n, glyph('o', [[255, 40], [0, 0], [0, 0]])], low).typedPlaced, false);
  const c = ask([n, a], low); assert.deepEqual([c.open, c.placed, c.typedPlaced], [1, false, true]);
});

test('an interval draws pages, not letters', () => {
  const page = (right, n) => ({ letters: Array.from({ length: n }, (_, i) => ({ ok: i < right })) }), all = () => true, ok = l => l.ok;
  assert.equal(interval([page(5, 10), page(5, 10), page(5, 10)], all, ok), '50.0 % (50.0–50.0)');
  assert.match(interval([page(10, 10), page(0, 10)], all, ok), /^50\.0 % \(0\.0–100\.0\)$/);
});

test('pages by font: so many for each, none set aside, and a page of two fonts once', () => {
  const name = i => `DOC${String(i).padStart(4, '0')}.pdf`, list = Array.from({ length: 200 }, (_, i) => `${name(i)}\t1\t${i % 2 ? 'arial16:9' : 'times16:30'}${i % 10 ? '' : '\tverdana16:2'}`).join('\n');
  const jobs = choosePages(list, { pages: 12, seed: 'f', fonts: ['arial16', 'verdana16', 'times16'] }), has = f => jobs.filter(j => j.fonts.includes(f));
  assert.equal(has('arial16').length, 12); assert.equal(has('verdana16').length, 12);
  assert.ok(has('arial16').every(j => +j.file.slice(3, 7) % 2) && has('verdana16').every(j => +j.file.slice(3, 7) % 10 === 0));
  assert.ok(jobs.every(j => !setAside(j.file))); assert.equal(new Set(jobs.map(j => j.file)).size, jobs.length);
  assert.deepEqual(choosePages(list, { pages: 12, seed: 'f', fonts: ['arial16'] }).map(j => j.file), has('arial16').map(j => j.file));
});

test('the table by font has a row for each set, with its pages', () => {
  const l = (set, verdict, doubt) => ({ set, size: 16, share: 0.5, verdict, doubt }), rows = byFont([{ letters: [l('a', 'right'), l('a', 'right', true), l('b', 'open')] }, { letters: [l('a', 'right'), l('a', 'wrong')] }]).split('\n').slice(2);
  assert.equal(rows.length, 2); assert.match(rows[0], /^\| a \| 16 \| 2 \| 4 \| .* 50\.0 % .* \| 1 \| 0 \| 0\.0 \|$/); assert.match(rows[1], /^\| b \| 16 \| 1 \| 1 \| .*\| 100\.0 \|$/);
});

test('a shape moves the bar and leaves the rest of the paper as it is', () => {
  assert.deepStrictEqual(stepsOf('strike+bar-60'), { before: [], ink: null, bar: ['bar-60'], shape: 'strike', after: [] });
  const letters = Array.from({ length: 12 }, (_, i) => ({ x0: 100 + 8 * i, x1: 107 + 8 * i, pen: 100 + 8 * i, adv: 8 })), line = { letters, sizePx: 16, baseline: 60, L: {}, bar: { x0: 124, x1: 164, y0: 45, y1: 64 } }, next = { ...line, L: {}, baseline: 80 };
  const at = (shape, k) => placedAs(shape, line, [line, next], [line], rngOf(`${shape} ${k}`));
  for (let k = 0; k < 40; k++) {
    const [a, b] = at('pair', k).rects; assert.ok(b.x0 - a.x1 > 0 && b.x0 - a.x1 < 13 && a.x0 === 124 && b.x1 === 164);
    const [thin] = at('strike', k).rects; assert.ok(thin.y1 - thin.y0 >= 3 && thin.y1 - thin.y0 <= 6 && thin.y1 <= 63 && thin.y0 >= 49);
    const [up, low] = at('stack', k).rects; assert.ok(up.y1 === low.y0 && low.x0 > letters[0].x1 && low.x1 < letters.at(-1).x0);
    const both = at('cross', k); assert.ok(both.also === next && both.rects[0].y1 > 69 && both.rects[0].y1 <= 80);
    assert.ok(at('first', k).rects[0].x0 < 100 && at('last', k).rects[0].x1 > 195 && at('underline', k).before[0].y0 > 60);
  }
  assert.equal(coverAt([{ x0: 0, x1: 2, y0: 0, y1: 1 }, { x0: 1, x1: 3.5, y0: 0, y1: 1 }], 3, 0), 127);
});
