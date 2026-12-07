// Lyric loading and display, the following list and the band of current cheers.
import { rows } from '/editor/app-timeline.js';
import { V, $, root, transport, SPRING, lyricLines, duration, state, E, chart, cheerTime, songBegun, t, L, drafts, LYRICS_KEY, updateSong, hasAudio, cheerLang, documentDraft } from '/editor/app.js';
import { reducedMotion } from '/editor/app-motion.js';
import { graphemes, splitInk, paintInk, settleInk } from '/editor/app-ink.js';
import { clear, h, formatClock } from '/editor/dom.js';
import { status, statusWord } from '/editor/app-status.js';
import lib from '/editor/lib.js';
import { memberColor } from '/editor/app-members.js';
import { renderVideo, manual } from '/editor/app-video.js';
import { changed, sourceUnchanged } from '/editor/app-drafts.js';

const BAND_LEAD = 5;

// ---------------------------------------------------------------------------------------------
// The lyric list, as Liveglow's 歌词 view (lib/lyricsview.js): it moves to the next row 0.3 s
// early, the focus row sits at 30% of the list, rows below follow as a wave on a no-bounce spring,
// every lyric is a dim ink and the sung part fills to full ink — word by word with word timing,
// otherwise a smooth sweep. A manual scroll holds the list for 4 s. Reduce Motion: no movement,
// the whole line lights at once.

export const follow = { focus: null, manualAt: -Infinity, fill: null };

export const lyricsBox = () => document.querySelector('.ed-lyrics');

/** The row a time falls in, without the lead (for recording marks). */
export function rowAt(pos) {
  let found = -1;
  for (let i = 0; i < rows.length; i++) if (rows[i].start <= pos + 0.02) found = i;
  return found;
}

export function syncFocus(pos, { force = false, reposition = true } = {}) {
  const focus = V.focusIndex(rows.map(row => row.start), pos);
  if (!force && focus === follow.focus) return;
  const previous = follow.focus;
  follow.focus = focus;
  const list = $('timeline');
  for (const node of list.querySelectorAll('.row.focus')) node.classList.remove('focus');
  if (previous !== null && previous !== focus) settleFill(previous);
  const node = focus >= 0 ? list.querySelector(`[data-row="${focus}"]`) : null;
  if (node) node.classList.add('focus');
  prepareFill(focus);
  if (!reposition) return;
  const now = performance.now() / 1000;
  if (!V.resumesFollowing(follow.manualAt, now)) return;
  list.classList.remove('browsing');
  const box = lyricsBox();
  if (!box) return;
  // A hidden row has no place of its own (its offsetTop reads 0, which sent the list to its top
  // at every interlude that holds a cheer while watching): the list is placed by the row before it.
  const placed = V.anchorRow(focus, i => { const row = list.children[i]; return !!row && row.offsetParent !== null; });
  const atStart = root.dataset.phone && root.dataset.phSeg && transport.paused && pos <= 0;
  const anchor = !root.dataset.phone && root.dataset.mode === 'edit' ? 0.15 : 0.3;
  const row = placed >= 0 ? list.children[placed] : null;
  const target = row && !atStart ? V.anchorScroll(row.offsetTop, box.clientHeight, anchor, row.offsetHeight, box.clientHeight - coveredBelow(box)) : 0;
  // A rebuild or a long jump re-anchors at once; a line change while playing moves on the spring.
  const animated = !force && !reducedMotion() && !transport.paused && Math.abs(target - box.scrollTop) < box.clientHeight * 2;
  moveList(box, target, focus, animated);
}

/** How much of the list's foot the bar lies over: a phone held sideways runs the list on under it. */
function coveredBelow(box) {
  const list = box.getBoundingClientRect(), bar = root.querySelector('.transport').getBoundingClientRect();
  if (!bar.height || bar.left >= list.right || bar.right <= list.left) return 0;
  return Math.max(0, Math.min(box.clientHeight, list.bottom - bar.top));
}

