import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutUnits, justifyUnits, pdfPens, plainLine, unitsPerPoint, wrapWords } from '../engine/word-layout.mjs';

test('a correction changes the advance before the displaced glyph', () => {
  const g = Array(5).fill({ a: 49.5, b: 50 });
  assert.deepEqual(layoutUnits(g, { scale: 1 }).s, [50, 50, 49, 50, 49]);
  assert.deepEqual(layoutUnits(g, { limit: 100, scale: 1 }).cuts, [2, 4, 5]);
  assert.deepEqual(layoutUnits([{ ...g[0], cut: true }, ...g]).cuts, [1, 6]);
  assert.deepEqual(layoutUnits([]).s, []);
});
test('cut when rounded reference first needs eleven bits', () => {
  assert.equal(unitsPerPoint, 4267 / 512);
  const run = a => layoutUnits([{ a: 990, b: 990 }, { a, b: 33 }], { scale: 1 }).cuts;
  assert.deepEqual(run(33.49), [2]);
  assert.deepEqual(run(33.5), [1, 2]);
});
test('PDF pen lags after a negative adjustment and last glyph has no TJ', () => {
  const p = pdfPens([444, 500], [45, 50], 100, 72.024);
  assert.deepEqual(p.tj, [-5]);
  assert.equal(p.x[1], 72.024 + 449 * 0.012);
  assert.throws(() => pdfPens([], [4], 100, 0));
});
test('no prediction on an unmeasured character', () => {
  const metric = c => c === 'a' && { em: 0.5, device: 50 };
  assert.deepEqual(plainLine('ab', 12, metric, 0), { status: 'unsupported', missing: [1] });
  assert.deepEqual(plainLine('aaa', 12, metric, 0).x, [0, 6, 12]);
});
test('stretch and shrink the internal space, excluding a trailing blank', () => {
  const glyphs = [...'a b '].map(c => ({ c, a: 10, b: 10 }));
  assert.deepEqual(justifyUnits(glyphs, 35).s, [10, 15, 10]);
  assert.deepEqual(justifyUnits(glyphs, 28).s, [10, 8, 10]);
  assert.throws(() => justifyUnits(glyphs.slice(0, 2), 20));
  assert.throws(() => justifyUnits(glyphs, 10));
});

test('mode 15 distributes the remainder cumulatively, earlier modes give it to the first blanks', () => {
  const line = [...'a a a a '].map(c => ({ c, a: c === ' ' ? 25 : 50, b: c === ' ' ? 25 : 50 }));
  for (const mode of [11, 12, 14])
    assert.deepEqual(justifyUnits(line, 282.5, { mode }).s, [50, 28, 50, 28, 50, 27, 49]);
  assert.deepEqual(justifyUnits(line, 282.5).s, [50, 27, 50, 28, 50, 28, 49]);
  assert.equal(line[1].b, 25);
});

test('a three-unit residual changes the final three advances separately', () => {
  const g = [...'aa aa aaa'].map(c => ({ c, a: 49.6, b: 50 }));
  const { s, delta } = justifyUnits(g, 439, { limit: 55 });
  assert.equal(delta, -3);
  assert.deepEqual(s, [50, 50, 46, 50, 50, 46, 49, 49, 49]);
});

test('the shrink limit and cost of leaving a word out both affect mode 15 breaks', () => {
  const line = (width, mode) => wrapWords([40, 40, 40, 4], 12, width, { mode }).lines[0];
  assert.deepEqual(line(151, 15), { start: 0, end: 3, compressed: false });
  assert.deepEqual(line(154, 15), { start: 0, end: 4, compressed: true });
  assert.equal(line(154, 14).end, 3);
  assert.equal(wrapWords([40, 40, 40, 40], 12, 186).lines[0].end, 3);
  assert.equal(wrapWords([40, 40, 40, 40], 12, 187).lines[0].end, 4);
  assert.equal(wrapWords([50, 99], 12, 60).status, 'unsupported');
  assert.throws(() => wrapWords([NaN], 4, 20));
});
