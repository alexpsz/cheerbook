'use strict'; // File time = playback seconds + chart offset. Subtract reaction time on recording. User offset affects playback only.
const cheer = require('./cheer'),
  { graphemes, graphemePrefix } = require('./contentlang');
const suggest = require('./suggest'),
  handoff = require('./handoff'),
  { interpolate } = require('./i18n');
const { sortedEvents, roundSeconds: ms } = cheer,
  { CUE_KINDS, activeAt, bandWindow } = require('./timeline');
const {
  shareLink,
  otherSources,
  formSources,
  sourceFormRows,
  shareFormRows,
  editSourceRows,
  sourceRecord,
  claimSources,
  rowRecords,
  rebindSourceRows,
  followSourceRows,
} = require('./sharerows');
let translate = null; // The browser supplies a translator. The standalone model also works in Chinese without it.
function useWords(t) {
  translate = typeof t === 'function' ? t : null;
}
const say = (key, zh, params = {}) => (translate?.has(key) ? translate(key, params) : interpolate(zh, params));
/** The reaction time taken off recorded times until the listener calibrates, in seconds. */ const DEFAULT_COMPENSATION = 0.15;
/** A press shorter than this is a tap and gets the kind's default length. */ const MINIMUM_HOLD = 0.2;
/** A word press within a quarter beat of a beat lands on it. */ const SNAP_TOLERANCE = 0.25;
/** The tool named in new charts' `generator` (at most 64 code points). */ const DEFAULT_GENERATOR =
  'CheerBook 网页编辑器';
/** The band shows the next MIX or call this many seconds ahead by default. */ const DEFAULT_HINT_LEAD = 5,
  COUNTDOWN_SECONDS = 3;
const { MIN_EVENT_LENGTH, clone, defaultLength, finite, isString, validIndex, offsetOf, round } = suggest;
/** An empty field is absent in an edit. Stored records compare every own field, including null. */ function same(
  a,
  b,
  options
) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && !options?.exact) return a.length === b.length && a.every((item, i) => same(item, b[i]));
  const present = object =>
      options?.exact ? Object.keys(object) : Object.keys(object).filter(key => object[key] != null),
    keys = present(a);
  return keys.length === present(b).length && keys.every(key => Object.hasOwn(b, key) && same(a[key], b[key], options));
}
/** Local downloads retain unknown top-level fields. Validation is separate. */
const serialize = (chart, { keepUnknown = false } = {}) => cheer.writeChart(chart, true, keepUnknown);
/** Validate in edit order so each diagnostic points at the original row. */ function draftFile(chart, local) {
  let text;
  try {
    text = local ? serialize(chart, { keepUnknown: true }) : cheer.writeChart(chart, false);
  } catch {
    return { text: null, errors: [{ code: 'malformed', path: '' }] };
  }
  const bytes = new TextEncoder().encode(text);
  return bytes.length > cheer.MAX_BYTES ? { text: null, errors: [{ code: 'tooLarge', path: '' }] } : { text, bytes };
}
function validateChart(chart, { sharing = false } = {}) {
  const file = draftFile(chart, false),
    { errors = [], warnings = [] } = file.errors ? file : cheer.parse(file.bytes, { sharedFile: sharing });
  return { valid: !errors.length, errors, warnings };
}
/** A writable download can preserve an unfinished draft. A clipboard link needs a readable file. */
function localSave(chart) {
  const { text, errors } = draftFile(chart, true);
  return { text, errors: errors ?? validateChart(chart).errors };
}
async function copyLocalDraft(chart, writeText, extra = {}) {
  const { text, bytes, errors } = draftFile(chart, true);
  if (errors) return { errors };
  const parsed = cheer.parse(bytes, { sharedFile: false });
  if (!parsed.valid) return { errors: parsed.errors };
  await writeText(text); // Start writing during the click for WebKit and bind the link to exactly those bytes.
  const digest = await handoff.sha256(bytes);
  if (!digest) return { url: null };
  return {
    url: handoff.liveglowLink(digest, { grid: extra.grid, source: extra.source, duration: chart.song.duration }),
  };
}
const MEMBER_DIGITS = '1234567890',
  DIGIT_MEMBERS = MEMBER_DIGITS.length;
const memberHint = index => (Number.isInteger(index) && index >= 0 ? MEMBER_DIGITS.charAt(index) : '');
/** A row takes its neighbour's place when its leading edge crosses that neighbour's resting midpoint. */
function memberDropIndex(rects, from, dy) {
  const edge = dy < 0 ? rects[from].top + dy : rects[from].bottom + dy;
  return rects.filter((rect, index) => index !== from && edge >= (rect.top + rect.bottom) / 2).length;
}
function memberKeyIndex(from, count, key) {
  if (key === 'ArrowUp') return Math.max(0, from - 1);
  if (key === 'ArrowDown') return Math.min(count - 1, from + 1);
  return key === 'Home' ? 0 : key === 'End' ? count - 1 : null;
}
const memberIndex = (members, id) => members.findIndex(member => member?.id === id),
  memberPosition = (members, id) => memberPositionAt(members, memberIndex(members, id));
const memberPositionAt = (members, index) =>
  index < 0
    ? ''
    : say('editor.members.position', '{name}，第 {n} 位，共 {count} 位', {
        name: members[index].name,
        n: index + 1,
        count: members.length,
      });
