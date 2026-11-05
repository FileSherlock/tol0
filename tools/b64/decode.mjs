// decode.mjs — from certified reads to files: every base64 body of every
// document, decoded, typed, checked, archived with what is known about it.
//
//   node tools/b64/decode.mjs --run <read run dir> [--run <dir> …] [--alt <dir>] [--pdf <dir> …]
//                             [--plan <plan.json> …] --out <archive dir> [--only EFTA…,EFTA…]
//
// --pdf: where the source PDFs are (<dir>/<id>.pdf or <dir>/*/<id>.pdf); --plan:
// a read plan, which names each document's path. With them, wide glyphs and
// lost characters are first read again exactly on the page itself
// (glyphcheck.mjs); without, only the checksums settle them.
//
// <archive>/<EFTA id>/<NN>-<name>   one file per body; the name the MIME
//                                   headers declared, else <id>-<NN>.<ext>
// <archive>/manifest.json           everything below, per file
// <archive>/index.tsv               the same, one row per file
//
// Per file: the source document and pages, the declared type and name, what
// the bytes are (sniff.mjs), size, sha256, the format's own check, and the
// damage — char ranges of the body that were not read (an unread band, an
// unexplained cluster) as the byte ranges they touch. status (blocks.mjs
// verdict):
//   exact       every character certified — read at tolerance 0, or put back
//               on proof (read again exactly on the page: glyphcheck.mjs; one
//               candidate passing a checksum: repair.mjs) — and the file is
//               known to be whole: its format's reader accepts it, or both
//               ends of the body are proven
//   incomplete  every line certified, yet the body itself is cut short — a
//               reader refuses it, it holds less than its declared size, it is
//               a fragment, its last group is not whole
//   unproven    every character certified, and nothing says whether that is
//               the whole file: no reader for it, an end nothing marks
//   damaged     some characters were not read; their bytes are wrong and are
//               listed, everything else is exact
// Listed and not written, because they are not files:
//   header-value  a short base64 value of a mail header (DKIM, Exchange)
//   form-data     a web form's hidden field (VIEWSTATE, EVENTVALIDATION)
// A file holding more base64 (an image in an element of an XML form, a data:
// URI in an HTML mail) gives files of its own, `parent` naming the file and
// `inner` its place, typed and judged by the same rules.
// When several run directories read the same page, the page with the fewest
// unread characters wins, so a re-read with another pool only ever improves
// what an earlier run left.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readRecords } from '../bulk/sink.mjs';
import { expandLine } from '../bulk/slim.mjs';
import { findBodies, decodeBody, cleanName, textLines, verdict } from './blocks.mjs';
import { sniff, check, infoPath } from './sniff.mjs';
import { repairStreams, streamsOf } from './repair.mjs';
import { rereadBody } from './glyphcheck.mjs';

const argv = process.argv.slice(2);
const runs = [], alts = [], pdfDirs = [], planned = new Map(), o = { out: null, only: null };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i], next = () => argv[++i];
  if (a === '--run') runs.push(resolve(next()));
  else if (a === '--alt') alts.push(resolve(next()));
  else if (a === '--pdf') pdfDirs.push(resolve(next()));
  else if (a === '--plan') for (const d of JSON.parse(readFileSync(resolve(next()), 'utf8'))) planned.set(d.id, d.path);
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
  for (const P of r.p) alt.get(r.id).set(P.pno, (P.lines ?? []).filter(L => L.baseline != null && !L.fails && L.text)
    .map(L => ({ pno: P.pno, baseline: L.baseline, phy: L.phy, font: L.font, text: L.text, ...(L.g !== undefined ? { g: L.g, p: L.p } : { glyphs: L.glyphs }) })));
}
// the tolerant line in place of a damaged one — with its pens, so that its
// characters can be read again exactly (glyphcheck.mjs)
const altFor = (id, pno, L) => {
  const al = alt.get(id)?.get(pno); if (!al) return null;
  const a = L.unread ? al.find(x => x.baseline >= L.top && x.baseline <= L.top + 24) : al.find(x => Math.abs(x.baseline - L.baseline) <= 1);
  return a ?? null;
};

