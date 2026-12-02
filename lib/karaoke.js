'use strict';

// ASS karaoke timing is in centiseconds. Read Dialogue events, or karaoke Comment events when no Dialogue is timed.
// No embedded commands, fonts, drawings, attachments or styling are rendered.
const MAX_ASS_BYTES = 2 * 1024 * 1024;
const MAX_WORDS = 30000;
const MAX_LINES = 5000;
const tooLarge = () => new RangeError('字幕或对照歌词过大（最多 2 MB、5000 行、30000 个逐字时间）。');

function decodeASS(bytes) {
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
  if (!(bytes instanceof Uint8Array)) throw new TypeError('字幕须为文件字节。');
  if (bytes.byteLength > MAX_ASS_BYTES) throw tooLarge();
  const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le'
    : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
  try { return new TextDecoder(encoding, { fatal: true }).decode(bytes); }
  catch { throw new Error('无法读取字幕编码，请使用 UTF-8 或带 BOM 的 UTF-16 文件。'); }
}

const normal = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const opening = /^[「『“‘（(【]+$/u;
const closing = /^[」』”’）)】、，,。.!！?？…]+$/u;
const fieldNames = 'layer,start,end,style,name,marginl,marginr,marginv,effect,text'.split(',');
const signedRound = value => Math.sign(value) * Math.round(Math.abs(value));
function clock(text) {
  const match = /^(\d{1,3}):([0-5]\d):([0-5]\d)[.](\d{1,3})$/.exec(text.trim());
  return match ? Math.round(100 * (+match[1] * 3600 + +match[2] * 60 + +match[3]) + Number('0.' + match[4]) * 100) : NaN;
}
function stamp(value) {
  const cs = Math.max(0, value);
  const pair = n => String(n).padStart(2, '0');
  return pair(Math.floor(cs / 6000)) + ':' + pair(Math.floor(cs / 100) % 60) + '.' + pair(cs % 100);
}

// Consecutive override blocks can change font/color halfway through a syllable. Keep collecting
// visible text until the next timing tag. An empty timing block still advances the clock.
function readRow(payload, start, id) {
  let cursor = start, duration = null, chunks = [], drawing = false, part = 0;
  const words = [];
  function finish() {
    if (duration === null) return;
    const end = cursor + duration;
    const text = chunks.join('').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ');
    chunks = [];
    const previous = words.at(-1);
    if (text.trim().startsWith('#|<')) {
      if (previous) previous.end = Math.max(previous.end, end);
    } else if (text.trim() && duration >= 0) {
      const value = text.split('|<', 1)[0];
      const firstBreak = value.indexOf('\n');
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
    // Commands in transforms and clip coordinates do not define syllables.
    let depth = 0;
    for (const tag of match[1].matchAll(/[()]|\\(kf|ko|k|p)(-?\d{1,9})(?!\d)/gi)) {
      if (tag[0] === '(') { depth++; continue; }
      if (tag[0] === ')') { depth = Math.max(0, depth - 1); continue; }
      if (depth) continue;
      if (tag[1].toLowerCase() === 'p') { drawing = +tag[2] > 0; continue; }
      finish();
      duration = +tag[2];
    }
  }
  finish();
  return words;
}

function readASSRows(lines, comments) {
  let section = '', fields = fieldNames;
  const prefix = comments ? /^comment:/i : /^dialogue:/i;
  const rows = [];
  let wordCount = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^\[.*\]$/.test(line)) { section = line.toLowerCase(); continue; }
    if (section !== '[events]') continue;
    if (/^format:/i.test(line)) { fields = line.slice(7).trim().toLowerCase().split(/\s*,\s*/); continue; }
    if (!prefix.test(line) || fields.at(-1) !== 'text' || fields.length > 64) continue;
    const cells = line.slice(line.indexOf(':') + 1).trimStart().split(',');
    if (cells.length < fields.length) continue;
    const style = (cells[fields.indexOf('style')] || '').trim();
    const effect = (cells[fields.indexOf('effect')] || '').trim();
    if ((comments || effect) && !/^(?:karaoke|kara)$/i.test(effect)) continue;
    const start = clock(cells[fields.indexOf('start')] || ''), end = clock(cells[fields.indexOf('end')] || '');
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || /^(?:nok|signs?|translation|romaji)$/i.test(style)) continue;
    const words = readRow(cells.slice(fields.length - 1).join(','), start, rows.length);
    if (words.length) {
      wordCount += words.length;
      if (wordCount > MAX_WORDS || rows.length >= MAX_LINES) throw tooLarge();
      rows.push({ style, words });
    }
  }
  return rows;
}

function readASS(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|[\r\n]/);
  // A file whose Dialogue already carries karaoke keeps exactly its earlier result, even with a line
  // commented out in Aegisub. Templater output (kara.moe) leaves only fx Dialogue, whose starts are
  // shifted and text fragmented; its source lines survive as Comments with the karaoke effect.
  let rows = readASSRows(lines, false);
  if (!rows.length) rows = readASSRows(lines, true);
  const mainTracks = rows.filter(row => /^k[12]$/i.test(row.style));
  return (mainTracks.length ? mainTracks : rows).flatMap(row => row.words).sort((a, b) => a.start - b.start);
}

