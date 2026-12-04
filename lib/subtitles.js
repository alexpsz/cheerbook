'use strict';
// Subtitles and timestamps from a cheer chart: ASS with word-by-word `\k` and member
// colours, SRT, and the list of times a video description takes. Text out of a validated chart:
// no DOM, no network, no Node APIs, so the browser bundle and the native player's tests can load it.
//
// No lyrics, by construction: nothing here is given the listener's lyrics. Every word comes from an
// event's own text or a member's name; a sing-along (`echo: true`, spec/README.md §4.1) has no text
// of its own and is written as the label the caller gives. Each format cleans what it writes
// (`assText`, `srtText`, `plainText`), so a cheer's braces, backslashes, angle brackets or line
// breaks cannot become subtitle commands or break a cue.
//
// Times: an event's time is a cheer (file) time. `position` is the one place it becomes a time on
// the export's clock: the playback position, plus where the song's 0 s is in the video when the
// export follows a video (spec §3.6, §8, with the listener's own offset at 0).

const cheer = require('./cheer');
const suggest = require('./suggest');
const editor = require('./editor');
const paths = require('./paths');
const mixes = require('./mixes');

const finite = value => typeof value === 'number' && Number.isFinite(value);
const isString = value => typeof value === 'string';

/** The kinds that are shouted or shown; `part` (who sings) only when asked for. */
const CUE_KINDS = Object.freeze(['mix', 'call', 'note']);
/** What a sing-along is written as when the caller names nothing. */
const DEFAULT_ECHO_LABEL = '♪';
/** Between the names of a part: the mark a `{name}` slot joins them with (lib/cheer.js, spec §5.1). */
const { NAME_JOIN } = cheer;
/** The shortest cue written, in seconds: one ASS centisecond. */
const MIN_CUE = 0.01;
/** ASS files open in old Windows renderers as UTF-8 only with a byte-order mark. */
const BOM = '\uFEFF';

// The ASS look, on a 1920 × 1080 canvas. A word not yet shouted is `ASS_WAITING`; once shouted it
// takes the member's colour, or `ASS_SHOUTED` when the event names no single member.
const ASS_SHOUTED = '#FFD84D';
const ASS_WAITING = '#FFFFFF';
const ASS_STYLES = Object.freeze([
  // name, size, primary, bold, outline, alignment (numpad), vertical margin
  { name: 'Mix', size: 64, primary: ASS_SHOUTED, bold: true, outline: 3, alignment: 2, margin: 64 },
  { name: 'Call', size: 64, primary: ASS_SHOUTED, bold: true, outline: 3, alignment: 2, margin: 64 },
  { name: 'Note', size: 44, primary: ASS_WAITING, bold: false, outline: 2.5, alignment: 8, margin: 48 },
  { name: 'Part', size: 40, primary: ASS_WAITING, bold: false, outline: 2.5, alignment: 7, margin: 48 },
]);
const STYLE_OF = Object.freeze({ mix: 'Mix', call: 'Call', note: 'Note', part: 'Part' });

/**
 * Where a cheer time falls on the export's clock, in seconds. With `songStart` (where the song's 0 s
 * is in the video, `videos[].start`) it is the video's position: `time − offset + songStart`, the
 * spec's `应援时间 = 视频位置 − start + offset` turned around. Without one it is the song's own
 * position, `time − offset`.
 */
function position(chart, time, songStart = null) {
  const offset = finite(chart && chart.offset) ? chart.offset : 0;
  return time - offset + (finite(songStart) ? songStart : 0);
}

/** One line: its tabs as spaces, no other control character, and without the space around it. */
const tidy = line => cheer.trimmed(line.replace(/\t/g, ' ').replace(/\p{Cc}/gu, ''));
/** The lines of a text that have something on them, broken where the format breaks lines (lib/cheer.js, spec §2). */
const lines = text => cheer.splitLines(String(text ?? '')).map(tidy).filter(Boolean);
/** One line of plain text: line breaks and runs of spaces become one space. */
const plainText = text => lines(text).join(' ').replace(/ {2,}/g, ' ');

// Characters a subtitle format reads as commands, as their full-width forms: they look the same on
// screen and mean nothing to a renderer.
const WIDE = Object.freeze({ '{': '｛', '}': '｝', '\\': '＼', '<': '＜', '>': '＞' });
const widen = (text, pattern) => text.replace(pattern, c => WIDE[c]);
/** Text for an ASS Dialogue: no override block or escape can begin in it; its line breaks are `\N`. */
const assText = text => lines(text).map(line => widen(line, /[{}\\]/g)).join('\\N');
/**
 * Text for an SRT cue: no tag or override block can begin in it, no blank line ends the cue early,
 * and no backslash is left for the players that read `\N` in SRT as a line break.
 */
