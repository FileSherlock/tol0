import test from 'node:test';
import assert from 'node:assert/strict';
import '../engine/producer-rule.js';
import { kernedLine, kerningEvidence, kerningSummary } from '../engine/word-kerning.mjs';

const PR = globalThis.OCRProducerRule;
const metrics = () => ({ em: .5, device: 50 });
const kern = pair => pair === 'AV' || pair === ' A' ? -.125 : 0;
const read = (t, x, k = kern) => kerningEvidence(t, x, metrics, k, PR);

test('Word 14+ rounds the adjusted width and 11/12 round the pair adjustment', () => {
  const m = () => ({ em: .72217, device: 72 });
  for (const mode of [11, 12, 14, 15]) {
    const result = kernedLine('AV', m, () => -.05518, mode);
    assert.equal(result.s[0], mode >= 14 ? 67 : 66);
    assert.equal(result.s[0] + result.s[1], 139);
  }
  assert.throws(() => kernedLine('AV', m, kern, 13));
  assert.equal(kernedLine('AV', () => null, kern).status, 'unsupported');
});

test('visible pens must fit one origin even across spaces', () => {
  assert.equal(read('AV CD', [1, 7, 23, 31]).verdict, 'on');
  assert.equal(read('AV CD', [1, 9, 25, 33]).verdict, 'off');
  assert.equal(read('AV CD', [1, 7, 24, 32]).verdict, 'unexplained');
  assert.equal(read('AV CD', [1, 9, 25, 33.25]).verdict, 'boundary');
});

test('no inference from spaces, invisible adjustments or invalid pens', () => {
  assert.equal(read('AA', [0, 8]).verdict, 'no-pairs');
  assert.equal(read('B A', [0, 14]).verdict, 'space-only');
  assert.equal(read('AV', [0, 8], () => -.001).verdict, 'ambiguous');
  assert.equal(read('B AV', [0, 14, 22], p => p === ' A' ? -.125 : kern(p) / 100).verdict, 'ambiguous');
  for (const [t, x] of [['AV', [1]], ['AV', [0, 6.1]], ['A  V', [0, 24]], ['A-V', [0, 8, 16]]])
    assert.equal(read(t, x).verdict, 'unsupported');
});

test('independent votes, disagreement and no text in the result', () => {
  const a = { text: 'secret', verdict: 'on' }, b = { text: 'second', verdict: 'on' };
  assert.equal(kerningSummary([a, a]).status, 'inconclusive');
  const votes = kerningSummary([a, a, b, { verdict: 'no-pairs' }]);
  assert.equal(votes.status, 'on');
  assert.equal(votes.distinct.on, 2);
  assert.equal(votes.counts.on, 3);
  assert.ok(!JSON.stringify(votes).includes('secret'));
  assert.equal(kerningSummary([a, b, { ...a, verdict: 'off' }]).status, 'conflicting');
});
