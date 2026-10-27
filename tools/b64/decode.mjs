// decode.mjs — from certified reads to files: every base64 body of every
// document, decoded, typed, checked, archived with what is known about it.
//
//   node tools/b64/decode.mjs --run <read run dir> [--run <dir> …] --out <archive dir> [--only EFTA…,EFTA…]
//
// <archive>/<EFTA id>/<NN>-<name>   one file per body; the name the MIME
//                                   headers declared, else <id>-<NN>.<ext>
// <archive>/manifest.json           everything below, per file
// <archive>/index.tsv               the same, one row per file
//
// Per file: the source document and pages, the declared type and name, what
// the bytes are (sniff.mjs), size, sha256, the format's own check, and the
// damage — char ranges of the body that were not read (an unread band, an
// unexplained cluster) as the byte ranges they touch. status:
//   exact       every line of the body certified (fails 0), and the file
//               passes its format's check (or nothing can check it)
//   incomplete  every line certified, yet the check fails: the body itself is
//               cut short — pages withheld, a part the production truncated
//   damaged     some characters were not read; their bytes are wrong and are
//               listed, everything else is exact
// When several run directories read the same page, the page with the fewest
// unread characters wins, so a re-read with another pool only ever improves
// what an earlier run left.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readRecords } from '../bulk/sink.mjs';
import { expandLine } from '../bulk/slim.mjs';
import { findBodies, decodeBody } from './blocks.mjs';
import { sniff, check } from './sniff.mjs';
import { repairStreams, streamsOf } from './repair.mjs';

const argv = process.argv.slice(2);
const runs = [], alts = [], o = { out: null, only: null };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i], next = () => argv[++i];
  if (a === '--run') runs.push(resolve(next()));
  else if (a === '--alt') alts.push(resolve(next()));
  else if (a === '--out') o.out = resolve(next());
  else if (a === '--only') o.only = new Set(next().split(','));
  else { console.error(`unknown arg ${a}`); process.exit(2); }
}
if (!runs.length || !o.out) { console.error('usage: node tools/b64/decode.mjs --run <dir> [--run <dir>] --out <archive dir> [--only ids]'); process.exit(2); }

// ---- every page of every document, the best read of it ----
const score = P => {
  let s = 0;
  for (const L of P.lines ?? []) { if (L.unread) s -= 80; else if (L.g || L.glyphs) s += (L.g ? Array.from(L.g).length : L.glyphs.length) - 20 * (L.fails ?? 0); }
  return s;
};
const docs = new Map();                                  // id → Map(pno → { page, pool })
for (const dir of runs) for (const r of readRecords(dir).values()) {
  if (o.only && !o.only.has(r.id)) continue;
  if (!docs.has(r.id)) docs.set(r.id, new Map());
  const pages = docs.get(r.id);
  for (const P of r.p) {
    const had = pages.get(P.pno);
    if (!had || score(P) > score(had.page)) pages.set(P.pno, { page: P, pool: r.spec.pool ?? r.spec.glyphs.join(',') });
  }
}

// tolerant re-reads (--alt): per document and page, the lines that read
// WHOLE at a tolerance above 0. They never replace a certified line; a line
// the exact read left with an unexplained cluster, or a band it lost, takes
// one as a CANDIDATE, which repair.mjs keeps only if the file's checksums
// verify it (blocks.mjs, repair.mjs).
const alt = new Map();                                    // id → pno → [{ baseline, text }]
for (const dir of alts) for (const r of readRecords(dir).values()) {
  if (o.only && !o.only.has(r.id)) continue;
  if (!alt.has(r.id)) alt.set(r.id, new Map());
  for (const P of r.p) alt.get(r.id).set(P.pno, (P.lines ?? []).filter(L => L.baseline != null && !L.fails && L.text).map(L => ({ baseline: L.baseline, text: L.text })));
}
const altFor = (id, pno, L) => {
  const al = alt.get(id)?.get(pno); if (!al) return null;
  const a = L.unread ? al.find(x => x.baseline >= L.top && x.baseline <= L.top + 24) : al.find(x => Math.abs(x.baseline - L.baseline) <= 1);
  return a?.text ?? null;
};

const manifestPath = join(o.out, 'manifest.json');
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { files: [] };
manifest.files = manifest.files.filter(f => !docs.has(f.source));
mkdirSync(o.out, { recursive: true });
const sha = b => createHash('sha256').update(b).digest('hex');

