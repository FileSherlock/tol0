// Cut letters where the text is not black, not evenly spaced or the bar is small (engine/cuts.js). Drawn here with a free font.
import test from 'node:test';
import assert from 'node:assert';
import Cuts from '../engine/cuts.js';
import { coverAt, under } from '../tools/cut-bench.mjs';
import { freeSet } from '../tools/lookup/cases.mjs';

const SET = freeSet('nimbusrom1024'), RECS = SET.byPhy.get(0), W = 400, H = 60, Y = 40, SPACE = 4;
const quarter = x => Math.floor(4 * x + 0.5) / 4, recAt = (ch, pen) => RECS.find(r => r.ch === ch && r.phx === pen - Math.floor(pen));
const penOver = (c, e) => (65280 - (255 - c) * e) >> 8;

/** One row of words, each { text, gap } with the gap before it. `move(a, b)`: how much closer a pair stands. `pen`: the gray of the ink. */
function row(words, { pen = 0, move = () => 0, set = SET } = {}) {
  const gray = new Uint8Array(W * H).fill(255), glyphs = []; let x = 20;
  for (const { text, gap = SPACE } of words) { if (glyphs.length) x += gap; for (const ch of text) { x += move(glyphs.at(-1)?.ch, ch); const at = quarter(x), r = recAt(ch, at); glyphs.push({ ch, pen: at, adv: r.adv, r }); x += r.adv; } }
  for (const g of glyphs) for (let k = 0; k < g.r.inkC.length; k++) { const i = (Y + g.r.dy + g.r.inkR[k]) * W + Math.floor(g.pen) + g.r.dx + g.r.inkC[k], a = g.r.alpha[g.r.inkR[k] * g.r.w + g.r.inkC[k]], e = a + (a >> 7); gray[i] = gray[i] === 255 ? penOver(pen, e) : (gray[i] * (256 - e) + pen * e) >> 8; }
  return { page: { w: W, h: H, gray }, glyphs, line: { set, font: set.name, phy: 0, baseline: Y, top: 20, bot: 50, tol: 0, clean: true, fails: [], objects: [], boxes: [], spaceAdv: SPACE, glyphs: glyphs.map(({ ch, pen, adv }) => ({ ch, pen, adv })) } };
}
/** Paint a bar and ask for the letters it touches. `read`: what the reader made of them */
function ask({ page, glyphs, line }, bar, { objects = [{ type: 'box', ...bar }], read = [] } = {}) {
  for (let y = bar.y0; y < bar.y1; y++) page.gray.fill(0, y * W + bar.x0, y * W + bar.x1);
  const under = g => g.r.inkC.some((c, k) => { const x = Math.floor(g.pen) + g.r.dx + c, y = Y + g.r.dy + g.r.inkR[k]; return x >= bar.x0 && x < bar.x1 && y >= bar.y0 && y < bar.y1; });
  const cut = glyphs.filter(under), was = { ...line, glyphs: [...line.glyphs.filter((_, i) => !under(glyphs[i])), ...read].sort((a, b) => a.pen - b.pen) };
  let whole = false; const now = Cuts.readCuts(page, [was], objects, { only: [bar], trace: t => { whole = !!t.live && !t.rough; } }).lines[0], named = g => now.glyphs.find(q => q.ch === g.ch && Math.abs(q.pen - g.pen) <= 0.25);
  for (const q of now.glyphs) if (!q.unproven) assert.ok(glyphs.some(g => g.ch === q.ch && Math.abs(g.pen - q.pen) <= 0.25), `${q.ch} at ${q.pen} is not there`);
  return { now, whole, sure: cut.filter(g => named(g) && !named(g).unproven).map(g => g.ch).join(''), named: cut.filter(named).length };
}      // whole: letters at distances the line allows explain all open ink
const lower = (g, from, to) => ({ x0: Math.floor(g[from].pen), x1: Math.floor(g[to].pen + g[to].adv), y0: Y - 5, y1: Y + 5 });

test('the first word after a tab is read, though no space is that wide', () => {
  const near = row([{ text: 'Subject' }, { text: 'meeting' }]), far = row([{ text: 'Subject' }, { text: 'meeting', gap: 71.3 }]);
  const a = ask(near, lower(near.glyphs, 7, 13)), b = ask(far, lower(far.glyphs, 7, 13));
  assert.ok(a.sure.length >= 5, a.sure); assert.strictEqual(b.sure, a.sure);
});

test('with kerning the space before an A is narrower', () => {
  const r = row([{ text: 'under' }, { text: 'Accounts', gap: SPACE - 0.055 * 16 }]), a = ask(r, { ...lower(r.glyphs, 5, 12), y0: Y - 13, y1: Y - 3 });
  assert.ok(a.whole && a.sure.length >= 4, a.sure);
});

test('gray text is read with the pen its line names, and not without it', () => {
  const of = inks => { const r = row([{ text: 'under' }, { text: 'meeting' }], { pen: 135 }); if (inks) r.line.inks = inks; return ask(r, lower(r.glyphs, 5, 11)); };
  const a = of(['135,135,135']); assert.ok(a.sure.length >= 5, a.sure); assert.strictEqual(of(null).named, 0);
});