/** Expand three or six hex digits with optional # into the file’s uppercase #RRGGBB. */ function normalizedColor(
  text
) {
  const hex = isString(text) && /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())?.[1];
  return hex ? '#' + (hex.length === 3 ? hex.replace(/./g, '$&$&') : hex).toUpperCase() : null;
}
/** A key as recorded: 'mix' | 'call' | 'note', or a member by index (a member id is looked up). */ function resolveKey(
  key,
  members
) {
  if (key === 'current') return { id: key, kind: 'part' };
  if (CUE_KINDS.includes(key)) return { id: key, kind: key };
  if (!key || typeof key !== 'object') return null;
  const target = key.member,
    index = isString(target) ? memberIndex(members, target) : target;
  return validIndex(members, index) ? { id: 'member:' + index, kind: 'part', index, target } : null;
}
/** Both inputs accept full-width colons. Only the first component may exceed 59. */ function clockSeconds(text) {
  const parts = text.split(/[:：]/).map(Number);
  return parts.slice(1).some(value => value >= 60) ? NaN : parts.reduce((sum, value) => sum * 60 + value, 0);
}
function parseVideoStart(text) {
  const value = String(text).trim(),
    seconds = /^\d{1,5}(?:[:：]\d{1,2}){0,2}$/.test(value) ? clockSeconds(value) : NaN;
  return seconds <= 86400 ? seconds : null;
}
function parseDuration(text) {
  const match = isString(text) && /^(\d+(?:[:：]\d+){0,2})(?:\.(\d+))?$/.exec(text.trim());
  if (!match) return null;
  const seconds = clockSeconds(match[1]);
  // Round the decimal digits before adding them to avoid binary rounding at half a millisecond.
  const fraction = (match[2] ?? '').slice(0, 4).padEnd(4, '0'),
    duration = (seconds * 1000 + Math.round(Number(fraction) / 10)) / 1000;
  return duration > 0 && duration <= 7200 ? duration : null;
}
/** A reaction time kept to 0–0.5 s; a value that is not a finite number gives the 0.15 s default. */
const clampedCompensation = seconds => (finite(seconds) ? Math.min(0.5, Math.max(0, seconds)) : DEFAULT_COMPENSATION);
function tapSummary(result) {
  const parts = [];
  if (result.grid)
    parts.push(
      say('editor.wordTap.snapped', '已对齐 {count} 个词到节拍（BPM {bpm}）', {
        count: result.snapped,
        bpm: Math.trunc(round(result.grid.bpm)),
      })
    );
  else
    parts.push(say('editor.wordTap.recorded', '已记录 {count} 个词', { count: result.steps.length - result.filled }));
  if (result.unsnapped > 0)
    parts.push(say('editor.wordTap.unsnapped', '{count} 个词偏离较大，未吸附', { count: result.unsnapped }));
  if (result.filled > 0)
    parts.push(say('editor.wordTap.filled', '少按了 {count} 下，后面的词按平均间隔补齐', { count: result.filled }));
  if (result.dropped > 0)
    parts.push(say('editor.wordTap.dropped', '多按的 {count} 下已忽略', { count: result.dropped }));
  return parts.join(say('editor.wordTap.join', '；'));
}
// Snap compensated taps within ¼ beat. Fill in order at the mean interval and leave one interval before the next lyric if possible.
function wordTaps(presses, words, compensation, grid, nextLine) {
  const comp = finite(compensation) ? compensation : 0,
    valid = Array.isArray(presses) ? presses.filter(finite) : [];
  if (!(words > 0) || !valid.length) return null;
  const times = valid.slice(0, words).map(t => t - comp),
    dropped = Math.max(0, valid.length - words);
  const made = grid ? null : suggest.gridFromWordPresses(times),
    used = grid || made;
  let snapped = 0,
    unsnapped = 0,
    sum = 0;
  for (let i = 0; i < times.length; i++) {
    const previous = i ? times[i - 1] : -Infinity;
    if (used) {
      const beat = used.anchor + round((times[i] - used.anchor) / used.beat) * used.beat;
      if (Math.abs(times[i] - beat) <= used.beat * SNAP_TOLERANCE && beat > previous + 1e-6) {
        times[i] = beat;
        snapped++;
      } else unsnapped++;
    }
    if (!i) continue;
    times[i] = Math.max(times[i], previous + MIN_EVENT_LENGTH);
    sum += times[i] - previous;
  }
  const step = times.length > 1 ? sum / (times.length - 1) : used ? used.beat : 0.5,
    filled = words - times.length;
  for (let i = 0; i < filled; i++) times.push(times[times.length - 1] + step);
  const start = times[0],
    last = times[times.length - 1];
  let end = last + step;
  if (finite(nextLine) && nextLine > last + MIN_EVENT_LENGTH && end > nextLine) end = nextLine;
  end = Math.max(end, last + MIN_EVENT_LENGTH);
  const result = {
    start,
    end,
    steps: times.map(time => time - start),
    snapped,
    unsnapped,
    filled,
    dropped,
    grid: used,
    gridFromPresses: made !== null,
  };
  result.summary = tapSummary(result);
  return result;
}
const WORD_TAP_LEAD = 2.5; // At least two beats. Prefer one beat before the latest eligible lyric or cue in the previous 12 s.
function wordTapLeadIn(eventStart, spanList, grid, cueStarts = []) {
  const beat = grid ? grid.beat : 0.6,
    lead = Math.max(2 * beat, WORD_TAP_LEAD),
    anchors = [...spanList.map(span => span.start), ...cueStarts].filter(
      start => finite(start) && start <= eventStart - lead + 1e-6 && start >= eventStart - 12
    );
  return Math.max(0, anchors.length ? Math.max(...anchors) - beat : eventStart - lead);
}
/** Count down two beats, then advance the prompt once per press. */ function wordTapPrompt(
  presses,
  words,
  position,
  expectedStart,
  beat
) {
  if (presses >= words) return { kind: 'done' };
  if (presses > 0) return { kind: 'next', index: presses };
  const remaining = expectedStart - position,
    step = finite(beat) && beat > 0 ? beat : 0.6;
  if (remaining > 2 * step + 1e-6) return { kind: 'waiting' };
  if (remaining > 1e-6) return { kind: 'countdown', value: remaining / step - 1e-6 > 1 ? 2 : 1 };
  return { kind: 'next', index: 0 };
}
/** Match the reader's field rules when changing the type of an existing event. */ function kindPatch(
  event,
  kind,
  firstMember,
  defaultNote
) {
  const patch = { kind };
  if (!cheer.isChant(kind)) Object.assign(patch, { name: undefined, steps: undefined, readings: undefined });
  if (kind !== 'mix') patch.mixRef = undefined;
  if (kind !== 'call') patch.echo = undefined;
  if (kind === 'part') {
    patch.text = undefined;
    if (!event.members?.length && firstMember) patch.members = [firstMember.id];
  } else if (kind === 'note' && !event.text) patch.text = defaultNote();
  return patch;
}
const hasWords = event => cheer.isChant(event.kind) && event.echo !== true && isString(event.text);
const tappableCount = event => (event && hasWords(event) ? cheer.wordCount(event.text) : 0),
  wordTappable = event => tappableCount(event) > 0;