const pdfOf = id => {
  if (planned.has(id)) return planned.get(id);
  for (const d of pdfDirs) {
    if (existsSync(join(d, `${id}.pdf`))) return join(d, `${id}.pdf`);
    for (const e of readdirSync(d, { withFileTypes: true })) if (e.isDirectory() && existsSync(join(d, e.name, `${id}.pdf`))) return join(d, e.name, `${id}.pdf`);
  }
  return null;
};

const manifestPath = join(o.out, 'manifest.json');
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { files: [] };
manifest.files = manifest.files.filter(f => !docs.has(f.source));
mkdirSync(o.out, { recursive: true });
const sha = b => createHash('sha256').update(b).digest('hex');
const tally = rs => { const t = {}; for (const [, from, to, kind] of rs) { const x = kind === 'tolerant' ? 'tolerant line' : `${kind === 'lost' ? '?' : from}→${to}`; t[x] = (t[x] ?? 0) + 1; } return t; };

// the streams of the file inside a body, in the body's bytes
function streamsAt(ext, bytes, off) {
  if (!off) return streamsOf(ext, bytes);
  return streamsOf(ext, bytes.subarray(off)).map(st => ({ ...st, start: st.start + off, end: st.end + off }));
}

// what a file carries beyond what its reader looks at: the end of an HTML page
const formatEnd = (ext, bytes) => {
  const tail = bytes.subarray(Math.max(0, bytes.length - 64)).toString('latin1');
  return ext === 'html' ? /<\/html>\s*$/i.test(tail) : ext === 'rtf' ? /\}[\s\0]*$/.test(tail) : false;
};
const CAN_HOLD_MORE = new Set(['txt', 'html', 'xml', 'svg', 'eml', 'ics', 'vcf']);