const srtText = text => lines(text).map(line => widen(line, /[{}<>\\]/g)).join('\n');
/** A value in a comma-separated ASS field (the Name column): one line, no commas. */
const assField = text => widen(plainText(text), /[{}\\]/g).replace(/,/g, '，');

const pad = (value, width = 2) => String(value).padStart(width, '0');
/** Centiseconds as ASS writes them: 12345 → "0:02:03.45". */
function assClock(cs) {
  const total = Math.max(0, Math.round(cs));
  return `${Math.floor(total / 360000)}:${pad(Math.floor(total / 6000) % 60)}:${pad(Math.floor(total / 100) % 60)}.${pad(total % 100)}`;
}
/** Milliseconds as SRT writes them: 123456 → "00:02:03,456". */
function srtClock(ms) {
  const total = Math.max(0, Math.round(ms));
  return `${pad(Math.floor(total / 3600000))}:${pad(Math.floor(total / 60000) % 60)}:${pad(Math.floor(total / 1000) % 60)},${pad(total % 1000, 3)}`;
}
/** Seconds as a video description links them, rounded down so the link lands just before: 83.9 → "1:23", 3725 → "1:02:05". */
function stampClock(seconds) {
  const total = Math.max(0, Math.floor(seconds + 1e-6));
  const hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60;
  return hours ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
}

/** "#RRGGBB" as an ASS colour, "&HBBGGRR&". */
const assColor = hex => `&H${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}&`.toUpperCase();
/** A style's colour with its alpha, "&H00BBGGRR". */
const assStyleColor = (hex, alpha = '00') => `&H${alpha}${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`.toUpperCase();

/** The members an event names that the roster (names already one line each) has, each `{ id, name, color }`; `color` is one that reads on a dark outline, or null when the member has none usable. */
function membersOf(ids, roster) {
  return (Array.isArray(ids) ? ids : []).flatMap(id => {
    const member = roster.find(item => item.id === id);
    if (!member) return [];
    const color = isString(member.color) && cheer.isMemberColor(member.color) ? editor.legibleColor(member.color).toUpperCase() : null;
    return [{ id, name: member.name, color }];
  });
}

/** For each word of `text`, whether the text has space before it (the words themselves are trimmed, spec §5.2). */
function spacesBefore(text, words) {
  const spaced = [];
  let cursor = 0;
  for (const word of words) {
    let found = text.indexOf(word, cursor), end = found + word.length;
    if (found < 0) {
      // Closing brackets were moved onto this word (§5.2 step 2): the text has them after some space.
      const core = word.replace(/[）)]+$/u, '');
      found = core ? text.indexOf(core, cursor) : -1;
      if (found < 0) { spaced.push(false); continue; }
      end = found + core.length;
      for (const bracket of word.slice(core.length)) {
        while (end < text.length && cheer.isBlank(text[end])) end++;
        if (text[end] === bracket) end++;
      }
    }
    // A word left after brackets moved off its front may still begin with the space that followed them.
    spaced.push(found > cursor || cheer.isBlank(word.slice(0, 1)));
    cursor = end;
  }
  spaced[0] = false;
  return spaced;
}

/**
 * The cues a chart is exported as, in time order: `{ cues, skipped }`. A cue is `{ kind, echo,
 * start, end, text, words, members }`: `start` and `end` on the export's clock (`position`), `text`
 * as it is shouted with names filled in, `words` the pieces `{ text, start, space }` a karaoke line
 * lights one by one (one piece for a note, a sing-along or a part), `members` from `membersOf`.
 *
 * Options: `songStart` (seconds; follow a video, see `position`), `parts` (also who sings, named by
 * the members), `echoLabel` (what a sing-along reads as). Events of a kind this does not know are
 * left out. Nothing is shown before the song begins (spec §3.6): 0 on the song's clock, `songStart`
 * on a video's, and never before the video's own 0. An event that ends before that is counted in
 * `skipped`; one that straddles it starts there.
 */