/** T keeps its tempo shortcut unless a word recording can start or is in progress. */
function tKeyAction({ wordTapping = false, tempoTapping = false, selected = null } = {}) {
  return wordTapping ? 'finish' : !tempoTapping && wordTappable(selected) ? 'start' : 'tempo';
}
/** The prompt and the band give each word the same readings, with the same names filled in. */ function wordReadings(
  event,
  library,
  fill
) {
  const readings = shownReadings(event, library);
  return { kana: (readings?.kana || []).map(fill), romaji: (readings?.romaji || []).map(fill) };
}
function wordTapWords(chart, index, library = null) {
  const event = Array.isArray(chart?.events) ? chart.events[index] : null,
    words = event && hasWords(event) ? cheer.words(event.text) : [];
  if (!words.length) return null;
  const fill = slotFiller(event.members, chart.members);
  return { words: words.map(fill), ...wordReadings(event, library, fill) };
}
/** Offer beat-sized moves only with a grid, always bracketing the 0.1 second steps. */ function edgeSteps(grid) {
  const beat = grid && finite(grid.beat) && grid.beat > 0 ? grid.beat : null,
    steps = [
      { seconds: -0.1, beat: false },
      { seconds: 0.1, beat: false },
    ];
  return beat ? [{ seconds: -beat, beat: true }, ...steps, { seconds: beat, beat: true }] : steps;
}
/** Begin an original chart. Omit blank author and empty optional song fields. */
function newChart(song, author, { generator = DEFAULT_GENERATOR } = {}) {
  const out = { title: song.title, artist: song.artist, duration: song.duration };
  for (const key of ['album', 'isrc', 'appleMusicID'])
    if (isString(song[key]) && song[key] !== '') out[key] = song[key];
  const name = isString(author) ? cheer.trimmed(author) : '';
  return {
    song: out,
    offset: 0,
    members: [],
    events: [],
    credits: { authors: name ? [{ name }] : [], sources: [{ kind: 'self' }], permission: 'original' },
    ...(generator && { generator }),
  };
}
/** Use the median of at least four nearest-pulse lags within half a second. */ function calibrationReaction(
  taps,
  pulses
) {
  const lags = [];
  for (const tap of taps) {
    let nearest = null;
    for (const pulse of pulses)
      if (nearest === null || Math.abs(pulse - tap) < Math.abs(nearest - tap)) nearest = pulse;
    if (nearest !== null && Math.abs(nearest - tap) <= 0.5) lags.push(tap - nearest);
  }
  return lags.length >= 4 ? clampedCompensation(suggest.median(lags)) : null;
}
/** What each `credits.permission` reads as (spec/README.md §9). */
const PERMISSION_TITLES = {
  original: '原创',
  'open-license': '开放许可',
  consented: '作者同意转载',
  'public-only': '仅公开可见',
  official: '官方应援法',
  unknown: '未标明',
};
/** What each `credits.sources[].kind` reads as in the share note. */
const SOURCE_TITLES = {
  self: '自己听写',
  'call-sheet': '粉丝 call 表',
  video: '视频',
  official: '官方应援法',
  other: '其他',
};
/** The sentence a source kind reads as in the note. */
function sourceTitle(kind) {
  const known = Object.hasOwn(SOURCE_TITLES, kind) ? kind : 'other';
  return say(SOURCE_KEYS[known], SOURCE_TITLES[known]);
}
const SOURCE_KEYS = {
  self: 'editor.share.source.self',
  'call-sheet': 'editor.share.source.callSheet',
  video: 'editor.share.source.video',
  official: 'editor.share.source.official',
  other: 'editor.share.source.other',
};
const PERMISSION_KEYS = {
  original: 'editor.share.permission.original',
  'open-license': 'editor.share.permission.openLicense',
  consented: 'editor.share.permission.consented',
  'public-only': 'editor.share.permission.publicOnly',
  official: 'editor.share.permission.official',
  unknown: 'editor.share.permission.unknown',
};
/** What a `credits.permission` reads as in the page's language; an unknown value as it is. */
const permissionTitle = permission =>
  Object.hasOwn(PERMISSION_KEYS, permission)
    ? say(PERMISSION_KEYS[permission], PERMISSION_TITLES[permission])
    : permission;