for (const id of [...docs.keys()].sort()) {
  const pages = docs.get(id);
  // what the body finder needs of a line: its text and certificate — and the
  // glyph pens only where a cluster went unexplained (a 1,099-page read holds
  // 5.8 million glyphs, and every one of them as an array ran a 4 GB heap out)
  const lines = [];
  for (const pno of [...pages.keys()].sort((a, b) => a - b)) {
    for (const S of pages.get(pno).page.lines ?? []) {
      const L = S.fails ? expandLine(S) : S;
      const a = L.fails || L.unread ? altFor(id, pno, L) : null;
      lines.push({ pno, text: L.text, fails: L.fails, failCols: L.failCols, unread: L.unread, fragOnly: L.fragOnly, top: L.top,
        ...(L.fails ? { glyphs: L.glyphs } : {}), ...(a ? { alt: a } : {}) });
    }
  }
  const pools = [...new Set([...pages.values()].map(v => v.pool))];
  const bodies = findBodies(lines);
  const dir = join(o.out, id);
  rmSync(dir, { recursive: true, force: true });
  if (bodies.length) mkdirSync(dir, { recursive: true });
  const used = new Set();
  bodies.forEach((b, k) => {
    let { bytes, damage, stray } = decodeBody(b);
    let kind = sniff(bytes);
    // characters no glyph explained, put back by the file's own checksums
    let repaired = [], openWhy = [];
    const streams = damage.length ? streamsOf(kind.ext, bytes) : [];
    if (streams.length) {
      const r = repairStreams(b.chars, b.damage, streams);
      if (r.fixed.length) {
        b.chars = r.chars;
        b.damage = r.open.map(([c0, n, why]) => [c0, n, why]);
        ({ bytes, damage, stray } = decodeBody(b));
        kind = sniff(bytes);
        repaired = r.fixed;
      }
      openWhy = r.open;
    }
    const NN = String(k + 1).padStart(2, '0');
    // a short base64 value with no MIME part around it is a HEADER's value —
    // a DKIM signature (88 bytes), an Exchange diagnostics blob — not a file:
    // listed, not written
    if (!b.declared.encoding && !b.declared.type && !b.declared.name && bytes.length < 1024 && kind.ext === 'bin') {
      manifest.files.push({ source: id, part: k + 1, file: null, status: 'header-value', kind: kind.label, bytes: bytes.length, sha256: sha(bytes),
        pages: [b.first.pno, b.last.pno], lines: b.lines, note: 'a base64 header value (DKIM signature, Exchange diagnostics …), not an attachment' });
      console.log(`${id} #${NN} header value ${bytes.length} B  p${b.first.pno}  (not a file)`);
      return;
    }
    let name = b.declared.name || `${id}-${NN}.${kind.ext}`;
    if (!/\.[\w]{1,8}$/.test(name)) name += `.${kind.ext}`;
    let file = `${NN}-${name}`;
    while (used.has(file.toLowerCase())) file = file.replace(/(\.[\w]+)?$/, '_$1');
    used.add(file.toLowerCase());
    const path = join(dir, file);
    writeFileSync(path, bytes);
    const c = check(path, kind);
    const damagedBytes = damage.reduce((s, d) => s + d[1], 0);
    const status = damage.length ? 'damaged' : c.ok === false ? 'incomplete' : 'exact';
    manifest.files.push({ source: id, part: k + 1, file: `${id}/${file}`, status,
      declared: b.declared, kind: kind.label, ext: kind.ext, bytes: bytes.length, sha256: sha(bytes),
      pages: [b.first.pno, b.last.pno], lines: b.lines, width: b.width, end: b.end, padded: !!b.padded, stray,
      check: c, damage: damage.length ? { ranges: damage.length, bytes: damagedBytes, first: damage.slice(0, 20),
        ...(openWhy.length ? { unrepaired: [...new Set(openWhy.map(o => o[o.length - 1]))] } : {}) } : null,
      ...(repaired.length ? { repaired: { ranges: repaired.length, how: [...new Set(repaired.map(r => r[2].replace(/ of \d+$/, '')))] } } : {}), pools });
    console.log(`${id} #${NN} ${status.padEnd(10)} ${kind.label.padEnd(18)} ${String(bytes.length).padStart(9)} B  p${b.first.pno}-${b.last.pno}  ${b.declared.name ?? ''}` +
      (repaired.length ? `  (${repaired.length} ranges repaired by checksum)` : '') +
      (damage.length ? `  [${damage.length} damaged ranges, ${damagedBytes} B]` : '') + (c.ok === false ? `  check: ${c.note}` : ''));
  });
  if (!bodies.length) console.log(`${id}: no base64 body in the read (${lines.length} lines over ${pages.size} pages)`);
}

