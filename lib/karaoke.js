'use strict';
// ASS uses centiseconds. Take timed Dialogue or else karaoke Comment. Ignore commands, fonts, drawings, attachments and styling.
const MAX_ASS_BYTES = 2 * 1024 * 1024,
  MAX_WORDS = 30000,
  MAX_LINES = 5000;
const tooLarge = () => new RangeError('字幕或对照歌词过大（最多 2 MB、5000 行、30000 个逐字时间）。');
function decodeASS(bytes) {
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
  if (!(bytes instanceof Uint8Array)) throw new TypeError('字幕须为文件字节。');
  if (bytes.byteLength > MAX_ASS_BYTES) throw tooLarge();
  const encoding =
    bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new Error('无法读取字幕编码，请使用 UTF-8 或带 BOM 的 UTF-16 文件。');
  }
}
const normal = text =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
const opening = /^[「『“‘（(【]+$/u,
  closing = /^[」』”’）)】、，,。.!！?？…]+$/u,
  fieldNames = 'layer,start,end,style,name,marginl,marginr,marginv,effect,text'.split(',');
const signedRound = value => Math.sign(value) * Math.round(Math.abs(value));
function clock(text) {
  const match = /^(\d{1,3}):([0-5]\d):([0-5]\d)[.](\d{1,3})$/.exec(text.trim());
  return match
    ? Math.round(100 * (+match[1] * 3600 + +match[2] * 60 + +match[3]) + Number('0.' + match[4]) * 100)
    : NaN;
}
function stamp(value) {
  const cs = Math.max(0, value),
    pair = n => String(n).padStart(2, '0');
  return pair(Math.floor(cs / 6000)) + ':' + pair(Math.floor(cs / 100) % 60) + '.' + pair(cs % 100);
}
/** Keep collecting visible text when consecutive override blocks restyle part of a syllable. */ function readRow(
  payload,
  start,
  id
) {
  let cursor = start,
    duration = null,
    chunks = [],
    drawing = false,
    part = 0;
  const words = [];
  function finish() {
    if (duration === null) return;
    const end = cursor + duration,
      text = chunks
        .join('')
        .replace(/\\[Nn]/g, '\n')
        .replace(/\\h/g, ' ');
    chunks = [];
    const previous = words.at(-1);
    if (text.trim().startsWith('#|<')) {
      if (previous) previous.end = Math.max(previous.end, end);
    } else if (text.trim() && duration >= 0) {
      const value = text.split('|<', 1)[0],
        firstBreak = value.indexOf('\n');
      const leadingBreak = firstBreak >= 0 && firstBreak < value.length - value.trimStart().length;
      if (leadingBreak) part++;
      const visible = value.replace(/\n/g, ' ').replace(/<\s*\d+:\d+(?:[.:]\d+)?\s*>/g, '');
      if (visible.trim()) {
        if (words.length >= MAX_WORDS) throw tooLarge();
        words.push({ start: cursor, end, text: visible, row: id, part });
      }
      if (!leadingBreak && firstBreak >= 0 && value.lastIndexOf('\n') >= value.trimEnd().length) part++;
    } else if (previous && text) {
      previous.text += ' ';
      if (text.includes('\n')) part++;
    }
    cursor = end;
  }
  for (const match of payload.matchAll(/\{([^{}]*)\}|([^{}]+)/g)) {
    if (match[2] !== undefined) {
      if (!drawing && duration !== null) chunks.push(match[2]);
      continue;
    }
    let depth = 0; // Commands in transforms and clip coordinates do not define syllables.
    for (const tag of match[1].matchAll(/[()]|\\(kf|ko|k|p)(-?\d{1,9})(?!\d)/gi)) {
      if (tag[0] === '(') {
        depth++;
        continue;
      }
      if (tag[0] === ')') {
        depth = Math.max(0, depth - 1);
        continue;
      }
      if (depth) continue;
      if (tag[1].toLowerCase() === 'p') {
        drawing = +tag[2] > 0;
        continue;
      }
      finish();
      duration = +tag[2];
    }
  }
  finish();
  return words;
}
function readASSRows(lines, comments) {
  let section = '',
    fields = fieldNames;
  const prefix = comments ? /^comment:/i : /^dialogue:/i,
    rows = [];
  let wordCount = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^\[.*\]$/.test(line)) {
      section = line.toLowerCase();
      continue;
    }
    if (section !== '[events]') continue;
    if (/^format:/i.test(line)) {
      fields = line
        .slice(7)
        .trim()
        .toLowerCase()
        .split(/\s*,\s*/);
      continue;
    }
    if (!prefix.test(line) || fields.at(-1) !== 'text' || fields.length > 64) continue;
    const body = line.slice(line.indexOf(':') + 1);
    const cells = body.split(',', fields.length - 1),
      style = (cells[fields.indexOf('style')] || '').trim(); // Header CSV only. Keep commas in text.
    const effect = (cells[fields.indexOf('effect')] || '').trim();
    if ((comments || effect) && !/^(?:karaoke|kara)$/i.test(effect)) continue;
    const start = clock(cells[fields.indexOf('start')] || ''),
      end = clock(cells[fields.indexOf('end')] || '');
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end <= start ||
      /^(?:nok|signs?|translation|romaji)$/i.test(style)
    )
      continue;
    const textStart = cells.reduce((pos, cell) => pos + cell.length + 1, 0),
      words = readRow(body.slice(textStart), start, rows.length);
    if (!words.length) continue;
    wordCount += words.length;
    if (wordCount > MAX_WORDS || rows.length >= MAX_LINES) throw tooLarge();
    rows.push({ style, words });
  }
  return rows;
}
function readASS(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|[\r\n]/);
  let rows = readASSRows(lines, false);
  if (!rows.length) rows = readASSRows(lines, true); // Use templater comments only for untimed Dialogue.
  const mainTracks = rows.filter(row => /^k[12]$/i.test(row.style));
  return (mainTracks.length ? mainTracks : rows).flatMap(row => row.words).sort((a, b) => a.start - b.start);
}
/** Scan tags once per input line. Alignment needs only lyric starts and visible text. */ function readBaseline(text) {
  const lines = [],
    stampAt = /\[(\d{1,7}):(\d{1,2})(?:[.:](\d{1,3}))?\][ \t]*/gy;
  let offset = 0,
    expanded = 0;
  for (const raw of text.split(/\r\n|[\r\n]/)) {
    const value = raw.trim(),
      metadata = /^\[offset:([+-]?\d+(?:\.\d+)?)\]$/i.exec(value);
    if (metadata) {
      offset = +metadata[1] / 1000;
      continue;
    }
    const times = [];
    let match,
      end = 0;
    stampAt.lastIndex = 0;
    while ((match = stampAt.exec(value))) {
      if (times.length + lines.length >= MAX_LINES) throw tooLarge();
      times.push(+match[1] * 60 + +match[2] + Number('0.' + (match[3] || '0')));
      end = stampAt.lastIndex;
    }
    if (!times.length) continue;
    const lyric = value
      .slice(end)
      .replace(/<[ \t]*\d+:\d+(?:[.:]\d+)?[ \t]*>/g, '')
      .trim();
    expanded += times.length * lyric.length;
    if (expanded > MAX_ASS_BYTES) throw tooLarge();
    const key = normal(lyric);
    if (key) for (const start of times) lines.push({ start, text: lyric, key });
  }
  for (const line of lines) line.start = Math.max(0, line.start - offset);
  return lines.sort((a, b) => a.start - b.start);
}
function align(words, baseline) {
  const bands = new Map();
  if (!baseline.length) return { bands, shift: 0 };
  const parts = words.map(word => normal(word.text)),
    boundaries = new Map([[0, 0]]);
  let length = 0;
  for (const [i, part] of parts.entries()) {
    if (!part) continue;
    length += part.length;
    boundaries.set(length, i + 1);
  }
  const all = parts.join(''),
    fullText = baseline.map(line => line.key).join('') === all;
  let searchBudget = 8 * MAX_ASS_BYTES; // Match all in order or one unique phrase. Keep ASS timing and segments on exhaustion.
  const unique = new Map(),
    triedAt = new Map();
  let cursor = 0,
    nextWord = 0;
  for (const line of baseline) {
    const { key } = line;
    if (key.length > all.length - cursor || triedAt.get(key) === cursor) continue;
    triedAt.set(key, cursor);
    const hit = all.slice(cursor, cursor + key.length + 256).indexOf(key);
    if (hit < 0) continue; // Allow an extra phrase with bounded lookahead.
    const pos = cursor + hit;
    if (!fullText) {
      if (!unique.has(key)) {
        searchBudget -= all.length;
        unique.set(key, searchBudget >= 0 && all.indexOf(key) === pos && all.indexOf(key, pos + 1) < 0);
      }
      if (!unique.get(key)) continue;
    }
    let start = boundaries.get(pos),
      end = boundaries.get(pos + key.length);
    if (start === undefined || end === undefined) continue;
    while (!parts[start]) start++;
    while (start > nextWord && opening.test(words[start - 1].text.trim())) start--;
    while (end < words.length && closing.test(words[end].text.trim())) end++;
    const onset = words[start].start;
    bands.set(start, { end, text: line.text, key, onset, offset: Math.round(line.start * 100) - onset });
    cursor = pos + key.length;
    nextWord = end;
  }
  if (bands.size < 3) return { bands, shift: 0 };
  const sorted = [...bands.values()].sort((a, b) => a.offset - b.offset),
    mid = Math.floor(sorted.length / 2);
  const center = (sorted[mid].offset + sorted[Math.floor((sorted.length - 1) / 2)].offset) / 2,
    agreeing = sorted.filter(match => Math.abs(match.offset - center) <= 35);
  const shift =
    new Set(agreeing.map(m => m.onset)).size >= 3 &&
    new Set(agreeing.map(m => m.key)).size >= 3 &&
    agreeing.length >= bands.size * 0.8 &&
    agreeing.length >= baseline.length * 0.6
      ? signedRound(center)
      : 0;
  return { bands, shift };
}
function formatLine(group, oldText, shift) {
  const spaces = new Set();
  let at = 0;
  for (const c of oldText) {
    if (/\s/u.test(c)) spaces.add(at);
    at += normal(c).length;
  }
  at = 0;
  const parts = ['[' + stamp(group[0].start + shift) + ']'];
  group.forEach((word, i) => {
    let glyph = word.text;
    if (at && spaces.has(at) && !/\s$/.test(group[i - 1].text) && !/^\s/.test(glyph)) glyph = ' ' + glyph;
    if (spaces.size) at += normal(glyph).length;
    parts.push('<' + stamp(word.start + shift) + '>', glyph);
    if (!group[i + 1] || word.end < group[i + 1].start) parts.push('<' + stamp(word.end + shift) + '>');
  });
  return parts.join('');
}
function convertASS(text, baselineLRC = '') {
  if (typeof text !== 'string' || typeof baselineLRC !== 'string') throw new TypeError('ASS 与对照 LRC 须为文本。');
  if (text.length > MAX_ASS_BYTES || baselineLRC.length > MAX_ASS_BYTES) throw tooLarge();
  const words = readASS(text);
  if (!words.length) throw new Error('ASS 中没有带卡拉 OK 时间的歌词。');
  const { bands, shift } = align(words, readBaseline(baselineLRC)),
    lines = [];
  let size = 0;
  for (let i = 0; i < words.length;) {
    const band = bands.get(i);
    let end = band?.end ?? i + 1;
    if (!band)
      while (
        end < words.length &&
        !bands.has(end) &&
        words[end].row === words[i].row &&
        words[end].part === words[i].part
      )
        end++;
    const line = formatLine(words.slice(i, end), band?.text ?? '', shift);
    size += line.length + 1;
    if (lines.length >= MAX_LINES || size > MAX_ASS_BYTES) throw tooLarge();
    lines.push(line);
    i = end;
  }
  return {
    text: lines.join('\n') + '\n',
    lines: lines.length,
    words: words.length,
    offset: shift / 100,
    matched: bands.size,
  };
}
module.exports = { MAX_ASS_BYTES, decodeASS, convertASS };
