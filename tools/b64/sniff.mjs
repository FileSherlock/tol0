// Identify the file type from the decoded bytes and check whether the file meets
// that format's requirements. A name in a mail header can be misleading.
//
// sniff(bytes) → { ext, mime, label, encrypted? }   — magic numbers, then text kinds
// check(path, kind) → { ok, tool, note } — the format's own reader, run on
//   the file: gs for PDF, Pillow (fully decoded, truncation an error) for
//   images, ffmpeg for audio and video, unzip -t for ZIP containers (Office
//   files too), the nesting of its lengths for DER. Text has no reader here:
//   `tool: 'text'` says nothing refuses it, not that it is whole. `ok: null`
//   where nothing here can tell. A tolerance-0 read with no damage decodes to
//   the sender's exact bytes, so a failed check there means the BODY is
//   incomplete (pages withheld, a part cut by the production), not that a
//   character is wrong.
//
// infoPath(bytes) → { offset, size, name } — an attachment in an InfoPath form:
//   4-byte signature, then u32 header size, version, reserved, file size, name
//   length in UTF-16 characters, the name, the file.
import { spawnSync } from 'node:child_process';
import { copyFileSync, readFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const str = (b, i, n) => b.subarray(i, i + n).toString('latin1');
const at = (b, i, ...v) => v.every((x, k) => b[i + k] === x);

export function infoPath(b) {
  if (b.length < 24 || !at(b, 0, 0xC7, 0x49, 0x46, 0x41)) return null;
  const headerSize = b.readUInt32LE(4), size = b.readUInt32LE(16), chars = b.readUInt32LE(20);
  if (headerSize !== 20 || chars > 4096 || 24 + 2 * chars > b.length) return null;
  return { offset: 24 + 2 * chars, size, name: b.subarray(24, 24 + 2 * chars).toString('utf16le').replace(/\0+$/, '') };
}

// ---- DER: tag, length, value, nested ----
const CMS = { 1: ['Data', false], 2: ['SignedData', false], 3: ['EnvelopedData', true], 5: ['DigestedData', false], 6: ['EncryptedData', true] };

/** a tag and length at i → { len (null: indefinite), value } or null */
function tlv(b, i) {
  if (i + 2 > b.length || (b[i] & 0x1F) === 0x1F) return null;            // no multi-byte tags in anything read here
  const first = b[i + 1];
  if (first < 0x80) return { len: first, value: i + 2 };
  if (first === 0x80) return { len: null, value: i + 2 };
  const n = first & 0x7F;
  if (n > 4 || i + 2 + n > b.length) return null;
  let len = 0;
  for (let k = 0; k < n; k++) len = len * 256 + b[i + 2 + k];
  return { len, value: i + 2 + n };
}

/** the outer object: what it says it is, and how long it says it is */
export function derInfo(b) {
  if (b.length < 16 || b[0] !== 0x30) return null;
  const outer = tlv(b, 0);
  if (!outer) return null;
  const child = tlv(b, outer.value);
  if (!child || child.len === null) return null;
  const total = outer.len === null ? null : outer.value + outer.len;
  if (b[outer.value] === 0x06 && child.len >= 3 && child.len <= 20) {
    const oid = b.subarray(child.value, child.value + child.len);
    const pkcs7 = Buffer.from([0x2A, 0x86, 0x48, 0x86, 0xF7, 0x0D, 0x01, 0x07]);        // 1.2.840.113549.1.7
    if (oid.length === 9 && oid.subarray(0, 8).equals(pkcs7) && CMS[oid[8]]) {
      const [name, encrypted] = CMS[oid[8]];
      return { total, cms: name, encrypted };
    }
  }
  // no name: a SEQUENCE of a SEQUENCE (a certificate, a key) only if its length is the whole file
  return b[outer.value] === 0x30 && total === b.length ? { total, cms: null, encrypted: false } : null;
}

/** every length inside the object nests: → null, or what is wrong and where */
function derWalk(b, start, end, depth = 0) {
  let i = start;
  while (i < end) {
    if (b[i] === 0 && b[i + 1] === 0) return i + 2 === end || depth ? { eoc: i + 2 } : `stray end-of-contents at ${i}`;     // BER's end of an indefinite length
    const h = tlv(b, i);
    if (!h) return `no length at byte ${i}`;
    const stop = h.len === null ? end : h.value + h.len;
    if (stop > end) return `an object at byte ${i} runs past its parent`;
    if ((b[i] & 0x20) && depth < 40) {
      const r = derWalk(b, h.value, stop, depth + 1);
      if (typeof r === 'string') return r;
      if (h.len === null) { if (!r?.eoc) return `an open object at byte ${i} never ends`; i = r.eoc; continue; }
    } else if (h.len === null) return `an open primitive at byte ${i}`;
    i = stop;
  }
  return null;
}

export function textShare(bytes, limit = 4096) {
  const n = Math.min(bytes.length, limit);
  let good = 0;
  for (let i = 0; i < n;) {
    const c = bytes[i];
    if (c === 9 || c === 10 || c === 12 || c === 13 || (c >= 32 && c < 127)) { good++; i++; continue; }
    const len = c >= 0xC2 && c <= 0xDF ? 2 : c >= 0xE0 && c <= 0xEF ? 3 : c >= 0xF0 && c <= 0xF4 ? 4 : 0;
    let ok = len > 0 && i + len <= bytes.length;
    for (let k = 1; ok && k < len; k++) ok = bytes[i + k] >= 0x80 && bytes[i + k] <= 0xBF;
    if (ok) { good += Math.min(len, n - i); i += len; } else i++;
  }
  return n ? good / n : 0;
}

// An MPEG audio stream with no ID3 tag: a frame header at 0 AND another one
// exactly a frame later. A lone 0xFFEx pair is 1 in 2,000 of random bytes —
// a JPEG fragment that happened to start with one was called MP3 once.
function mpegFrames(b) {
  const BR = { 1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
  const SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
  const frameLen = o => {
    if (o + 4 > b.length || b[o] !== 0xFF || (b[o + 1] & 0xE0) !== 0xE0) return 0;
    const ver = (b[o + 1] >> 3) & 3, layer = (b[o + 1] >> 1) & 3, bri = b[o + 2] >> 4, sri = (b[o + 2] >> 2) & 3, pad = (b[o + 2] >> 1) & 1;
    if (ver === 1 || layer !== 1 || bri === 0 || bri === 15 || sri === 3) return 0;      // Layer III only
    const kbps = (ver === 3 ? BR[1] : BR[2])[bri], sr = SR[ver][sri];
    return Math.floor((ver === 3 ? 144 : 72) * kbps * 1000 / sr) + pad;
  };
  const n = frameLen(0);
  return n > 0 && frameLen(n) > 0;
}

export function sniff(b) {
  const t = (ext, mime, label) => ({ ext, mime, label });
  if (str(b, 0, 4) === '%PDF') return t('pdf', 'application/pdf', 'PDF');
  if (str(b, 0, 5) === '{\\rtf') return t('rtf', 'application/rtf', 'RTF document');
  if (at(b, 0, 0xD0, 0xCF, 0x11, 0xE0)) return t('doc', 'application/msword', 'Office document (legacy)');
  if (at(b, 0, 0x89, 0x50, 0x4E, 0x47)) return t('png', 'image/png', 'PNG image');
  if (at(b, 0, 0xFF, 0xD8, 0xFF)) return t('jpg', 'image/jpeg', 'JPEG image');
  if (str(b, 0, 4) === 'GIF8') return t('gif', 'image/gif', 'GIF image');
  if (str(b, 0, 2) === 'BM' && b.length > 26) return t('bmp', 'image/bmp', 'BMP image');
  if (at(b, 0, 0x49, 0x49, 0x2A, 0x00) || at(b, 0, 0x4D, 0x4D, 0x00, 0x2A)) return t('tif', 'image/tiff', 'TIFF image');
  if (str(b, 0, 4) === 'RIFF') {
    const k = str(b, 8, 4);
    if (k === 'WEBP') return t('webp', 'image/webp', 'WebP image');
    if (k === 'WAVE') return t('wav', 'audio/wav', 'WAV audio');
    if (k === 'AVI ') return t('avi', 'video/x-msvideo', 'AVI video');
    return t('riff', 'application/octet-stream', 'RIFF file');
  }
  if (str(b, 4, 4) === 'ftyp') {
    const brand = str(b, 8, 4);
    if (brand.startsWith('M4A')) return t('m4a', 'audio/mp4', 'M4A audio');
    if (brand.startsWith('M4B')) return t('m4b', 'audio/mp4', 'M4B audiobook');
    if (brand.startsWith('qt')) return t('mov', 'video/quicktime', 'QuickTime video');
    if (brand.startsWith('hei') || brand === 'mif1') return t('heic', 'image/heic', 'HEIC image');
    return t('mp4', 'video/mp4', 'MP4 video');
  }
  if (str(b, 0, 3) === 'ID3' || mpegFrames(b)) return t('mp3', 'audio/mpeg', 'MP3 audio');
  if (str(b, 0, 4) === 'OggS') return t('ogg', 'audio/ogg', 'Ogg audio');
  if (str(b, 0, 4) === 'fLaC') return t('flac', 'audio/flac', 'FLAC audio');
  if (str(b, 0, 4) === '#!AM') return t('amr', 'audio/amr', 'AMR audio');
  if (str(b, 0, 2) === 'PK') {
    const head = str(b, 0, 4096);
    if (head.includes('word/')) return t('docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Word document');
    if (head.includes('xl/')) return t('xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Excel spreadsheet');
    if (head.includes('ppt/')) return t('pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'PowerPoint');
    return t('zip', 'application/zip', 'ZIP archive');
  }
  if (at(b, 0, 0x1F, 0x8B)) return t('gz', 'application/gzip', 'gzip');
  if (str(b, 0, 4) === 'Rar!') return t('rar', 'application/vnd.rar', 'RAR archive');
  if (at(b, 0, 0x37, 0x7A, 0xBC, 0xAF)) return t('7z', 'application/x-7z-compressed', '7-Zip archive');
  const der = derInfo(b);
  if (der) {
    const k = der.cms ? t('p7m', 'application/pkcs7-mime', `CMS ${der.cms}${der.encrypted ? ', encrypted' : ''}`) : t('der', 'application/x-x509-ca-cert', 'DER data');
    return der.encrypted ? { ...k, encrypted: true } : k;
  }
  if (at(b, 0, 0xFF, 0x01)) return t('viewstate', 'application/octet-stream', 'ASP.NET form state');
  if (textShare(b) > 0.9) {
    const head = str(b, 0, 1024).trimStart().toLowerCase();
    if (head.startsWith('<?xml')) return head.includes('<svg') ? t('svg', 'image/svg+xml', 'SVG image') : t('xml', 'application/xml', 'XML');
    if (head.startsWith('<svg')) return t('svg', 'image/svg+xml', 'SVG image');
    if (/^(<!doctype html|<html|<head|<body|<div|<p[\s>]|<table|<meta|<style|<!--)/.test(head) || /<html[\s>]/.test(head)) return t('html', 'text/html', 'HTML');
    if (head.startsWith('begin:vcalendar')) return t('ics', 'text/calendar', 'calendar invitation');
    if (head.startsWith('begin:vcard')) return t('vcf', 'text/vcard', 'vCard');
    if (/^(from|received|return-path|mime-version|date|subject|delivered-to|x-[\w-]+):/.test(head)) return t('eml', 'message/rfc822', 'e-mail message');
    return t('txt', 'text/plain', 'text');
  }
  // the middle of a JPEG: entropy-coded scan data, where every 0xFF is
  // stuffed (FF 00) or a restart marker (FF D0–D7) — a body whose printout
  // starts mid-attachment (its first pages, header and all, are not in the
  // document) still says what it is
  let ff = 0, stuffed = 0;
  for (let i = 0; i + 1 < b.length; i++) if (b[i] === 0xFF) { ff++; const n = b[i + 1]; if (n === 0 || (n >= 0xD0 && n <= 0xD7) || n === 0xD9) stuffed++; }
  if (ff >= 8 && stuffed >= 0.97 * ff) return t('jpgpart', 'application/octet-stream', 'JPEG scan data, no header (fragment)');
  return t('bin', 'application/octet-stream', 'unknown bytes');
}

const run = (cmd, args, timeout = 120000) => spawnSync(cmd, args, { encoding: 'utf8', timeout, maxBuffer: 1 << 24 });
const IMG = `
import sys
from PIL import Image, ImageFile
ImageFile.LOAD_TRUNCATED_IMAGES = False
im = Image.open(sys.argv[1]); fmt = im.format; size = im.size; n = getattr(im, 'n_frames', 1)
for k in range(n):
    im.seek(k); im.load()
print(fmt, size[0], size[1], n)
`;

export function check(path, kind) {
  const ext = kind.ext;
  if (ext === 'pdf') {
    // gs runs on a temporary copy: this machine's sandbox profile denies it
    // files under /run/media, where the archive lives ("Permission denied")
    const tmp = join(tmpdir(), `b64check-${process.pid}.pdf`);
    copyFileSync(path, tmp);
    const r = run('gs', ['-q', '-dNOPAUSE', '-dBATCH', '-dSAFER', '-sDEVICE=nullpage', tmp]);
    const err = (r.stdout + r.stderr).split('\n').filter(l => /error|unrecoverable|damaged|repair/i.test(l));
    const info = run('pdfinfo', [tmp]);
    try { unlinkSync(tmp); } catch {}
    const pages = /Pages:\s+(\d+)/.exec(info.stdout)?.[1];
    return { ok: r.status === 0 && !err.length, tool: 'gs', note: [pages ? `${pages} pages` : 'pdfinfo: no page count', ...err.slice(0, 3)].join('; ') };
  }
  if (ext === 'p7m' || ext === 'der') {
    const b = readFileSync(path), d = derInfo(b);
    const what = d?.cms ? `CMS ${d.cms}` : 'DER';
    if (!d || d.total === null) return { ok: null, tool: 'der', note: `${what}: an open outer length says nothing about the end` };
    if (d.total > b.length) return { ok: false, tool: 'der', note: `${what}: outer length says ${d.total} bytes, the body holds ${b.length}` };
    if (d.total < b.length) return { ok: null, tool: 'der', note: `${what}: outer length says ${d.total} bytes, ${b.length - d.total} more follow` };
    const wrong = derWalk(b, 0, b.length);
    return wrong ? { ok: false, tool: 'der', note: `${what}: ${wrong}` } : { ok: true, tool: 'der', note: `${what}: outer length ${d.total} is the whole body, every inner length nests` };
  }
  if (['jpg', 'png', 'gif', 'bmp', 'tif', 'webp'].includes(ext)) {
    // no end-of-image anywhere: cut short, and nothing needs to decode it to say so
    if (ext === 'jpg' && !readFileSync(path).includes(Buffer.from([0xFF, 0xD9]))) return { ok: false, tool: 'jpeg', note: 'no end marker' };
    const r = run('python3', ['-I', '-c', IMG, path]);
    let note = r.status === 0 ? r.stdout.trim() : (r.stderr.trim().split('\n').pop() || 'Pillow failed');
    let ok = r.status === 0;
    if (ok && ext === 'jpg') {                         // libjpeg forgives corrupt entropy data; ffmpeg says so
      const f = run('ffmpeg', ['-v', 'error', '-i', path, '-f', 'null', '-']);
      const warn = f.stderr.split('\n').filter(Boolean);
      if (warn.length) { ok = false; note += `; ffmpeg: ${warn[0]}`; }
    }
    return { ok, tool: 'pillow', note };
  }
  if (['m4a', 'm4b', 'mp3', 'wav', 'ogg', 'flac', 'mp4', 'mov', 'avi', 'amr'].includes(ext)) {
    const f = run('ffmpeg', ['-v', 'error', '-i', path, '-f', 'null', '-'], 300000);
    const warn = f.stderr.split('\n').filter(Boolean);
    const p = run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path]);
    return { ok: f.status === 0 && !warn.length, tool: 'ffmpeg', note: [`${(+p.stdout.trim() || 0).toFixed(1)} s`, ...warn.slice(0, 2)].join('; ') };
  }
  if (['zip', 'docx', 'xlsx', 'pptx'].includes(ext)) {
    const r = run('unzip', ['-tq', path]);
    return { ok: r.status === 0, tool: 'unzip -t', note: (r.stdout + r.stderr).trim().split('\n').pop() };
  }
  if (['txt', 'html', 'xml', 'svg', 'ics', 'vcf', 'eml'].includes(ext)) return { ok: true, tool: 'text', note: '' };
  return { ok: null, tool: null, note: 'no checker for this kind' };
}