/** For private charts share only the song, attribution, permission, external sources and note. Omit all events. */ function shareNote(
  chart
) {
  const credits = chart.credits;
  const lines = [
    say('editor.share.note.heading', '映场应援 · 来源说明'),
    say('editor.share.note.song', '歌曲：{title} — {artist}', { title: chart.song.title, artist: chart.song.artist }),
    say('editor.share.note.authors', '作者：{names}', {
      names: credits.authors.map(author => author.name).join(say('editor.share.note.nameJoin', '、')),
    }),
    say('editor.share.note.permission', '授权：{permission}（应援数据只在制作者本机使用，此处只附来源）', {
      permission: permissionTitle(credits.permission),
    }),
  ];
  const sources = otherSources(credits);
  if (sources.length) {
    lines.push(say('editor.share.note.sources', '来源：'));
    for (const source of sources) {
      const parts = [
        sourceTitle(source.kind),
        source.title,
        source.url,
        isString(source.retrieved)
          ? say('editor.share.note.retrieved', '获取于 {date}', { date: source.retrieved })
          : undefined,
      ];
      lines.push('- ' + parts.filter(part => part !== undefined && part !== null).join(' · '));
    }
  }
  if (isString(credits.note) && credits.note !== '')
    lines.push(say('editor.share.note.note', '说明：{note}', { note: credits.note }));
  return lines.join('\n') + '\n';
}
/** Keep video diagnostics for source-only sharing. Custom overlap checks cannot waive missing-lyrics checks. */
function reviewForSharing(chart, lyricTexts = [], confirmedUnchecked = false, { lyricIssues } = {}) {
  const validation = validateChart(chart, { sharing: true });
  return {
    issues: validation.valid ? validation.warnings : validation.errors,
    outcome: checkedShareOutcome(chart, lyricTexts, confirmedUnchecked, lyricIssues, validation),
  };
}
function checkedShareOutcome(chart, lyricTexts, confirmedUnchecked, lyricIssues, { errors, warnings }) {
  if (errors.length) return { kind: 'blocked', issues: errors };
  const checked = require('./lyrics').lyricIssues(chart, lyricTexts);
  const overlaps = (typeof lyricIssues === 'function' ? lyricIssues(chart, lyricTexts) : checked).filter(
    found => found.code === 'lyricOverlap'
  );
  if (overlaps.length) return { kind: 'blocked', issues: overlaps };
  if (cheer.sharingOf(chart.credits) !== 'shareable') return { kind: 'noteOnly', note: shareNote(chart) };
  const unusable = warnings.filter(found => found.code === 'unusableVideo'); // Notes have no videos. Report skipped JSON entries by draft index.
  if (unusable.length) return { kind: 'blocked', issues: unusable };
  if (!confirmedUnchecked && checked.some(found => found.code === 'lyricsUnchecked')) return { kind: 'unchecked' };
  return { kind: 'file', text: serialize(chart) };
}
/** Restore the first non-self link and its sharing permission from the credits. */ function shareOrigin(credits) {
  if (credits.permission === 'original' && !otherSources(credits).length) return { kind: 'selfMade' };
  return {
    kind: 'referenced',
    link: shareFormRows(credits, true)[0]?.text ?? '',
    consented: credits.permission === 'consented' || credits.permission === 'open-license',
  };
}
/** After a save, the field's rows hold the records now committed (`formSources`) in place of their copies. */
const savedFormRows = (rows, credits, repost) => claimSources(rows, formSources(credits, repost), same);
/** Only the credits change in the form. The editor's immutable song and events stay in place. */
function shareCredits(credits, author, origin) {
  const next = { ...credits },
    name = isString(author) ? cheer.trimmed(author) : '';
  if (!credits.authors.length && name) next.authors = [{ name }];
  if (!origin || origin.kind === 'selfMade') {
    const previous = formSources(credits),
      linked = sourceFormRows(previous);
    const rows = origin?.rows ?? (origin?.referenceLinks ? editSourceRows(linked, origin.referenceLinks) : linked),
      records = rowRecords(rows);
    // Preserve the positions of offline references until the linked ones actually change.
    next.references = same(
      linked.map(row => row.saved),
      records
    )
      ? previous
      : [...previous.filter(s => !s.url), ...records];
    if (!next.references.length) delete next.references;
    next.sources = (credits.sources || []).filter(source => source.kind === 'self');
    if (!next.sources.length) next.sources.push({ kind: 'self' });
    next.permission = 'original';
    return next;
  }
  const link = shareLink(origin.link),
    others = otherSources(credits),
    first = others.find(source => source.url);
  if (!first || link !== first.url) {
    const remaining = others.filter(source => source !== first),
      existing = remaining.find(source => link && source.url === link);
    const replacement = existing || sourceRecord(origin.rows?.[0] || { text: link, saved: first });
    next.sources = remaining.filter(source => source !== existing);
    if (replacement) next.sources.unshift(replacement);
    if (!next.sources.length) next.sources.push({ kind: 'other' });
  }
  const { permission } = credits;
  next.permission = origin.consented
    ? permission === 'open-license'
      ? permission
      : 'consented'
    : ['unknown', 'official'].includes(permission)
      ? permission
      : 'public-only';
  return next;
}
/** A standalone preview owns all its data, even when given a mutable chart. */
const prepareForSharing = (chart, author, origin) =>
  clone(chart.submittedBy ? chart : { ...chart, credits: shareCredits(chart.credits, author, origin) });