function cues(chart, { songStart = null, parts = false, echoLabel = DEFAULT_ECHO_LABEL } = {}) {
  // A member's name is one line wherever it is written, also inside a `{name}` slot.
  const roster = (Array.isArray(chart.members) ? chart.members : []).filter(member => member && isString(member.name))
    .map(member => ({ ...member, name: plainText(member.name) }));
  const at = time => position(chart, time, songStart);
  const begin = Math.max(0, finite(songStart) ? songStart : 0);
  const out = [];
  let skipped = 0;
  for (const event of editor.sortedEvents(Array.isArray(chart.events) ? chart.events : [])) {
    const part = event.kind === 'part';
    if (!(CUE_KINDS.includes(event.kind) || (part && parts))) continue;
    if (!finite(event.start) || !finite(event.end)) continue;
    const end = at(event.end), start = Math.max(begin, at(event.start));
    const members = membersOf(event.members, roster);
    const echo = event.kind === 'call' && event.echo === true;
    let text, words;
    if (part) {
      text = members.map(member => member.name).join(NAME_JOIN);
      words = [{ text, start, space: false }];
    } else if (echo) {
      text = plainText(echoLabel) || DEFAULT_ECHO_LABEL;
      words = [{ text, start, space: false }];
    } else {
      if (!isString(event.text)) continue;
      const fill = value => editor.fillSlots(value, event.members, roster);
      text = fill(event.text);
      if (event.kind === 'note') words = [{ text, start, space: false }];
      else {
        const raw = cheer.words(event.text), steps = suggest.effectiveSteps(event), spaced = spacesBefore(event.text, raw);
        words = raw.map((word, index) => ({
          text: fill(word), space: spaced[index],
          start: Math.min(Math.max(start, at(event.start + (finite(steps[index]) ? steps[index] : 0))), end),
        }));
      }
    }
    if (!plainText(text)) continue;
    if (!(end - start >= MIN_CUE)) { skipped += 1; continue; }
    out.push({ kind: event.kind, echo, start, end, text, words, members });
  }
  return { cues: out, skipped };
}

/** One ASS Dialogue's text: the colour of its one member, then its words, each behind the `\k` that lights it. */
function assLine(cue, startCs, endCs) {
  if (cue.kind === 'part') {
    return cue.members.map((member, index) => (index ? NAME_JOIN : '') + (member.color ? `{\\1c${assColor(member.color)}}` : '{\\r}') + assText(member.name)).join('');
  }
  const color = cue.members.length === 1 && cue.members[0].color ? `\\1c${assColor(cue.members[0].color)}` : '';
  const karaoke = !cue.echo && (cue.kind === 'mix' || cue.kind === 'call');
  if (!karaoke) return (color ? `{${color}}` : '') + assText(cue.text);
  // Word starts as whole centiseconds inside the line, never going back: the durations then add up
  // to the line's own length, so rounding cannot drift.
  const bounds = [];
  for (const word of cue.words) bounds.push(Math.min(endCs, Math.max(bounds.at(-1) ?? startCs, Math.round(word.start * 100))));
  let out = '';
  // A first word that starts late waits behind an empty syllable.
  if (bounds[0] > startCs) out += `{${color}\\k${bounds[0] - startCs}}`;
  cue.words.forEach((word, index) => {
    const lead = index === 0 && !out ? color : '';
    out += `{${lead}\\k${(bounds[index + 1] ?? endCs) - bounds[index]}}` + (word.space ? ' ' : '') + assText(word.text);
  });
  return out;
}

/**
 * The chart as an ASS subtitle file (text, starting with a byte-order mark, lines ending CR LF).
 * Styles: `Mix` and `Call` at the bottom, each word lit by `\k` at its step (the event's `steps`, or
 * evenly spread without them); `Note` at the top; `Part` (with `parts`) at the top left, each name in
 * its member's colour. An event with exactly one member lights up in that member's colour. Options as
 * `cues`, plus `comment`: lines written at the top as `; …` (who made the chart).
 */
