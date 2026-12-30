// Test how much space the surrounding line leaves for missing text
// (engine/word-gap.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { plainHolds, unknown, widthsOf } from '../engine/word-gap.mjs';

test('how much of the widths rows of letters have: as much as there is on the whole, on the steps more, between them nothing', () => {
  // letters of 1/2 and 1/4 em: every width is a quarter
  const share = widthsOf([[.5, 3], [.25, 1]], 'quarters');
  assert.ok(Math.abs(share(5, 25) - 20) < .5, share(5, 25));
  assert.ok(share(9.95, 10.05) > .2 && share(10.05, 10.2) === 0);
  // by hand: 1/4 em is one narrow letter (1 in 4), 1/2 em a wide one or two narrow ones (3/4 + 1/16); a mean letter is 7/16 em
  assert.ok(Math.abs(share(.2, .3) - .25 * 7 / 16) < 1e-3 && Math.abs(share(.45, .55) - 13 / 16 * 7 / 16) < 1e-3);
  assert.equal(share(-1, -.5), 0);
});

test('letters nobody knows are together as wide as they should be, on the grid and off it, and the same every time', () => {
  const like = { run: { family: 'Times New Roman', sizePt: 12 }, ppem: 100 };
  for (const [n, wide, whole] of [[1, 40.3, 41], [7, 301.27, 300], [12, 540.9, 543]]) {
    const list = unknown(n, wide, whole, like);
    assert.equal(list.length, n);
    assert.ok(Math.abs(list.reduce((s, g) => s + g.a, 0) - wide) < 1e-9);
    assert.equal(list.reduce((s, g) => s + g.b, 0), whole);
    assert.ok(list.every(g => Number.isInteger(g.b) && Math.abs(g.b - g.a) < 1.2));
    assert.deepEqual(unknown(n, wide, whole, like), list);
  }
  assert.equal(unknown(9, 5, 5, like), null);
});

test('without a grid a filled line holds as long as one start and one width of its blanks explain every letter', () => {
  // ten letters of 6 pt and a blank of 3 on either side of the bar, each blank 1.5 wider than its face has it
  const half = () => [...'abcde fghij'].map(c => ({ c })), wide = g => (g.c === ' ' ? 3 : 6), pens = (x, by) => half().map(g => { const at = x; x += wide(g) + (g.c === ' ' ? by : 0); return at; });
  const front = pens(72, 1.5), back = pens(400 - 64.5, 1.5), ask = (before, after, edge = 400) => plainHolds({ before: { glyphs: half(), seen: before }, after: { glyphs: half(), seen: after }, starts: [71.9, 72.1], edge, limit: .1, wide });
  assert.ok(ask(front, back));
  assert.ok(ask(front, pens(400 - 64.4, 1.4)), 'a tenth is within what the page says');
  assert.ok(!ask(front, back.map(x => x + .4)) && !ask(front, back, 400.6) && !ask(pens(72, 2), back), 'the two sides ask for blanks of different widths');
  // in a line that is not filled only the letters of a side hold one another
  assert.ok(ask(pens(72, 0), pens(300, 0), null) && !ask(pens(72, 0), pens(300, .5), null) && !ask(pens(72.5, 0), pens(300, 0), null));
});
