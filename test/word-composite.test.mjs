import test from 'node:test';
import assert from 'node:assert/strict';
import { over, onWhite, renderWordLine } from '../engine/word-composite.mjs';

test('Word group blends coverage before the final white background', () => {
  for (const [a, b, expected] of [[181, 167, 119], [135, 236, 125], [135, 215, 114],
    [132, 227, 118], [181, 93, 66], [132, 151, 78], [213, 249, 209]])
    assert.equal(onWhite(over(over(0, a), b)), expected);
});

test('only overlapping pixels are replaced in the optional profile', () => {
  const set = { linear: true };
  const rec = raw => ({ alpha: [raw], ink: [0], dx: 0, dy: 0, w: 1 });
  const R = {
    snapX: Math.round,
    glyphIndex: () => new Map([['a|0', rec(181)], ['b|0', rec(167)]]),
    renderLine: () => ({ x0: 8, y0: 9, w: 2, baseline: 9, gray: [120, 42], hits: [2, 1] })
  };
  const glyphs = [{ ch: 'a', pen: 8 }, { ch: 'b', pen: 8 }];
  assert.deepEqual(renderWordLine(R, set, glyphs, 9).gray, [119, 42]);
  assert.throws(() => renderWordLine(R, {}, glyphs, 9));
});