/** Scrolls to `target` and, when animated, lets each nearby row travel from where it was. */
function moveList(box, target, focus, animated) {
  const before = box.scrollTop;
  if (Math.abs(target - before) < 1) return;
  box.scrollTop = target;
  const delta = box.scrollTop - before;
  if (!animated || !delta) return;
  const top = box.scrollTop - box.clientHeight, bottom = box.scrollTop + box.clientHeight * 2;
  for (const node of $('timeline').querySelectorAll('.row')) {
    if (node.offsetTop < top || node.offsetTop > bottom) continue;
    // Interrupt a running move where it is, so a quick second change never jumps.
    let carry = 0;
    for (const running of node.getAnimations()) {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(node).transform);
      carry = matrix.m42;
      running.cancel();
      break;
    }
    const index = Number(node.dataset.row);
    node.animate([{ transform: `translateY(${delta + carry}px)` }, { transform: 'translateY(0)' }],
      { duration: SPRING.duration, easing: SPRING.easing, delay: V.staggerDelay(index, focus) * 1000, fill: 'backwards' });
  }
}

/** Splits the focus lyric into characters and measures them, once per focus change. */
function prepareFill(index) {
  follow.fill = null;
  const row = rows[index];
  const node = index >= 0 ? $('timeline').querySelector(`[data-row="${index}"] .text`) : null;
  if (!row || row.kind !== 'line' || !node) return;
  const chars = graphemes(row.line.text);
  const ink = splitInk(node, chars);
  let words = null;
  if (row.line.words && row.line.words.length) {
    words = V.wordRanges(row.line.words.map(word => ({ start: word.start, end: word.end, count: graphemes(word.text).length })), row.end);
    if (words[words.length - 1].to !== chars.length) words = null;
  }
  const lines = lyricLines();
  const lineSweep = words ? null : V.sweep(lines, row.lineIndex, duration());
  follow.fill = { index, ...ink, words, lineSweep, feather: V.feather(ink.size) };
}

/** Sets each character's ink for the current time; only changed values touch the page. */
export function updateFill(pos) {
  const fill = follow.fill;
  if (fill) paintInk(fill, pos >= rows[fill.index].start - 0.02, V.fillInks, pos);
}

/** The line just sung eases back to the dim ink. */
function settleFill(index) {
  const node = $('timeline').querySelector(`[data-row="${index}"] .text`);
  if (node && rows[index]?.kind === 'line') settleInk(node, rows[index].line.text);
}

/** A manual scroll of the list holds it where the listener left it for a while. */
export function noteManualScroll() {
  follow.manualAt = performance.now() / 1000;
  $('timeline').classList.add('browsing');
}


// ---------------------------------------------------------------------------------------------
// The band: what a listener sees at this moment, as the app shows it during playback.

