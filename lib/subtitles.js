'use strict';
// Export only chart text and member names. Sing-alongs carry a label and never include local lyrics.
const cheer = require('./cheer'),
  suggest = require('./suggest'),
  editor = require('./editor'),
  paths = require('./paths');
const { finite, isString } = suggest;
/** The kinds that are shouted or shown; `part` (who sings) only when asked for. */ const {
  CUE_KINDS,
} = require('./timeline');
/** What a sing-along is written as when the caller names nothing. */ const DEFAULT_ECHO_LABEL = '♪';
/** Between the names of a part: the mark a `{name}` slot joins them with (lib/cheer.js, spec §5.1). */ const {
  NAME_JOIN,
} = cheer;
/** The shortest cue written, in seconds: one ASS centisecond. */ const MIN_CUE = 0.01;
/** ASS files open in old Windows renderers as UTF-8 only with a byte-order mark. */ const BOM = '\uFEFF';
const ASS_SHOUTED = '#FFD84D',
  ASS_WAITING = '#FFFFFF'; // At 1920×1080 each word changes from ASS_WAITING to its sole member's colour or ASS_SHOUTED.
const ASS_STYLES = Object.freeze([
  // name, size, primary, bold, outline, alignment (numpad), vertical margin
  { name: 'Mix', size: 64, primary: ASS_SHOUTED, bold: true, outline: 3, alignment: 2, margin: 64 },
  { name: 'Call', size: 64, primary: ASS_SHOUTED, bold: true, outline: 3, alignment: 2, margin: 64 },
  { name: 'Note', size: 44, primary: ASS_WAITING, bold: false, outline: 2.5, alignment: 8, margin: 48 },
  { name: 'Part', size: 40, primary: ASS_WAITING, bold: false, outline: 2.5, alignment: 7, margin: 48 },
]);
const STYLE_OF = Object.freeze({ mix: 'Mix', call: 'Call', note: 'Note', part: 'Part' });
/** Invert the cheer clock for video exports (spec §3.6 and §8). Omit songStart for audio. */
function position(chart, time, songStart = null) {
  return time - (finite(chart && chart.offset) ? chart.offset : 0) + (finite(songStart) ? songStart : 0);
}
/** One line: its tabs as spaces, no other control character, and without the space around it. */
const tidy = line => cheer.trimmed(line.replace(/\t/g, ' ').replace(/\p{Cc}/gu, ''));
/** The lines of a text that have something on them, broken where the format breaks lines (lib/cheer.js, spec §2). */
const lines = text =>
  cheer
    .splitLines(String(text ?? ''))
    .map(tidy)
    .filter(Boolean);
/** One line of plain text: line breaks and runs of spaces become one space. */ const plainText = text =>
  lines(text).join(' ').replace(/ {2,}/g, ' ');
// Use full-width equivalents for characters that subtitle formats interpret as commands.
const WIDE = Object.freeze({ '{': '｛', '}': '｝', '\\': '＼', '<': '＜', '>': '＞' }),
  widen = (text, pattern) => text.replace(pattern, c => WIDE[c]);
/** Text for an ASS Dialogue: no override block or escape can begin in it; its line breaks are `\N`. */
const assText = text =>
  lines(text)
    .map(line => widen(line, /[{}\\]/g))
    .join('\\N');
const srtText = text =>
  lines(text)
    .map(line => widen(line, /[{}<>\\]/g))
    .join('\n'); // SRT players may parse ASS escapes and HTML.
/** A value in a comma-separated ASS field (the Name column): one line, no commas. */
const assField = text => widen(plainText(text), /[{}\\]/g).replace(/,/g, '，');
const pad = (value, width = 2) => String(value).padStart(width, '0');
function subtitleClock(value, digits, separator) {
  // ASS uses centiseconds and unpadded hours. SRT uses a comma and milliseconds.
  const ticks = Math.max(0, Math.round(value)),
    scale = 10 ** digits,
    hours = Math.floor(ticks / (3600 * scale));
  const minutes = pad(Math.floor(ticks / (60 * scale)) % 60),
    seconds = pad(Math.floor(ticks / scale) % 60);
  return `${digits === 2 ? hours : pad(hours)}:${minutes}:${seconds}${separator}${pad(ticks % scale, digits)}`;
}
const assClock = cs => subtitleClock(cs, 2, '.'),
  srtClock = ms => subtitleClock(ms, 3, ',');
