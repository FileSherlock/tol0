// sniff.mjs — what a decoded body IS, from its bytes (never from the name
// the e-mail declares), and whether it holds together as that kind of file.
//
// sniff(bytes) → { ext, mime, label }   — magic numbers, then text kinds
// check(path, kind) → { ok, tool, note } — the format's own reader, run on
//   the file: gs for PDF, Pillow (fully decoded, truncation an error) for
//   images, ffmpeg for audio and video, unzip -t for ZIP containers (Office
//   files too), strict UTF-8/ASCII for text. `ok: null` where nothing here
//   can tell. A tolerance-0 read with no damage decodes to the sender's exact
//   bytes, so a failed check there means the BODY is incomplete (pages
//   withheld, a part cut by the production), not that a character is wrong.
import { spawnSync } from 'node:child_process';
import { copyFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const str = (b, i, n) => b.subarray(i, i + n).toString('latin1');
const at = (b, i, ...v) => v.every((x, k) => b[i + k] === x);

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
  if (['jpg', 'png', 'gif', 'bmp', 'tif', 'webp'].includes(ext)) {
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