let bandKey = '';
const increasedContrast = () => matchMedia('(prefers-contrast: more)').matches;
export function renderBand(pos) {
  const band = $('band');
  if (!state.ed) return;
  const view = E.bandItems(chart(), cheerTime(pos), { lead: BAND_LEAD, library: state.library, lyrics: state.lyrics, increasedContrast: increasedContrast() });
  // What comes next and its countdown still show before the song starts.
  if (!songBegun(pos)) { view.current = []; view.singers = []; }
  // Rebuilt only when what it shows changes, not on every frame.
  const key = JSON.stringify([view, transport.ready, state.display, root.dataset.mode]);
  if (key === bandKey) return;
  bandKey = key;
  clear(band);
  // Readings above or below the words need a taller row; the height follows the choice, not the cheer.
  band.dataset.readings = state.display && (state.display.kana || state.display.romaji) ? 'on' : 'off';
  if (view.singers && view.singers.length) {
    band.append(h('span', { class: 'item singing', style: { '--member': memberColor([view.singers[0].id]) || view.singers[0].color } },
      h('span', { class: 'kind meta' }, t('editor.kind.part')), view.singers.map(singer => singer.name).join(t('editor.timeline.memberSeparator'))));
  }
  const show = state.display;
  for (const item of view.current || []) {
    const color = item.singers && item.singers[0] ? memberColor([item.singers[0].id]) || item.singers[0].color : null;
    const words = item.words && item.words.length ? item.words : [item.text];
    const columns = words.map((word, i) => V.rubyColumn(word, item.kana?.[i], item.romaji?.[i], show));
    // The cheer's words in the language the list gives them (app-cue-fill.js); romaji alone are Japanese in Latin letters.
    const lang = cheerLang(item.text);
    band.append(h('span', { class: 'item', style: color ? { '--member': color } : undefined },
      h('span', { class: 'kind meta' }, item.label),
      columns.map((column, i) => h('span', { class: i === item.activeWord ? 'w on' : i < item.activeWord ? 'w past' : 'w' },
        h('span', { class: 'orig', lang: !show.original && !show.kana && item.romaji?.[i] ? 'ja-Latn' : lang },
          column.segments.map(segment => segment.ruby
            ? h('ruby', {}, segment.base, h('rt', {}, segment.ruby))
            : segment.base)),
        column.romaji ? h('span', { class: 'romaji', lang: 'ja-Latn' }, column.romaji) : null))));
  }
  if (view.upcoming) {
    const title = view.upcoming.title || view.upcoming.text || '';
    const next = t.rich('editor.band.upcoming', ['title'], { title });
    band.append(h('span', { class: 'next' }, next.map(part => part.tag ? h('span', { lang: cheerLang(title) }, part.children.map(child => child.text)) : part.text)),
      view.countdown !== null ? h('span', { class: 'count' }, view.imminent ? String(view.countdown) : t('editor.band.inSeconds', { count: view.countdown })) : null);
  }
  // Nothing under way and nothing ahead: the band stays, empty and the same height; a standing explanation
  // there would say nothing. Only the step still missing before anything can play is said.
  if (!band.childNodes.length && !transport.ready) band.append(h('span', { class: 'idle' }, t('editor.band.needSource')));
  fitBand(band);
}

/** Watching, the band keeps one height: what does not fit is set smaller (down to 1 rem), not cut off. */
function fitBand(band) {
  band.style.removeProperty('font-size');
  if (root.dataset.mode !== 'watch') return;
  // A phone's band starts smaller and has less room beside a player in landscape: it only steps down.
  for (const size of root.dataset.phone ? ['--cb-type-input', '--cb-type-body'] : ['--cb-type-title', '--cb-type-input', '--cb-type-body']) {
    if (band.scrollHeight <= band.clientHeight + 1) break;
    band.style.fontSize = `var(${size})`;
  }
}

// ---------------------------------------------------------------------------------------------
// Lyrics dialog: paste, import a file, or look up LRCLIB on request.

export let lyricsDocument;
// The no-lyrics line's button, when the dialog was opened from it: the focus goes back there when it closes.
let openedFrom = null;
export function openLyrics() {
  // The dialog takes over: a lookup still running from the no-lyrics line is dropped.
  state.lyricsLookup?.abort();
  openedFrom = null;
  lyricsDocument = state.ed;
  $('lyrics-text').value = state.lyricsText;
  $('lyrics-result').textContent = '';
  state.lyricsDuration = null;
  renderCandidates(null);
  $('lyrics-dialog').returnValue = '';
  $('lyrics-dialog').showModal();
}

/** Lyrics as the page holds them: LRC when any line has a time, else plain lines; null for blank text. */
export function parsedLyrics(text) {
  if (!text.trim()) return null;
  const parsed = L.parseLRC(text);
  return parsed.lines.some(line => Number.isFinite(line.start)) ? parsed : L.parsePlain(text);
}

/**
 * Keeps the lyrics now loaded for this chart's song as it is named now, so they come back when that song is
 * opened again. Returns 'kept', or why not: 'unknown' (restored lyrics that may be another song's), 'unnamed'
 * (no title and artist yet), 'refused' (this browser's storage would not take them).
 */
export function keepSongLyrics() {
  if (!state.lyricsOwned) return 'unknown';
  const key = L.songLyricsKey(chart().song);
  if (!key) return 'unnamed';
  return drafts.updateJSON(LYRICS_KEY, old => L.rememberSongLyrics(old, key, state.lyricsText, Date.now())).ok
    ? 'kept' : 'refused';
}
export function setLoadedLyrics(text, owned = true, assigned = true) {
  state.lyricsAssigned = assigned;
  state.lyricsText = text;
  state.lyrics = parsedLyrics(text);
  state.lyricsOwned = owned;
  state.suggestions = null;
}