// the same bytes under several documents: one file, several sources
const bySha = new Map();
for (const f of manifest.files) { if (!f.file) continue; if (!bySha.has(f.sha256)) bySha.set(f.sha256, []); bySha.get(f.sha256).push(f.file); }
for (const f of manifest.files) { if (!f.file) continue; const same = bySha.get(f.sha256).filter(x => x !== f.file); if (same.length) f.sameAs = same; else delete f.sameAs; }
manifest.files.sort((a, b) => a.source.localeCompare(b.source) || a.part - b.part);
manifest.updated = new Date().toISOString();
manifest.about = 'Attachments and message bodies printed as base64 in e-mails, read at tolerance 0 by tol0 and decoded (tools/b64/). status: exact | incomplete (every character certified, the file itself cut short) | damaged (byte ranges listed were not read).';
writeFileSync(manifestPath, JSON.stringify(manifest, null, 1));
const cols = ['file', 'status', 'kind', 'bytes', 'sha256', 'source', 'pages', 'declared_name', 'declared_type', 'check', 'damaged_bytes', 'same_as'];
writeFileSync(join(o.out, 'index.tsv'), [cols.join('\t'), ...manifest.files.filter(f => f.file).map(f => [f.file, f.status, f.kind, f.bytes, f.sha256, f.source, f.pages.join('-'),
  f.declared.name ?? '', f.declared.type ?? '', f.check?.ok === null ? '' : `${f.check.ok ? 'ok' : 'FAIL'} ${f.check.tool}: ${f.check.note}`, f.damage?.bytes ?? 0, (f.sameAs ?? []).join(' ')]
  .map(v => String(v).replace(/[\t\n]/g, ' ')).join('\t'))].join('\n') + '\n');
// README.md: what is here, what each status means, one row per source document
{
  const byDoc = new Map();
  for (const f of manifest.files) if (f.file) { if (!byDoc.has(f.source)) byDoc.set(f.source, []); byDoc.get(f.source).push(f); }
  const n = manifest.files.filter(f => f.file), mb = n.reduce((t, f) => t + f.bytes, 0) / 1048576;
  const count = s => n.filter(f => f.status === s).length;
  const esc = t => String(t).replace(/\|/g, '\\|');
  const md = [
    '# Base64 attachments, decoded',
    '',
    `${n.length} files, ${mb.toFixed(1)} MB, from ${byDoc.size} documents — ${count('exact')} exact, ${count('incomplete')} incomplete, ${count('damaged')} damaged. ` +
      `Generated ${manifest.updated.slice(0, 10)} by \`tools/b64/decode.mjs\` (tol0); this file is rewritten on every run.`,
    '',
    'Every file here was printed in an e-mail as base64 text, read from the page images at tolerance 0 (each glyph matched byte-exactly ' +
      'against the producer\'s rasterizer), and decoded. The type is sniffed from the bytes, never taken from the name in the e-mail, ' +
      'and checked with the format\'s own reader (Ghostscript, Pillow, ffmpeg, unzip).',
    '',
    '| status | meaning |', '|---|---|',
    '| exact | every line of the base64 certified; the file is the sender\'s, byte for byte |',
    '| incomplete | every line certified, yet the format check fails: the printout itself is cut short |',
    '| damaged | some characters could not be read; `manifest.json` lists the affected byte ranges (`damage`), everything else is exact |',
    '',
    'Characters a read could not certify are put back only when a checksum inside the file proves exactly one candidate ' +
      '(zlib in PDF streams, ZIP/Office CRC-32, PNG CRC-32); such files say `repaired` in the manifest.',
    'Base64 *header values* (DKIM signatures, Exchange diagnostics) are listed in `manifest.json` with status `header-value` and not written.',
    '',
    '| source document | files |', '|---|---|',
    ...[...byDoc].map(([doc, fs]) => `| ${doc} | ${fs.map(f => `\`${esc(f.file.split('/').pop())}\` — ${esc(f.kind)}, ${f.bytes.toLocaleString('en')} B, **${f.status}**`).join('<br>')} |`),
    '',
  ];
  writeFileSync(join(o.out, 'README.md'), md.join('\n'));
}
const st = {}; for (const f of manifest.files) st[f.status] = (st[f.status] || 0) + 1;
const written = manifest.files.filter(f => f.file);
console.log(`\n${written.length} files, ${(written.reduce((n, f) => n + f.bytes, 0) / 1048576).toFixed(1)} MB (${Object.entries(st).map(([k, v]) => `${v} ${k}`).join(', ')}) → ${o.out}`);