/** Store a finished form edit; a half-typed URL stays in the form, outside the saved draft. */
function saveShareCredits(editor, prepared, formRows) {
  if (editor.chart.submittedBy) return false;
  const credits = { ...prepared.credits };
  let complete = true;
  for (const key of ['references', 'sources']) {
    const entries = credits[key] || [],
      unfinished = entry => entry.url && !cheer.isWebURL(entry.url);
    if (!entries.some(unfinished)) continue;
    complete = false;
    const previous = editor.chart.credits[key] || [];
    // A preview alone cannot identify deletions in an unfinished replacement. Keep the committed list.
    if (!formRows && previous.length && entries.every(unfinished)) {
      credits[key] = previous;
      continue;
    }
    const bindings =
      formRows ||
      editSourceRows(
        sourceFormRows(previous),
        entries.filter(s => s.url).map(s => s.url)
      );
    const incomplete = bindings.filter(row => unfinished({ url: shareLink(row.text) }));
    let i = 0;
    const kept = entries.map(entry => (unfinished(entry) ? incomplete[i++]?.saved : entry)).filter(Boolean);
    if (kept.length) credits[key] = kept;
    else delete credits[key];
  }
  if (JSON.stringify(credits) !== JSON.stringify(editor.chart.credits))
    editor.edit(draft => {
      draft.credits = clone(credits);
    }, 'credits:share');
  return complete;
}
const LABELS = { mix: 'MIX', call: 'Call', part: '演唱', note: '提示' };
const LABEL_KEYS = {
  mix: 'editor.kind.mix',
  call: 'editor.kind.call',
  part: 'editor.kind.part',
  note: 'editor.kind.note',
  echo: 'editor.kind.echo',
};
const eventLabelKey = kind => LABEL_KEYS[kind];
/** What a kind is called on the band: "MIX", "Call", "演唱", "提示". */ function eventLabel(kind, t) {
  if (!Object.hasOwn(LABELS, kind)) return kind;
  return typeof t === 'function' ? t(eventLabelKey(kind)) : say(eventLabelKey(kind), LABELS[kind]);
}
const echoLabel = () => say(eventLabelKey('echo'), '跟唱');
/** Use the first entry for each ID. Keep slot spelling and singer colours consistent throughout a chart. */
function displayMembers(roster, displayColor = legibleColor) {
  let index;
  function lookup() {
    if (index) return index;
    index = new Map();
    for (const { id, name, color } of roster || []) if (!index.has(id)) index.set(id, { name, color });
    return index;
  }
  const singers = ids =>
    (ids || []).flatMap(id => {
      const member = lookup().get(id);
      if (!member || Number.isNaN(id)) return [];
      member.ink ??= displayColor(member.color);
      return [{ id, name: member.name, color: member.ink }];
    });
  const fill = members => {
    let joined;
    return text => {
      if (isString(text) && !/[{}]/.test(text)) return text;
      const tokens = cheer.parseSlots(text);
      if (!tokens) return text;
      const names = lookup();
      return tokens
        .map(token => {
          if (Object.hasOwn(token, 'literal')) return token.literal;
          if (token.name !== null) return names.get(token.name)?.name ?? '';
          return (joined ??= (members || [])
            .filter(id => names.has(id))
            .map(id => names.get(id).name)
            .join(cheer.NAME_JOIN));
        })
        .join('');
    };
  };
  return { singers, fill };
}
const bands = [false, true].map(high =>
  cheer.rowView(['id', 'name', 'color'], roster => displayMembers(roster, hex => legibleColor(hex, high)))
);
const bandMembers = (roster, high) => bands[high ? 1 : 0](roster),
  slotFiller = (members, roster) => bandMembers(roster).fill(members);
const fillSlots = (text, members, roster) => slotFiller(members, roster)(text),
  spokenText = (event, fill) => (isString(event.text) ? fill(event.text) : '');
const characters = text => [...graphemes(text)],
  shortCue = text => (text.length <= 8 ? text : graphemePrefix(text, 8, () => 1, '…'));