export function applyLyrics(text, { restoring = false, owned = true } = {}) {
  setLoadedLyrics(text, owned);
  const timed = !!state.lyrics && state.lyrics.lines.some(line => Number.isFinite(line.start));
  if (!restoring && timed && state.lyrics.meta) {
    const song = chart().song;
    const patch = {};
    if (!song.title && state.lyrics.meta.ti) patch.title = state.lyrics.meta.ti;
    if (!song.artist && state.lyrics.meta.ar) patch.artist = state.lyrics.meta.ar;
    if (Object.keys(patch).length) updateSong(patch, 'song');
  }
  // With no audio and no length yet, the length comes with the lyrics: the record picked online,
  // the file's own length tag, or a guess from its last line that the maker should check.
  let lengthNote = '';
  if (!restoring && state.lyrics && !chart().song.duration && !hasAudio()) {
    const picked = state.lyricsDuration && state.lyricsDuration.text === text ? state.lyricsDuration.duration : null;
    const guess = picked ? { duration: picked, source: 'picked' } : lyricLines().length ? L.durationFromLyrics(state.lyrics) : null;
    if (guess) {
      updateSong({ duration: guess.duration }, 'song');
      lengthNote = t(guess.source === 'lastLine' ? 'editor.status.lyrics.durationEstimated' : 'editor.status.lyrics.durationSet', {
        duration: formatClock(guess.duration),
      });
    }
  }
  state.lyricsDuration = null;
  const kept = restoring ? null : keepSongLyrics();
  // Lyrics are not part of the file: kept for the song (above) on the published file, unchanged and with no draft
  // of it yet, they write no draft, so the address goes on opening the published file and its later versions and
  // the lyrics come back with the song. When this browser would not keep them for the song, a draft keeps them.
  changed({ save: !restoring && !(kept === 'kept' && sourceUnchanged() && !documentDraft.current) });
  // "对齐首句" comes and goes with synced lyrics.
  if (state.video) renderVideo();
  const count = state.lyrics ? state.lyrics.lines.length : 0;
  // Without audio or a video, say that the play button now runs the lyrics on the page's own clock.
  const silentNote = lyricLines().length && transport.kind === 'silent' && transport.ready && !manual() ? t('editor.status.lyrics.silentPlayback') : '';
  const message = !count ? t('editor.status.lyrics.cleared')
    : lyricLines().length ? t('editor.status.lyrics.timed', { count, lengthNote, silentNote })
      : t('editor.status.lyrics.plain', { count });
  if (kept === 'refused') { status(statusWord('editor.drafts.lyrics'), true); return; }
  status(message, true, { brief: !count || (lyricLines().length > 0 && !lengthNote && !silentNote), kind: 'done' });
}

/** The records an online search found when the song's length is not known yet; picking one fills the box. */
function renderCandidates(list) {
  const box = $('lyrics-candidates');
  clear(box);
  $('lyrics-candidates-note').hidden = !(list && list.length);
  if (!list) return;
  for (const found of list) {
    const parts = [found.title, found.artist, found.album, found.duration ? formatClock(found.duration) : t('editor.lyrics.unknownDuration'), t(found.synced ? 'editor.lyrics.timed' : 'editor.lyrics.untimed')].filter(Boolean);
    box.append(h('li', {}, h('button', { type: 'button', class: 'ph-list-action', onclick: () => {
      const record = L.fromLRCLIB(found.record);
      const text = record.synced || record.plain || '';
      $('lyrics-text').value = text;
      state.lyricsDuration = found.duration ? { duration: found.duration, text } : null;
      const length = found.duration ? t('editor.lyrics.duration', { duration: formatClock(found.duration) }) : t('editor.lyrics.unknownDuration');
      $('lyrics-result').textContent = t(found.synced ? 'editor.lyrics.candidateTimed' : 'editor.lyrics.candidatePlain', { length });
    } }, parts.join(t('editor.lyrics.candidateSeparator')))));
  }
}