/** Seconds as a video description links them, rounded down so the link lands just before: 83.9 → "1:23", 3725 → "1:02:05". */
function stampClock(seconds) {
  const total = Math.max(0, Math.floor(seconds + 1e-6)),
    hours = Math.floor(total / 3600),
    minutes = Math.floor(total / 60) % 60;
  return hours ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
}
/** ASS uses BGR. Styles prefix alpha, overrides take a trailing ampersand. */
const bgr = hex => (hex.slice(5, 7) + hex.slice(3, 5) + hex.slice(1, 3)).toUpperCase();
const assColor = hex => `&H${bgr(hex)}&`,
  assStyleColor = (hex, alpha = '00') => `&H${alpha}${bgr(hex)}`;
/** Clip to the later of video and song starts. Count only nonempty cues lost in that clipping. */
function exportCues(chart, { songStart = null, parts = false, echoLabel = DEFAULT_ECHO_LABEL } = {}, karaoke = true) {
  // Flatten names in slots too.
  const roster = (Array.isArray(chart.members) ? chart.members : []).filter(member => member && isString(member.name));
  const display = editor.displayMembers(
    roster.map(member => ({ ...member, name: plainText(member.name) })),
    color => (isString(color) && cheer.isMemberColor(color) ? editor.legibleColor(color).toUpperCase() : null)
  );
  const at = time => position(chart, time, songStart),
    begin = Math.max(0, finite(songStart) ? songStart : 0),
    out = [];
  let skipped = 0;
  for (const event of editor.sortedEvents(Array.isArray(chart.events) ? chart.events : [])) {
    const part = event.kind === 'part';
    if (!(CUE_KINDS.includes(event.kind) || (part && parts)) || !finite(event.start) || !finite(event.end)) continue;
    const end = at(event.end),
      start = Math.max(begin, at(event.start));
    const members = (karaoke || part) && Array.isArray(event.members) ? display.singers(event.members) : [];
    const echo = event.kind === 'call' && event.echo === true;
    let text, words;
    if (part) text = members.map(member => member.name).join(NAME_JOIN);
    else if (echo) text = plainText(echoLabel) || DEFAULT_ECHO_LABEL;
    else {
      if (!isString(event.text)) continue;
      const fill = display.fill(event.members);
      text = fill(event.text);
      if (karaoke && event.kind !== 'note') {
        const spaced = [],
          raw = cheer.splitWords(event.text, spaced),
          steps = suggest.effectiveSteps(event, raw.length);
        words = raw.map((word, index) => ({
          text: fill(word),
          space: spaced[index],
          start: Math.min(Math.max(start, at(event.start + (finite(steps[index]) ? steps[index] : 0))), end),
        }));
      }
    }
    if (!plainText(text)) continue;
    if (!(end - start >= MIN_CUE)) {
      skipped += 1;
      continue;
    }
    if (karaoke) words ??= [{ text, start, space: false }];
    out.push({ kind: event.kind, echo, start, end, text, words, members });
  }
  return { cues: out, skipped };
}
const cues = (chart, options) => exportCues(chart, options);
/** One ASS Dialogue's text: the colour of its one member, then its words, each behind the `\k` that lights it. */ function assLine(
  cue,
  startCs,
  endCs
) {
  if (cue.kind === 'part')
    return cue.members
      .map(
        (member, index) =>
          (index ? NAME_JOIN : '') + (member.color ? `{\\1c${assColor(member.color)}}` : '{\\r}') + assText(member.name)
      )
      .join('');
  const color = cue.members.length === 1 && cue.members[0].color ? `\\1c${assColor(cue.members[0].color)}` : '';
  if (cue.echo || !cheer.isChant(cue.kind)) return (color ? `{${color}}` : '') + assText(cue.text);
  const bounds = []; // Use monotone centiseconds within the cue so word durations sum to its full length.
  for (const word of cue.words)
    bounds.push(Math.min(endCs, Math.max(bounds.at(-1) ?? startCs, Math.round(word.start * 100))));
  let out = '';
  if (bounds[0] > startCs) out += `{${color}\\k${bounds[0] - startCs}}`; // A first word that starts late waits behind an empty syllable.
  cue.words.forEach((word, index) => {
    const lead = index === 0 && !out ? color : '';
    out += `{${lead}\\k${(bounds[index + 1] ?? endCs) - bounds[index]}}` + (word.space ? ' ' : '') + assText(word.text);
  });
  return out;
}
/** Write UTF-8 with BOM and CRLF. Only ASS carries member colours, karaoke timing and optional comment lines. */
function toASS(chart, options = {}) {
  const song = chart.song || {},
    title = [song.title, song.artist].map(plainText).filter(Boolean).join(' - '),
    head = ['[Script Info]'];
  for (const line of lines(options.comment)) head.push('; ' + line);
  head.push(
    'Title: ' + title,
    'ScriptType: v4.00+',
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    'PlayResX: 1920',
    'PlayResY: 1080',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding'
  );
  for (const style of ASS_STYLES) {
    head.push(
      `Style: ${style.name},Arial,${style.size},${assStyleColor(style.primary)},${assStyleColor(ASS_WAITING)},${assStyleColor('#000000')},${assStyleColor('#000000', '80')},` +
        `${style.bold ? -1 : 0},0,0,0,100,100,0,0,1,${style.outline},0,${style.alignment},60,60,${style.margin},1`
    );
  }
  head.push('', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text');
  const body = cues(chart, options).cues.map(cue => {
    const startCs = Math.round(cue.start * 100),
      endCs = Math.max(startCs + 1, Math.round(cue.end * 100));
    const names = assField(cue.members.map(member => member.name).join(NAME_JOIN));
    return `Dialogue: 0,${assClock(startCs)},${assClock(endCs)},${STYLE_OF[cue.kind]},${names},0,0,0,,${assLine(cue, startCs, endCs)}`;
  });
  return BOM + head.concat(body).join('\r\n') + '\r\n';
}
/** One plain numbered block per event with optional singer names. */
const toSRT = (chart, options = {}) =>
  exportCues(chart, options, false)
    .cues.map((cue, index) => {
      const startMs = Math.round(cue.start * 1000),
        endMs = Math.max(startMs + 1, Math.round(cue.end * 1000));
      const text = srtText(cue.kind === 'part' ? '♪ ' + cue.text : cue.text);
      return `${index + 1}\n${srtClock(startMs)} --> ${srtClock(endMs)}\n${text}\n`;
    })
    .join('\n')
    .replace(/\n/g, '\r\n');
/** Description links omit parts and consecutive duplicates in the same second. */ function toTimestamps(
  chart,
  options = {}
) {
  const out = [];
  for (const cue of exportCues(chart, { ...options, parts: false }, false).cues) {
    const line = `${stampClock(cue.start)} ${plainText(cue.text)}`;
    if (out.at(-1) !== line) out.push(line);
  }
  return out.length ? out.join('\n') + '\n' : '';
}
/** Only unmodified published versions can inherit the library's default licence. */ function credit(
  chart,
  { published = false } = {}
) {
  const credits = chart.credits || {},
    authors = (Array.isArray(credits.authors) ? credits.authors : [])
      .map(author => plainText(author && author.name))
      .filter(Boolean);
  if (cheer.sharingOf(credits) !== 'shareable') return { authors, license: null, kind: 'restricted' };
  const stated = published || (isString(credits.license) && plainText(credits.license) !== '');
  const read = stated ? paths.licenseOf(credits) : null,
    license = (isString(read) && plainText(read)) || null;
  if (!license) return { authors, license: null, kind: credits.permission === 'original' ? 'own' : 'consented' };
  return { authors, license, kind: /^CC0\b/i.test(license) ? 'free' : 'attribution' };
}
/** The page supplies a localized byline. Without an author, return no credit line. */ function creditLine(
  credit,
  { by, link = null } = {}
) {
  if (!credit.authors.length) return '';
  const parts = [plainText(by)];
  if (credit.license) parts.push(paths.licenseName(credit.license));
  parts.push(link ? 'CheerBook ' + link : 'CheerBook');
  return parts.join(' · ');
}
module.exports = {
  CUE_KINDS,
  DEFAULT_ECHO_LABEL,
  BOM,
  ASS_STYLES,
  position,
  cues,
  toASS,
  toSRT,
  toTimestamps,
  credit,
  creditLine,
  assClock,
  srtClock,
  stampClock,
  plainText,
};