// one body → one row of the manifest, and its file; a file that holds more
// base64 gives the inner bodies their own rows the same way
function emit(id, b, x) {
  let { bytes, damage, stray } = decodeBody(b);
  // an attachment wrapped in a form's own header: the file is what follows it
  let wrap = infoPath(bytes), off = wrap?.offset ?? 0;
  let kind = sniff(bytes.subarray(off));
  // characters no glyph explained, and wide glyphs (read, certified, and
  // wrong), put back by the file's own checksums
  let repaired = [], openWhy = [], chose = {};
  if (damage.length || b.suspects.length) {
    const r = repairStreams(b.chars, b.damage, streamsAt(kind.ext, bytes, off), b.suspects);
    b.chars = r.chars;
    b.damage = r.open.map(([c0, n, why]) => [c0, n, why]).sort((p, q) => p[0] - q[0]);
    ({ bytes, damage, stray } = decodeBody(b));
    wrap = infoPath(bytes); off = wrap?.offset ?? 0;
    kind = sniff(bytes.subarray(off));
    repaired = r.fixed; openWhy = r.open; chose = r.chose;
  }
  const wideSettled = b.suspects.length - openWhy.filter(o => /a wider glyph/.test(o[2])).length;
  // every check the file carries, whether a site pointed at it or not: a
  // stream that fails outside the listed damage holds a misread nothing found
  const checked = streamsAt(kind.ext, bytes, off);
  const failing = checked.filter(st => !damage.some(([b0, n]) => b0 < st.end && b0 + n > st.start) && !st.ok(bytes.subarray(st.start, st.end)));
  for (const st of failing) damage.push([st.start, st.end - st.start, `${st.what}: fails, though no read pointed here`]);
  const NN = x.NN;
  const pages = x.pages ?? [b.first.pno, b.last.pno];
  const place = { source: id, part: x.part, ...(x.inner ? { inner: x.inner, parent: x.parent } : {}) };
  // a web form's hidden field: the page's own state, not an attachment
  const form = b.declared.form ?? (kind.ext === 'viewstate' ? 'ASP.NET state' : null);
  if (form) {
    manifest.files.push({ ...place, file: null, status: 'form-data', field: form, kind: kind.label, bytes: bytes.length, sha256: sha(bytes),
      pages, lines: b.lines, closed: b.closed, note: 'a web form\'s hidden field, not an attachment' });
    console.log(`${id} #${NN} form data  ${form}  ${bytes.length} B  p${pages[0]}-${pages[1]}  (not a file)`);
    return;
  }
  // a short base64 value that no MIME part or marker opens is a HEADER's value —
  // a DKIM signature (88 bytes), an Exchange diagnostics blob — not a file:
  // listed, not written. (A Content-Type some way above it, with text in
  // between, declares something else.)
  if (!b.opened && !b.declared.name && !wrap && bytes.length < 1024 && kind.ext === 'bin') {
    manifest.files.push({ ...place, file: null, status: 'header-value', kind: kind.label, bytes: bytes.length, sha256: sha(bytes),
      pages, lines: b.lines, note: 'a base64 header value (DKIM signature, Exchange diagnostics …), not an attachment' });
    console.log(`${id} #${NN} header value ${bytes.length} B  p${pages[0]}  (not a file)`);
    return;
  }
  const file = wrap ? bytes.subarray(off, Math.min(bytes.length, off + wrap.size)) : bytes;
  const surplus = wrap ? Math.max(0, bytes.length - off - wrap.size) : 0;
  const element = b.declared.element ? b.declared.element.replace(/[^\w.-]+/g, '-') : null;
  let name = (wrap?.name && cleanName(wrap.name)) || b.declared.name || `${x.inner && element ? element : `${id}-${NN}`}.${kind.ext}`;
  if (!/\.[\w]{1,8}$/.test(name)) name += `.${kind.ext}`;
  let saved = `${NN}-${name}`;
  while (x.used.has(saved.toLowerCase())) saved = saved.replace(/(\.[\w]+)?$/, '_$1');
  x.used.add(saved.toLowerCase());
  const path = join(x.dir, saved);
  writeFileSync(path, file);
  const c = check(path, kind);
  const damagedBytes = damage.reduce((s, d) => s + d[1], 0);
  const v = verdict({ b, kind, c, damaged: damage.length > 0 || !!x.parentDamaged, bytes: file.length, wrap, surplus, formatEnd: formatEnd(kind.ext, file) });
  const rel = `${id}/${saved}`;
  manifest.files.push({ ...place, file: rel, status: v.status, why: v.why, proof: { start: v.start, end: v.end },
    declared: { ...b.declared, ...(wrap ? { name: wrap.name, bytes: wrap.size, container: 'InfoPath attachment' } : {}) }, kind: kind.label, ext: kind.ext, ...(kind.encrypted ? { encrypted: true } : {}),
    bytes: file.length, sha256: sha(file), ...(surplus ? { surplus } : {}),
    pages, lines: b.lines, width: b.width, ...(b.softWrapped ? { softWrapped: true } : {}), end: b.end, padded: !!b.padded, stray,
    check: c, ...(checked.length ? { streams: { checked: checked.length, failing: failing.length, kinds: [...new Set(checked.map(st => st.what))] } } : {}),
    damage: damage.length ? { ranges: damage.length, bytes: damagedBytes, first: damage.slice(0, 20).map(([b0, n, why]) => [b0 - off, n, why]),
      ...(openWhy.length ? { unrepaired: [...new Set(openWhy.map(o => o[o.length - 1]))] } : {}) } : null,
    ...(repaired.length ? { repaired: { ranges: repaired.length, how: [...new Set(repaired.map(r => r[2].replace(/ of \d+$/, '')))] } } : {}),
    ...(x.reread.length ? { reread: { wide: x.reread.filter(r => r[3] === 'wide').length, lost: x.reread.filter(r => r[3] === 'lost').length,
      tolerantLines: x.reread.filter(r => r[3] === 'tolerant').length,
      how: 'read again on the page at tolerance 0 (glyphcheck.mjs): the one candidate whose raster matches exactly', changes: tally(x.reread) } } : {}),
    ...(b.suspects.length ? { wide: { glyphs: b.suspects.length, settled: wideSettled, chose } } : {}), pools: x.pools });
  const shownName = wrap?.name ?? b.declared.name ?? '';
  console.log(`${id} #${NN} ${v.status.padEnd(10)} ${kind.label.padEnd(18)} ${String(file.length).padStart(9)} B  p${pages[0]}-${pages[1]}  ${shownName}` +
    (wrap && file.length !== wrap.size ? `  (${wrap.size} declared)` : '') +
    (x.reread.length ? `  (${x.reread.length} read again exactly: ${Object.entries(tally(x.reread)).map(([t, n]) => `${t} ${n}`).join(', ')})` : '') +
    (repaired.length ? `  (${repaired.length} ranges repaired by checksum)` : '') +
    (b.suspects.length ? `  (${wideSettled}/${b.suspects.length} wide glyphs settled: ${Object.entries(chose).map(([t, h]) => Object.entries(h).map(([d, n]) => `${t}→${d} ${n}`).join(', ')).join(', ')})` : '') +
    (damage.length ? `  [${damage.length} damaged ranges, ${damagedBytes} B]` : '') + (c.ok === false ? `  check: ${c.note}` : ''));
  // more base64 in what it turned out to hold
  if (CAN_HOLD_MORE.has(kind.ext) && x.depth < 3) {
    // inside a file nothing is certified but the file: only what a marker opens, or long enough not to be a name
    const inner = findBodies(textLines(file, pages[0])).filter(q => q.opened?.startsWith('marker') || q.chars.length >= 256);
    inner.forEach((q, j) => emit(id, q, { ...x, NN: `${NN}.${j + 1}`, inner: x.inner ? `${x.inner}.${j + 1}` : `${j + 1}`, parent: rel, pages, reread: [], depth: x.depth + 1, parentDamaged: v.status === 'damaged' }));
  }
}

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
      // a certified line keeps its pens in slim form (g + p): what wideGlyphs reads
      lines.push({ pno, text: L.text, fails: L.fails, failCols: L.failCols, unread: L.unread, fragOnly: L.fragOnly, top: L.top, baseline: L.baseline, phy: L.phy, font: L.font,
        ...(L.fails ? { glyphs: L.glyphs } : S.g !== undefined ? { g: S.g, p: S.p } : {}), ...(a ? { alt: a.text, altLine: a } : {}) });
    }
  }
  const pools = [...new Set([...pages.values()].map(v => v.pool))];
  const bodies = findBodies(lines);
  // what the page itself settles: wide glyphs and lost characters read again, exactly
  const pdf = bodies.some(b => b.suspects.length || b.damage.some(d => d[5])) ? pdfOf(id) : null;
  const reread = [];
  for (const b of bodies) reread.push(pdf ? await rereadBody(pdf, b) : []);
  const dir = join(o.out, id);
  rmSync(dir, { recursive: true, force: true });
  if (bodies.length) mkdirSync(dir, { recursive: true });
  const used = new Set();
  for (const [k, b] of bodies.entries()) emit(id, b, { part: k + 1, NN: String(k + 1).padStart(2, '0'), pools, reread: reread[k], dir, used, depth: 0 });
  if (bodies.length && !readdirSync(dir).length) rmdirSync(dir);       // nothing but values listed in the manifest
  if (!bodies.length) console.log(`${id}: no base64 body in the read (${lines.length} lines over ${pages.size} pages)`);
}