// Use the same cancellation slot as online lookup so the latest selection wins.
export async function importLyricsFile(input, karaoke) {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  state.lyricsLookup?.abort();
  const request = new AbortController();
  state.lyricsLookup = request;
  const field = $('lyrics-text'), before = field.value;
  const current = () => !request.signal.aborted && field.value === before && $('lyrics-dialog').open;
  renderCandidates(null);
  try {
    if (karaoke && file.size > lib.karaoke.MAX_ASS_BYTES) throw new Error(t('editor.lyrics.subtitleTooLarge'));
    const text = karaoke ? lib.karaoke.decodeASS(new Uint8Array(await file.arrayBuffer())) : await file.text();
    if (!current()) return;
    const result = karaoke ? lib.karaoke.convertASS(text, before) : null;
    field.value = result ? result.text : text;
    state.lyricsDuration = null;
    const shift = result?.offset;
    $('lyrics-result').textContent = !result ? '' : shift
      ? t(shift < 0 ? 'editor.lyrics.importEarlier' : 'editor.lyrics.importLater', {
        count: result.lines, seconds: Math.abs(shift).toFixed(2),
      })
      : t('editor.lyrics.importOriginal', { count: result.lines });
  } catch (error) {
    if (current()) $('lyrics-result').textContent = error instanceof TypeError
      ? t('editor.lyrics.subtitleEncoding') : (error.message || t('editor.lyrics.fileReadFailed'));
  } finally {
    if (state.lyricsLookup === request) state.lyricsLookup = null;
  }
}

