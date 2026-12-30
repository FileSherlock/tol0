// gate-site.mjs — the site's read of a gate document held against the certified one.
//
// The gate's own read (blind-read.mjs, the family's glyph pool) is certified
// against its transcript in fixtures/gate-ref/. What the site shows is another
// read, by the font lookup (tools/site-read.mjs), and the owner's rule for it
// is: no line the pool certifies may be lost, no letter of one may differ, and
// nothing read at a tolerance may pass for exact. siteReport() writes that down
// as one text, which is kept beside the transcripts as <name>.site:
//
//   the counts of both reads, then only what the site reads otherwise, by page
//   LOST      certified by the pool, not certified by the site (what it has there follows)
//   CHANGED   certified by both, with another letter at the same place
//   SPACES    the same letters with other spaces
//   =         certified by the site and not by the pool
//   ~1 ~2     read whole at that tolerance: read, not certified
//   □         open: a cluster nobody reads or ink left over; an empty text is a row without a letter
//
// Lines both certify alike are only counted: their text stands in <name>.txt.
//
// LOST, CHANGED and SPACES are red whatever the kept file says, unless
// fixtures/gate-ref/site-known.json names the line with what was seen on the
// page. A kept file can be recorded again without looking; a reason cannot.
import { createHash } from 'node:crypto';
import { rowOf } from './lookup/compare.mjs';
import { markOf } from './site-read.mjs';

const CLOSE = 1;                               // px: the same letter, read with another set of its font
const sure = L => markOf(L) === '=' && L.glyphs.length > 0;
const near = (L, M) => M.baseline !== undefined && Math.abs(rowOf(L) - rowOf(M)) <= 1;
const at = (M, [ch, pen]) => M.glyphs.some(g => g[0] === ch && Math.abs(g[1] - pen) <= CLOSE);
const other = (M, [ch, pen]) => M.glyphs.some(g => g[0] !== ch && Math.abs(g[1] - pen) <= CLOSE);
const count = (pages, f) => pages.reduce((n, P) => n + (P.lines ?? []).reduce((k, L) => k + f(L), 0), 0);
const letters = L => L.glyphs?.length ?? 0;

/** pool, site: pages as pageResult has them → { rows: [{ pno, y, kind, text, now? }], same } */
export function compareReads(pool, site) {
  const rows = []; let same = 0;
  for (const pno of new Set([...pool, ...site].map(P => P.pno))) {
    const was = pool.find(P => P.pno === pno)?.lines ?? [], now = site.find(P => P.pno === pno)?.lines ?? [], here = [];
    const exact = now.filter(sure), known = was.filter(sure);
    for (const L of known) {
      const on = exact.filter(M => near(L, M)), miss = L.glyphs.filter(g => !on.some(M => at(M, g)));
      const row = (kind, M) => here.push({ y: L.baseline, kind, text: L.text, now: M });
      if (miss.length) {
        const M = on.find(M => miss.some(g => other(M, g)));
        if (M) row('CHANGED', M.text);
        else row('LOST', now.filter(M => near(L, M) && M.glyphs.some(g => at(L, g))).map(M => `${markOf(M)} ${M.text}`).join(' | ') || 'nothing');
        continue;
      }
      // the same letters, no more and no fewer, must have the same text; one with more on it is listed below
      const M = on.find(M => letters(M) === letters(L) && L.glyphs.every(g => at(M, g)));
      if (M && M.text !== L.text) row('SPACES', M.text); else same++;
    }
    for (const M of now) {
      if (M.fragOnly) continue;
      const mark = markOf(M);
      if (mark !== '=') here.push({ y: M.baseline ?? M.top, kind: mark, text: M.text });
      else if (!M.glyphs.every(g => known.some(L => near(M, L) && at(L, g)))) here.push({ y: M.baseline, kind: '=', text: M.text });
    }
    here.sort((a, b) => a.y - b.y);
    rows.push(...here.map(r => ({ pno, ...r })));
  }
  return { rows, same };
}

const isRed = r => /^[A-Z]/.test(r.kind);

/**
 * known: { "p26 y311": "what was seen on the page" } for this document. hashed: a line is kept by its length and a hash, for a
 * document whose text stands nowhere else in this repo.
 * → { text: the kept file, red: rows nobody has looked at, stale: names in `known` that are no such row }
 */
export function siteReport(pool, site, known = {}, { hashed = false } = {}) {
  const { rows, same } = compareReads(pool, site), name = r => `p${r.pno} y${r.y}`;
  const said = t => (hashed && t ? `${t.length} characters, sha256 ${createHash('sha256').update(t).digest('hex').slice(0, 16)}` : t);
  const tally = pages => {
    const n = m => count(pages, L => !L.fragOnly && markOf(L)[0] === m);
    return `${n('=')} lines certified (${count(pages, L => (sure(L) ? letters(L) : 0))} letters), ${n('~')} at a tolerance, ${n('□')} open, ${count(pages, letters)} letters read`;
  };
  const text = [`site  ${tally(site)}`, `pool  ${tally(pool)}`, `${same} lines certified alike`,
    ...rows.map(r => `${name(r)}\t${r.kind}\t${said(r.text)}${r.now === undefined ? '' : `\n\tnow\t${said(r.now)}`}${isRed(r) && known[name(r)] ? `\n\tseen\t${known[name(r)]}` : ''}`)].join('\n') + '\n';
  const reds = rows.filter(isRed);
  return { text, red: reds.filter(r => !known[name(r)]), stale: Object.keys(known).filter(k => !reds.some(r => name(r) === k)) };
}