// the same bytes under several documents: one file, several sources
const bySha = new Map();
for (const f of manifest.files) { if (!f.file) continue; if (!bySha.has(f.sha256)) bySha.set(f.sha256, []); bySha.get(f.sha256).push(f.file); }
for (const f of manifest.files) { if (!f.file) continue; const same = bySha.get(f.sha256).filter(x => x !== f.file); if (same.length) f.sameAs = same; else delete f.sameAs; }
manifest.files.sort((a, b) => a.source.localeCompare(b.source) || a.part - b.part || String(a.inner ?? '').localeCompare(String(b.inner ?? ''), 'en', { numeric: true }));
manifest.updated = new Date().toISOString();
manifest.about = 'Attachments and message bodies printed as base64 in e-mails and forms, read at tolerance 0 by tol0 and decoded (tools/b64/). status: exact (certified and known to be whole) | incomplete (every character certified, the file itself cut short) | unproven (every character certified, nothing says whether that is the whole file) | damaged (byte ranges listed were not read) | header-value, form-data (listed, not files).';
writeFileSync(manifestPath, JSON.stringify(manifest, null, 1));
const cols = ['file', 'status', 'kind', 'bytes', 'sha256', 'source', 'pages', 'declared_name', 'declared_type', 'check', 'damaged_bytes', 'same_as', 'parent', 'why'];
writeFileSync(join(o.out, 'index.tsv'), [cols.join('\t'), ...manifest.files.filter(f => f.file).map(f => [f.file, f.status, f.kind, f.bytes, f.sha256, f.source, f.pages.join('-'),
  f.declared.name ?? '', f.declared.type ?? '', f.check?.ok === null ? '' : `${f.check.ok ? 'ok' : 'FAIL'} ${f.check.tool}: ${f.check.note}`, f.damage?.bytes ?? 0, (f.sameAs ?? []).join(' '), f.parent ?? '', f.why ?? '']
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
    `${n.length} files, ${mb.toFixed(1)} MB, from ${byDoc.size} documents — ${count('exact')} exact, ${count('incomplete')} incomplete, ${count('unproven')} unproven, ${count('damaged')} damaged. ` +
      `Generated ${manifest.updated.slice(0, 10)} by \`tools/b64/decode.mjs\` (tol0); this file is rewritten on every run.`,
    '',
    'Every file here was printed in an e-mail as base64 text, read from the page images at tolerance 0 (each glyph matched byte-exactly ' +
      'against the producer\'s rasterizer), and decoded. The type is sniffed from the bytes, never taken from the name in the e-mail, ' +
      'and checked with the format\'s own reader (Ghostscript, Pillow, ffmpeg, unzip).',
    '',
    '| status | meaning |', '|---|---|',
    '| exact | every character of the base64 certified — read at tolerance 0, or put back on proof (below) — and the file is known to be whole: its format\'s reader accepts it and every check it carries passes, or both ends of the body are proven (a marker, MIME headers, the magic number; padding, a closing marker, a MIME boundary, a short last line, a declared size). The file is the sender\'s, byte for byte |',
    '| incomplete | every line certified, yet the printout itself is cut short: the format check fails, it holds less than its declared size, it is a fragment, or its last base64 group is not whole |',
    '| unproven | every character certified, but no reader can check the kind and nothing shows where the body starts or ends: `why` in the manifest says which. It may be whole, it may not |',
    '| damaged | some characters could not be read; `manifest.json` lists the affected byte ranges (`damage`), everything else is exact |',
    '',
    'Characters a read could not certify are put back two ways, and only on proof. **Read again**: the candidate glyph is placed on the ' +
      'page where the character stands and must match it exactly, pixel for pixel — this catches the reader taking an `I` for the ' +
      '`L` it is part of (its pen step gives it away) and characters lost at unexplained ink (`reread` in the manifest). ' +
      '**Checksum**: exactly one candidate makes a check inside the file pass — zlib in PDF streams, ZIP/Office CRC-32, PNG CRC-32 ' +
      '(`repaired`). A CCITT G4 page has no checksum; it only confirms, since a wrong character can still decode to a valid page.',
    'Every check a file carries is run on the result, whether a repair touched it or not (`streams` in the manifest): an exact PDF ' +
      'or Office file has every stream verified.',
    'Base64 *header values* (DKIM signatures, Exchange diagnostics) and web forms\' hidden fields (VIEWSTATE, EVENTVALIDATION) are listed in `manifest.json` with status `header-value` and `form-data` and not written. ' +
      'A file holding more base64 gives files of its own (`NN.M-…`, `parent` in the manifest). A CMS EnvelopedData file is exact as an envelope and is marked `encrypted`: its content cannot be read without the key.',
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