// Alignment only needs the starts and visible lyric lines. Scan tags once per input line, including
// repeated timestamps, without calculating durations or looking ahead through duplicate starts.
function readBaseline(text) {
  const lines = [];
  const stampAt = /\[(\d{1,7}):(\d{1,2})(?:[.:](\d{1,3}))?\][ \t]*/gy;
  let offset = 0, expanded = 0;
  for (const raw of text.split(/\r\n|[\r\n]/)) {
    const value = raw.trim(), metadata = /^\[offset:([+-]?\d+(?:\.\d+)?)\]$/i.exec(value);
    if (metadata) { offset = +metadata[1] / 1000; continue; }
    const times = [];
    let match, end = 0;
    stampAt.lastIndex = 0;
    while ((match = stampAt.exec(value))) {
      if (times.length + lines.length >= MAX_LINES) throw tooLarge();
      times.push(+match[1] * 60 + +match[2] + Number('0.' + (match[3] || '0')));
      end = stampAt.lastIndex;
    }
    if (!times.length) continue;
    const lyric = value.slice(end).replace(/<[ \t]*\d+:\d+(?:[.:]\d+)?[ \t]*>/g, '').trim();
    expanded += times.length * lyric.length;
    if (expanded > MAX_ASS_BYTES) throw tooLarge();
    const key = normal(lyric);
    if (key) for (const start of times) lines.push({ start, text: lyric, key });
  }
  for (const line of lines) line.start = Math.max(0, line.start - offset);
  return lines.sort((a, b) => a.start - b.start);
}

function align(words, baseline) {
  const first = new Map(), last = new Map(), parts = [];
  let length = 0;
  for (let i = 0; i < words.length; i++) {
    const str = normal(words[i].text);
    if (!str) continue;
    first.set(length, i);
    parts.push(str);
    length += str.length;
    last.set(length, i + 1);
  }
  const all = parts.join(''), bands = new Map(), offsets = [], phrases = [], onsets = [];
  const fullText = baseline.map(line => line.key).join('') === all;
  // Only a complete, ordered transcription or a phrase unique in the entire song identifies an occurrence.
  // Cap the work for partial/mismatched files. On exhaustion retain the original ASS segmentation/timing.
  let searchBudget = 8 * MAX_ASS_BYTES;
  const unique = new Map();
  function unambiguous(key) {
    if (fullText) return true;
    if (unique.has(key)) return unique.get(key);
    searchBudget -= all.length;
    if (searchBudget < 0) return false;
    const found = all.indexOf(key);
    const single = found >= 0 && all.indexOf(key, found + 1) < 0;
    unique.set(key, single);
    return single;
  }
  const triedAt = new Map();
  let cursor = 0, nextWord = 0;
  for (const line of baseline) {
    const { key } = line;
    if (key.length > all.length - cursor || triedAt.get(key) === cursor) continue;
    triedAt.set(key, cursor);
    // A small lookahead tolerates an extra phrase without rescanning the whole song for every missing line.
    const ahead = all.slice(cursor, cursor + key.length + 256);
    const hit = ahead.indexOf(key);
    if (hit < 0 || !unambiguous(key)) continue;
    const pos = cursor + hit;
    let start = first.get(pos), end = last.get(pos + key.length);
    if (start === undefined || end === undefined) continue;
    while (start > nextWord && opening.test(words[start - 1].text.trim())) start--;
    while (end < words.length && closing.test(words[end].text.trim())) end++;
    bands.set(start, { end, text: line.text });
    const onset = words[start].start;
    offsets.push(Math.round(line.start * 100) - onset);
    phrases.push(key);
    onsets.push(onset);
    cursor = pos + key.length;
    nextWord = end;
  }
  const sorted = [...offsets].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const center = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const agreeing = phrases.filter((_, i) => Math.abs(offsets[i] - center) <= 35);
  const distinctTimes = new Set(onsets.filter((_, i) => Math.abs(offsets[i] - center) <= 35));
  const shift = distinctTimes.size >= 3 && new Set(agreeing).size >= 3 && agreeing.length >= offsets.length * 0.8 && agreeing.length >= baseline.length * 0.6
    ? signedRound(center) : 0;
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
  let previous = '';
  group.forEach((word, i) => {
    let glyph = word.text;
    if (at && spaces.has(at) && !/\s$/.test(previous) && !/^\s/.test(glyph)) glyph = ' ' + glyph;
    at += normal(glyph).length;
    previous = glyph;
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
  const baseline = readBaseline(baselineLRC);
  const { bands, shift } = align(words, baseline);
  const lines = [];
  let size = 0;
  for (let i = 0; i < words.length;) {
    const band = bands.get(i);
    let end = band?.end ?? i + 1;
    if (!band) {
      while (end < words.length && !bands.has(end) && words[end].row === words[i].row && words[end].part === words[i].part) end++;
    }
    const line = formatLine(words.slice(i, end), band?.text ?? '', shift);
    size += line.length + 1;
    if (lines.length >= MAX_LINES || size > MAX_ASS_BYTES) throw tooLarge();
    lines.push(line);
    i = end;
  }
  return { text: lines.join('\n') + '\n', lines: lines.length, words: words.length, offset: shift / 100, matched: bands.size };
}

module.exports = { MAX_ASS_BYTES, decodeASS, convertASS };