function entryForText(library, text, preferred, builtInOnly = false) {
  if (preferred && preferred.text === text) return preferred;
  return suggest
    .libraryEntries(library)
    .find(entry => entry.text === text && (!builtInOnly || entry.scope !== 'artist'));
}
/** A reference can name an event even when its text has changed (§4.3). */ function eventName(event, library) {
  const own = isString(event.name) ? cheer.trimmed(event.name) : '';
  return own || (suggest.mixEntry(library, event.mixRef) ?? entryForText(library, event.text))?.name || '';
}
const titleWords = {
  echo: () => echoLabel() || null,
  label: eventLabel,
  titled: (kind, text) => say('editor.kind.titled', '{kind}：{text}', { kind, text }),
};
/** Countdown and spoken titles follow §4.3. Prefer the explicit name or library entry to an excerpt. */
function eventTitle(event, chart, library, words = titleWords, filled) {
  const named = event.echo === true ? words.echo() : eventName(event, library) || null;
  if (named !== null) return named;
  const text = filled ?? spokenText(event, slotFiller(event.members, chart?.members));
  if (event.kind === 'mix') {
    const chant = cheer.words(text);
    if (chant.length) return chant.slice(0, 2).join('') + (chant.length > 2 ? '…' : '');
  }
  const label = words.label(event.kind);
  return text && (event.kind === 'call' || event.kind === 'note') ? words.titled(label, shortCue(text)) : label;
}
/** Member marks require 3:1 against black or 4.5:1 with increased contrast. */ function parseColor(hex) {
  const color = isString(hex) && hex.trim().startsWith('#') && normalizedColor(hex); // Only the band requires a leading hash.
  return color ? [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255) : [1, 1, 1];
}
function contrast(color) {
  const linear = value => (value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4));
  const luminance = 0.2126 * linear(color[0]) + 0.7152 * linear(color[1]) + 0.0722 * linear(color[2]);
  return (luminance + 0.05) / 0.05;
}
/** WCAG contrast of a `#rgb` / `#rrggbb` colour against black (anything else reads as white). */ const contrastOnBlack =
  hex => contrast(parseColor(hex));
/** Return lowercase #rrggbb, checking contrast again after rounding to display bytes. */ function legibleColor(
  hex,
  increasedContrast = false
) {
  const color = parseColor(hex),
    target = increasedContrast ? 4.5 : 3;
  for (let mix = 0; mix < 1; mix += 0.05) {
    const candidate = color.map(channel => channel + (1 - channel) * mix);
    if (contrast(candidate) < target) continue;
    const bytes = candidate.map(channel => Math.round(channel * 255));
    if (mix && contrast(bytes.map(value => value / 255)) < target) continue; // Rounding can reduce contrast again.
    return '#' + bytes.map(value => value.toString(16).padStart(2, '0')).join('');
  }
  return '#ffffff';
}