function toASS(chart, options = {}) {
  const song = chart.song || {};
  const title = [song.title, song.artist].map(plainText).filter(Boolean).join(' - ');
  const head = ['[Script Info]'];
  for (const line of lines(options.comment)) head.push('; ' + line);
  head.push('Title: ' + title, 'ScriptType: v4.00+', 'WrapStyle: 0', 'ScaledBorderAndShadow: yes', 'PlayResX: 1920', 'PlayResY: 1080', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding');
  for (const style of ASS_STYLES) {
    head.push(`Style: ${style.name},Arial,${style.size},${assStyleColor(style.primary)},${assStyleColor(ASS_WAITING)},${assStyleColor('#000000')},${assStyleColor('#000000', '80')},` +
      `${style.bold ? -1 : 0},0,0,0,100,100,0,0,1,${style.outline},0,${style.alignment},60,60,${style.margin},1`);
  }
  head.push('', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text');
  const body = cues(chart, options).cues.map(cue => {
    const startCs = Math.round(cue.start * 100), endCs = Math.max(startCs + 1, Math.round(cue.end * 100));
    const names = assField(cue.members.map(member => member.name).join(NAME_JOIN));
    return `Dialogue: 0,${assClock(startCs)},${assClock(endCs)},${STYLE_OF[cue.kind]},${names},0,0,0,,${assLine(cue, startCs, endCs)}`;
  });
  return BOM + head.concat(body).join('\r\n') + '\r\n';
}

/**
 * The chart as an SRT subtitle file (text, lines ending CR LF): one numbered cue per event, plain
 * text with no colours or tags; a part (with `parts`) reads "♪ names". Options as `cues`.
 */
function toSRT(chart, options = {}) {
  const blocks = cues(chart, options).cues.map((cue, index) => {
    const startMs = Math.round(cue.start * 1000), endMs = Math.max(startMs + 1, Math.round(cue.end * 1000));
    const text = srtText(cue.kind === 'part' ? '♪ ' + cue.text : cue.text);
    return `${index + 1}\n${srtClock(startMs)} --> ${srtClock(endMs)}\n${text}\n`;
  });
  return blocks.join('\n').replace(/\n/g, '\r\n');
}

/**
 * The chart as the timestamps a video description takes, one line per MIX, call or note ("1:23
 * text"), never who sings. A line that repeats the one before it, at the same second, is written
 * once. Options as `cues` (`parts` has no effect). Ends with a line break, or is '' with nothing to list.
 */
function toTimestamps(chart, options = {}) {
  const out = [];
  for (const cue of cues(chart, { ...options, parts: false }).cues) {
    const line = `${stampClock(cue.start)} ${plainText(cue.text)}`;
    if (out.at(-1) !== line) out.push(line);
  }
  return out.length ? out.join('\n') + '\n' : '';
}

/**
 * Who to credit when the export is used in public: `{ authors, license, kind }`. `authors` are the
 * chart's authors' names; `license` the licence it is under, null when it states none. `kind`:
 * 'attribution' (a licence that asks for credit, CC BY and the like), 'free' (CC0), 'consented'
 * (reposted with the author's consent: keep the credit), 'restricted' (the file may not be shared
 * on, spec §9: ask the author first) or 'own' (the maker's own, with no licence stated).
 *
 * The licence is read as the library reads it (`mixes.licenseOf`), whose default for a maker's own
 * version is a rule about what has been contributed. So that default counts only for a chart that
 * is `published` (it comes from the library, unchanged); any other chart has the licence it writes
 * itself, or none: an export never says more than its author has.
 */
function credit(chart, { published = false } = {}) {
  const credits = chart.credits || {};
  const authors = (Array.isArray(credits.authors) ? credits.authors : []).map(author => plainText(author && author.name)).filter(Boolean);
  if (editor.sharingOf(credits) !== 'shareable') return { authors, license: null, kind: 'restricted' };
  const stated = published || (isString(credits.license) && plainText(credits.license) !== '');
  const read = stated ? mixes.licenseOf(credits) : null;
  const license = (isString(read) && plainText(read)) || null;
  if (!license) return { authors, license: null, kind: credits.permission === 'original' ? 'own' : 'consented' };
  return { authors, license, kind: /^CC0\b/i.test(license) ? 'free' : 'attribution' };
}

/**
 * The line to paste beside an export: who made the chart, the licence it states and where it is,
 * as "<by> · <licence> · CheerBook <link>"; '' with no author. `credit` is from `credit()`, `by` the
 * authors already in a sentence of the page's language, `link` the chart's page (null with none).
 */
function creditLine(credit, { by, link = null } = {}) {
  if (!credit.authors.length) return '';
  const parts = [plainText(by)];
  if (credit.license) parts.push(paths.licenseName(credit.license));
  parts.push(link ? 'CheerBook ' + link : 'CheerBook');
  return parts.join(' · ');
}

module.exports = { CUE_KINDS, DEFAULT_ECHO_LABEL, BOM, ASS_STYLES, position, cues, toASS, toSRT, toTimestamps, credit, creditLine, assClock, srtClock, stampClock, plainText };