test('a bar of seven columns that has no box: what the reader made of its black is dropped', () => {
  const r = row([{ text: 'under' }, { text: 'filling' }, { text: 'words' }]), at = r.glyphs.findIndex(g => g.ch === 'l'), x0 = Math.floor(r.glyphs[at].pen), bar = { x0, x1: x0 + 7, y0: Y - 13, y1: Y + 4 };
  const l = recAt('l', x0), false1 = [{ ch: 'l', pen: x0 + 1, adv: l.adv }, { ch: 'l', pen: x0 + 3, adv: l.adv }];
  const { now } = ask(r, bar, { objects: [], read: false1 });
  for (const g of false1) assert.ok(!now.glyphs.some(q => q.ch === 'l' && q.pen === g.pen && !q.unproven));
});

test('a font of its own kerning: small letters may stand a little closer until the page shows that they do not', () => {
  const set = { ...SET, name: 'verdana16' }, move = (a, b) => (a === 'r' && b === 'a' ? -0.45 : 0), words = [{ text: 'under' }, { text: 'separate' }];
  const kerned = row(words, { set, move }), a = ask(kerned, lower(kerned.glyphs, 5, 12)); assert.ok(a.whole && a.sure.length >= 5, a.sure);
});

test('a whole letter beside a bar that the open pixels speak against is put in doubt, a right one is not', () => {
  const r = row([{ text: 'under' }, { text: 'hill' }, { text: 'words' }]), last = 8, g = r.glyphs, x0 = Math.floor(g[last + 1].pen) - 1, bar = { x0, x1: x0 + 30, y0: Y - 13, y1: Y + 4 };
  const read = ch => { const rr = row([{ text: 'under' }, { text: 'hill' }, { text: 'words' }]); rr.line.glyphs[last] = { ch, pen: g[last].pen, adv: recAt(ch, g[last].pen).adv }; for (let y = bar.y0; y < bar.y1; y++) rr.page.gray.fill(0, y * W + bar.x0, y * W + bar.x1); rr.line.glyphs = rr.line.glyphs.slice(0, last + 1); return Cuts.readCuts(rr.page, [rr.line], [{ type: 'box', ...bar }], { only: [bar] }).lines[0].glyphs.filter(q => Math.abs(q.pen - g[last].pen) < 0.5); };
  assert.deepStrictEqual(read('l').map(q => [q.ch, !!q.unproven]), [['l', false]]);
  assert.ok(read('i').every(q => q.unproven || q.ch === 'l'));
});

test('a soft edge over gray ink tells nothing, also where two bars of different height touch', () => {
  const of = pen => {
    const r = row([{ text: 'some' }, { text: 'other' }, { text: 'people' }], { pen }), at = i => Math.floor(r.glyphs[i].pen), bars = [{ x0: at(5), x1: at(8), y0: Y - 6.5, y1: Y + 5 }, { x0: at(8) - 1, x1: at(8) + 2, y0: Y - 1.5, y1: Y + 5 }];
    for (const b of bars) for (let y = Math.floor(b.y0); y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) r.page.gray[y * W + x] = under(r.page.gray[y * W + x], coverAt(b, x, y));
    for (let v = 0; v < 256; v++) r.page.gray[v] = v;                    // all grays, or no edge is looked at
    if (pen) r.line.inks = [[pen, pen, pen].join()]; r.line.glyphs = r.line.glyphs.filter((_, i) => i < 5 || i > 8);
    return Cuts.readCuts(r.page, [r.line], bars.map(b => ({ type: 'box', x0: b.x0, x1: b.x1, y0: Math.ceil(b.y0), y1: b.y1 })), { only: bars }).lines[0].glyphs.filter(g => g.under && !g.unproven).map(g => g.ch).join('');
  };
  assert.ok(of(0).length >= 3, of(0)); assert.strictEqual(of(100), of(0));
});

test('a page that is painted on and asked again is looked at anew', () => {
  const of = again => {
    const r = row([{ text: 'under' }, { text: 'separate' }]), { page } = r, n = W * H; page.rgb = new Uint8Array(3 * n); for (const k of ['converted', 'bandLo', 'bandHi']) page[k] = new Uint8Array(n);
    const bar = lower(r.glyphs, 5, 10), colour = () => { for (let i = 0; i < n; i++) page.rgb.fill(page.gray[i], 3 * i, 3 * i + 3); }; colour();
    if (again) Cuts.readCuts(page, [r.line], [], { only: [bar] });
    for (let y = bar.y0; y < bar.y1; y++) page.gray.fill(0, y * W + bar.x0, y * W + bar.x1); colour(); page._palette = undefined;
    return Cuts.readCuts(page, [{ ...r.line, glyphs: r.line.glyphs.filter(g => g.pen + g.adv < bar.x0 || g.pen > bar.x1) }], [{ type: 'box', ...bar }], { only: [bar] }).lines[0].glyphs.map(g => g.ch + (g.unproven ? '?' : '')).join('');
  };
  assert.ok(of(false).length > 8, of(false)); assert.strictEqual(of(true), of(false));
});