// The band.
function echoText(event, chart, context) {
  const { lyrics, echoes, userOffset } = context;
  if (!Array.isArray(lyrics?.lines) || !lyrics.lines.length) return '';
  const { lines } = lyrics,
    lyricOffset = finite(lyrics.offset) ? lyrics.offset : 0,
    { start, end } = event,
    offset = offsetOf(chart),
    saved = echoes?.get(event);
  const matches = row =>
    row?.lines === lines && row.offset === offset && row.lyricOffset === lyricOffset && row.userOffset === userOffset;
  if (matches(saved) && saved.start === start && saved.end === end) return saved.text;
  const words = [],
    take = (line, seconds) => {
      if (!(seconds > 0.05)) return;
      const { text } = line;
      if (isString(text) && !cheer.isBlank(text)) words.push(text);
    };
  if (matches(context.index)) context.index.visit(start, end, take);
  else {
    // Don't build an index for a song with a single sing-along.
    const cheerTime = time => time - lyricOffset + offset + userOffset,
      rows = echoes && context.scanned ? [] : null;
    lines.forEach((line, i) => {
      const at = line.start,
        next = lines[i + 1]?.start,
        duration = finite(line.end) && line.end > at ? line.end - at : 4.8;
      const from = cheerTime(at),
        to = cheerTime(next != null && next > at ? next : at + duration);
      if (!(to > from)) return;
      take(line, Math.min(to, end) - Math.max(from, start));
      if (rows) rows.push({ start: from, end: to, line, i });
    });
    if (rows) context.index = { lines, offset, lyricOffset, userOffset, visit: echoVisits(rows) };
    context.scanned = true;
  }
  const text = words.join(' / ');
  echoes?.set(event, { lines, start, end, offset, lyricOffset, userOffset, text });
  return text;
}
function echoVisits(rows) {
  // The player's snapshot is fixed. Seek by time but show overlapping lines in their original order.
  const ordered = rows.every((row, i) => !i || rows[i - 1].start <= row.start);
  if (!ordered) rows.sort((a, b) => a.start - b.start);
  const visit = suggest.overlapping(rows);
  if (ordered) return (start, end, take) => visit(start, end, (i, seconds) => take(rows[i].line, seconds));
  return (start, end, take) => {
    const matches = [];
    visit(start, end, (i, overlap) => matches.push([rows[i], overlap]));
    matches.sort(([a], [b]) => a.i - b.i);
    for (const [row, overlap] of matches) take(row.line, overlap);
  };
}
/** Prefer valid event readings, then library readings for the actual chant text. */ function shownReadings(
  event,
  library
) {
  if (!hasWords(event)) return null;
  if (event.readings && cheer.readingsFit(event.readings, event)) return event.readings;
  // An older mixRef can survive a text change. The old opening of スタンダードMIX now belongs to standard-yossha.
  const entry = entryForText(library, event.text, suggest.mixEntry(library, event.mixRef));
  return entry ? entry.readings : null;
}
const EDITED_MARK = '（改）'; // §4.3 gives mixRef priority over text. Drop stale references on edit and restore them on an exact match.
const editedName = entry => (cheer.length(entry.name + EDITED_MARK) <= 32 ? entry.name + EDITED_MARK : null);
/** Find a built-in entry by exact words or recover the origin of an edited copy from its reference or marked name. */
function libraryOrigin(event, library) {
  if (!hasWords(event)) return null;
  // An artist MIX is named by its own `name` (mixEvent), which this does not rewrite.
  const referenced = event.kind === 'mix' ? suggest.mixEntry(library, event.mixRef) : null,
    same = entryForText(library, event.text, referenced, true);
  if (same) return { entry: same, edited: false };
  let from = referenced;
  if (!from && isString(event.name) && event.name.endsWith(EDITED_MARK)) {
    const base = event.name.slice(0, -EDITED_MARK.length);
    from = suggest.libraryEntries(library).find(entry => entry.scope !== 'artist' && entry.name === base);
  }
  return from ? { entry: from, edited: true } : null;
}
const copyReadings = readings => clone(cheer.readingsForFile(readings));
/** Restore matching references and readings. Undefined fields remove stale names, references or timing. */
function retextPatch(event, text, library) {
  const patch = { text };
  if (!hasWords(event) || text === event.text) return patch; // Safari can send both compositionend and input for the same text.
  const before = libraryOrigin(event, library),
    auto = before ? editedName(before.entry) : null,
    ownAuto = auto !== null && event.name === auto;
  const exact = entryForText(library, text, before?.entry, true);
  if (exact) {
    // §4.3: a mixRef names a built-in MIX, so a MIX typed to a call's text gets none.
    if (event.kind === 'mix') patch.mixRef = exact.kind === 'mix' ? 'tradition:' + exact.id : undefined;
    if (ownAuto) patch.name = undefined;
    if (exact.readings && !(event.readings && cheer.readingsFit(event.readings, { ...event, text })))
      patch.readings = copyReadings(exact.readings);
  } else {
    if (before && event.kind === 'mix') patch.mixRef = undefined;
    if (auto && (ownAuto || !isString(event.name) || cheer.isBlank(event.name))) patch.name = auto;
    if (event.readings && !cheer.readingsFit(event.readings, { ...event, text })) patch.readings = undefined;
  }
  if (Array.isArray(event.steps) && event.steps.length !== cheer.wordCount(text)) patch.steps = undefined;
  return patch;
}
/** Keep the remaining absolute word times and readings. Removing the first word advances the start. */
function removeWordPatch(event, index, library) {
  if (!hasWords(event)) return null;
  const words = cheer.words(event.text);
  if (words.length < 2 || !Number.isInteger(index) || index < 0 || index >= words.length) return null;
  const without = list => list.filter((_, i) => i !== index),
    patch = retextPatch(event, without(words).join(''), library);
  const kept = without(suggest.effectiveSteps(event, words.length)),
    start = index === 0 ? ms(event.start + kept[0]) : event.start;
  const shift = start - event.start,
    steps = kept.map(step => Math.max(0, ms(step - shift))),
    length = event.end - start;
  if (start !== event.start) patch.start = start;
  patch.steps = steps.every((step, i) => step >= 0 && step < length && (i === 0 || steps[i - 1] < step))
    ? steps
    : undefined;
  if (patch.readings === undefined) {
    const readings = shownReadings(event, library),
      trimmed = readings ? copyReadings(readings) : {};
    for (const key of Object.keys(trimmed)) trimmed[key] = without(trimmed[key]);
    patch.readings = Object.keys(trimmed).length ? trimmed : undefined;
  }
  return patch;
}
/** The list needs the same words and timing as the band, without titles, colours or readings. */ function spokenCue(
  event,
  fill
) {
  const text = spokenText(event, fill);
  if (!text) return null;
  const words = cheer.words(event.text).map(fill),
    steps = suggest.effectiveSteps(event, words.length).map(step => event.start + step);
  return { label: eventLabel(event.kind), text, words, steps };
}
function bandItem(event, chart, time, context) {
  const { kind, start, end, members } = event,
    echo = event.echo === true,
    fill = context.fill(members);
  let cue;
  if (echo) {
    const text = echoText(event, chart, context);
    cue = { label: echoLabel(), text, words: text ? [text] : [], steps: text ? [start] : [] };
  } else cue = spokenCue(event, fill);
  if (!cue) return null;
  const { label, text, words, steps } = cue;
  return {
    kind,
    echo,
    label,
    text,
    singers: context.singers(members),
    start,
    end,
    words,
    steps,
    activeWord: suggest.activeWord(steps, 0, time),
    ...wordReadings(event, context.library, fill),
    title: eventTitle(event, chart, context.library, titleWords, echo ? undefined : text),
  };
}
function hintWindow(practice, lead, hint) {
  const everyday = finite(hint) ? Math.max(COUNTDOWN_SECONDS, hint) : DEFAULT_HINT_LEAD;
  return practice && finite(lead) ? Math.max(everyday, lead) : everyday;
}
/** The last active part supplies singers. Practice includes notes in previews. Singers alone need no plate. */
const bandItems = (chart, time, options) => bandFrames(chart, options)(time);
/** One reader per immutable song and display configuration. Reuse only while every visible value still matches. */
function bandFrames(
  chart,
  {
    lead = 0,
    library = null,
    lyrics = null,
    echoes,
    practice = false,
    hint = DEFAULT_HINT_LEAD,
    increasedContrast = false,
    userOffset = 0,
  } = {}
) {
  const context = {
    ...bandMembers(chart.members, increasedContrast),
    library,
    lyrics,
    echoes,
    userOffset: finite(userOffset) ? userOffset : 0,
  };
  const window = hintWindow(practice, lead, hint),
    showAt = Math.max(finite(lead) ? lead : 0, COUNTDOWN_SECONDS);
  let inputs, last;
  return time => {
    const t = finite(time) ? time : 0,
      { active, next } = bandWindow(chart.events || [], t, practice),
      delay = next && next.start - t;
    const preview = next && delay <= window ? next : null,
      seconds = preview && Math.max(1, Math.ceil(delay)),
      show = practice && delay <= showAt;
    const key = [preview, seconds, show, ...active],
      unchanged = item => item.activeWord === suggest.activeWord(item.steps, 0, t);
    if (
      last &&
      key.length === inputs.length &&
      key.every((v, i) => v === inputs[i]) &&
      last.current.every(unchanged) &&
      (!last.upcoming || unchanged(last.upcoming))
    )
      return last;
    const part = active.findLast(event => event.kind === 'part'),
      singers = part ? context.singers(part.members) : [];
    const current = active
      .filter(event => event.kind !== 'part')
      .map(event => bandItem(event, chart, t, context))
      .filter(Boolean);
    const upcoming = preview && bandItem(preview, chart, t, context),
      countdown = upcoming && seconds;
    inputs = key;
    last = {
      singers,
      current,
      upcoming,
      countdown,
      showsUpcomingText: !!upcoming && show,
      imminent: countdown !== null && countdown <= COUNTDOWN_SECONDS,
      isEmpty: !singers.length && !current.length && upcoming === null,
      needsPlate: current.length > 0 || upcoming !== null,
    };
    return last;
  };
}
/** Omit changing seconds so screen readers announce the final countdown only once. */ function accessibilityLabel(
  band
) {
  const parts = [];
  if (band.singers.length)
    parts.push(
      say('editor.band.singers', '演唱：{names}', {
        names: band.singers.map(singer => singer.name).join(say('editor.share.note.nameJoin', '、')),
      })
    );
  for (const item of band.current)
    parts.push(
      item.text ? say('editor.kind.titled', '{kind}：{text}', { kind: item.label, text: item.text }) : item.label
    );
  const next = band.upcoming;
  if (next) {
    const head = band.imminent
      ? say('editor.band.imminent', '{title} 即将开始', { title: next.title })
      : say('editor.band.next', '下一条，{title}', { title: next.title });
    const extra = band.showsUpcomingText && next.text && !next.title.includes(next.text);
    parts.push(extra ? say('editor.kind.titled', '{kind}：{text}', { kind: head, text: next.text }) : head);
  }
  return parts.length ? parts.join(say('editor.band.join', '。')) : say('editor.band.empty', '应援：暂无');
}
/** Show every spoken word. For wordless cues use the short title without repeating the name. */ function watchRow(
  event,
  chart,
  library,
  cue
) {
  const name = eventName(event, library);
  const full =
    cue?.text ??
    (event.echo !== true &&
      CUE_KINDS.includes(event.kind) &&
      spokenText(event, slotFiller(event.members, chart?.members)));
  const text = full || eventTitle(event, chart, library);
  return { name: name === text ? '' : name, text };
}
/** A sing-along points to the lyric above it and has no text of its own. */ function watchCues(items, chart) {
  const { fill } = bandMembers(chart?.members);
  return items
    .filter(item => CUE_KINDS.includes(item?.event?.kind))
    .sort((a, b) => a.event.start - b.event.start)
    .flatMap(({ event, index }) => {
      const { kind, start, end } = event,
        members = Array.isArray(event.members) ? event.members : [];
      if (event.echo === true) return { index, kind, label: echoLabel(), text: '', members };
      const cue = spokenCue(event, fill(event.members));
      return cue ? { index, kind, ...cue, members, start, end } : [];
    });
}
module.exports = {
  DEFAULT_COMPENSATION,
  MINIMUM_HOLD,
  SNAP_TOLERANCE,
  DEFAULT_GENERATOR,
  DEFAULT_HINT_LEAD,
  COUNTDOWN_SECONDS,
  PERMISSION_TITLES,
  SOURCE_TITLES,
  useWords,
  permissionTitle,
  tapSummary,
  memberHint,
  memberDropIndex,
  memberKeyIndex,
  memberIndex,
  resolveKey,
  memberPosition,
  memberPositionAt,
  normalizedColor,
  DIGIT_MEMBERS,
  newChart,
  defaultLength,
  parseDuration,
  parseVideoStart,
  clampedCompensation,
  calibrationReaction,
  wordTaps,
  wordTapLeadIn,
  wordTapPrompt,
  tappableCount,
  wordTappable,
  kindPatch,
  tKeyAction,
  wordTapWords,
  edgeSteps,
  serialize,
  validateChart,
  localSave,
  copyLocalDraft,
  sortedEvents,
  sourceTitle,
  shareNote,
  reviewForSharing,
  shareOrigin,
  formSources,
  sourceFormRows,
  shareFormRows,
  editSourceRows,
  rebindSourceRows,
  followSourceRows,
  savedFormRows,
  shareCredits,
  prepareForSharing,
  saveShareCredits,
  eventLabel,
  eventLabelKey,
  fillSlots,
  slotFiller,
  displayMembers,
  eventName,
  eventTitle,
  libraryOrigin,
  retextPatch,
  removeWordPatch,
  legibleColor,
  contrastOnBlack,
  bandItems,
  bandFrames,
  accessibilityLabel,
  watchRow,
  watchCues,
  activeAt,
  characters,
  same,
};