/** Waits `ms`, or less when `signal` fires; never rejects (lib/lyrics.js checks the signal after). */
function pauseFor(ms, signal) {
  return new Promise(resolve => {
    if (signal?.aborted) { resolve(); return; }
    const stop = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/**
 * One LRCLIB lookup for the chart's song as it is named now. As Liveglow does: no album in the exact lookup
 * (catalogues name albums differently). Then searches with the same matching rule as cheer files (spec §8),
 * widened to other spellings of the title and artist (lib/lyrics.js lookupLRCLIB), a few requests one after
 * another. It takes the shared cancellation slot: another lookup, a file import or opening the dialog drops it.
 * Output (a promise): `{ query, result }` with `result` as lookupLRCLIB gives it ('aborted' once dropped), or
 * null when the song has no title or artist (nothing is sent).
 */
async function searchLRCLIB() {
  const song = chart().song;
  if (!song.title || !song.artist) return null;
  const query = { title: song.title, artist: song.artist, duration: duration() || song.duration };
  state.lyricsLookup?.abort();
  const lookup = new AbortController();
  state.lyricsLookup = lookup;
  const options = { referrerPolicy: 'no-referrer', credentials: 'omit' };
  try {
    const result = await L.lookupLRCLIB(query, { fetch: (url, init) => fetch(url, init), sleep: pauseFor, signal: lookup.signal, options });
    return { query, result: lookup.signal.aborted ? { outcome: 'aborted' } : result };
  } catch {
    return { query, result: { outcome: lookup.signal.aborted ? 'aborted' : 'offline' } };
  } finally {
    if (state.lyricsLookup === lookup) state.lyricsLookup = null;
  }
}

/** Writes what `searchLRCLIB` found into the open dialog: the lyrics, the versions to choose from, or why not. */
function showLookupResult(found, before) {
  const say = text => { $('lyrics-result').textContent = text; };
  if (!found) { say(t('editor.lyrics.lookupNeedsSong')); return; }
  const { query, result } = found;
  if (result.outcome === 'aborted') return;
  if (result.outcome === 'candidates') {
    renderCandidates(result.candidates);
    // Without a length the maker picks one and its length comes along; with one, nothing matched for sure.
    if (!(query.duration > 0)) say(result.candidates.some(choice => choice.synced) ? '' : t('editor.lyrics.noTimedMatches'));
    else say(t('editor.lyrics.nearMatches'));
    return;
  }
  if (result.outcome === 'busy') { say(t('editor.lyrics.lookupBusy')); return; }
  if (result.outcome === 'offline') { say(t('editor.lyrics.lookupOffline')); return; }
  if (result.outcome === 'instrumental') { say(t('editor.lyrics.instrumental')); return; }
  const record = result.outcome === 'found' ? L.fromLRCLIB(result.record) : null;
  if (!record || (!record.synced && !record.plain)) {
    say(t(!(query.duration > 0) ? 'editor.lyrics.noMatchWithoutDuration' : 'editor.lyrics.noMatch'));
    return;
  }
  if ($('lyrics-text').value !== before) { say(t('editor.lyrics.preserveEdits')); return; }
  $('lyrics-text').value = record.synced || record.plain;
  say(t(record.synced ? 'editor.lyrics.foundTimed' : 'editor.lyrics.foundPlain'));
}

/** The dialog's "在线查找". */
export async function lookupLyrics() {
  if (!chart().song.title || !chart().song.artist) { showLookupResult(null); return; }
  $('lyrics-result').textContent = t('editor.lyrics.searching');
  renderCandidates(null);
  const before = $('lyrics-text').value;
  showLookupResult(await searchLRCLIB(), before);
}

/** Play takes the focus when the control that had it goes away; the menu's button while play cannot be used. */
function focusPlay() {
  ($('play').disabled ? $('more-button') : $('play')).focus();
}

/** The no-lyrics line's button while looking: it says so and is marked busy, but stays enabled so the focus stays. */
function setLooking(button, looking) {
  if (looking) button.setAttribute('aria-busy', 'true');
  else button.removeAttribute('aria-busy');
  // Its words are the text node the language switch writes to (site/locale.js): changed in place, not replaced.
  button.firstChild.data = t(looking ? 'editor.lyrics.searching' : 'editor.lyrics.lookup');
}

/**
 * "在线查找" on the line a chart without lyrics shows while watching: one lookup (searchLRCLIB) on this click,
 * never on opening a chart. A sure match with synced lyrics is used at once and kept for the song, and the focus
 * goes on to play, as the line goes away with it. Anything else (near matches, plain lyrics only, an
 * instrumental, nothing found, busy, offline, a song without a name) opens the lyrics dialog with that result in
 * it, without asking LRCLIB again; with versions to choose from, the first one has the focus. A click while
 * looking does nothing. The answer is dropped when the dialog, another lookup or another chart came first, or
 * lyrics were loaded or the song renamed meanwhile.
 */
export async function findLyricsForWatching() {
  const button = $('watch-lyrics-find');
  if (button.getAttribute('aria-busy') === 'true') return;
  const ed = state.ed, text = state.lyricsText;
  setLooking(button, true);
  const found = await searchLRCLIB();
  setLooking(button, false);
  // The answer is for the song as it was named when asked: renamed meanwhile, it is someone else's lyrics.
  const song = chart().song;
  const renamed = found && (found.query.title !== song.title || found.query.artist !== song.artist);
  if (found?.result.outcome === 'aborted' || state.ed !== ed || state.lyricsText !== text || renamed) return;
  const sure = found?.result.outcome === 'found' ? L.fromLRCLIB(found.result.record).synced : '';
  if (sure) {
    const active = document.activeElement;
    state.lyricsDuration = null;
    applyLyrics(sure);
    if (!active || active === button || active === document.body) focusPlay();
    return;
  }
  openLyrics();
  openedFrom = button;
  // Written once the dialog is shown, so a screen reader reads the result out.
  requestAnimationFrame(() => {
    if (!$('lyrics-dialog').open || lyricsDocument !== ed) return;
    showLookupResult(found, $('lyrics-text').value);
    $('lyrics-candidates').querySelector('button')?.focus();
  });
}

/**
 * The lyrics dialog has closed (after its lyrics were used or not). Opened from the no-lyrics line, the focus goes
 * back to that line's button, or on to play when lyrics now take the line away.
 */
export function lyricsDialogClosed() {
  const from = openedFrom;
  openedFrom = null;
  if (!from) return;
  if (from.checkVisibility()) from.focus();
  else focusPlay();
}

export function resetBandKey() { bandKey = ''; }
