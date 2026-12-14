// Lyric loading and display, the following list and the band of current cheers.
import { rows, focusStarts } from '/editor/app-timeline.js';
import {
  needsRender,
  V,
  $,
  root,
  transport,
  SPRING,
  bandLyrics,
  lyricLines,
  duration,
  state,
  E,
  chart,
  cheerTime,
  songBegun,
  t,
  L,
  drafts,
  LYRICS_KEY,
  missingSongFields,
  updateSong,
  hasAudio,
  cheerLang,
  documentDraft,
} from '/editor/app.js';
import { reducedMotion, paintedShift } from '/editor/app-motion.js';
import { graphemes, splitInk, paintInk, settleInk } from '/editor/app-ink.js';
import { clear, h, formatClock, focusInOverlay, optionalAttribute } from '/editor/dom.js';
import { notify, status } from '/editor/app-status.js';
import lib from '/editor/lib.js';
import { memberPalette } from '/editor/app-members.js';
import { renderVideo, manual } from '/editor/app-video.js';
import { changed, sourceUnchanged } from '/editor/app-drafts.js';
export const follow = { focus: null, manualAt: -Infinity, fill: null };
export const lyricsBox = () => document.querySelector('.ed-lyrics');
export function syncFocus(pos, { force = false, reposition = true } = {}) {
  const focus = V.focusIndex(focusStarts, pos);
  if (!force && focus === follow.focus) return;
  const previous = follow.focus;
  follow.focus = focus;
  const list = $('timeline');
  const rowNode = i => {
    // Watching uses the list item itself. Editing wraps the row for its movement animation.
    const item = list.children[i];
    return item?.classList.contains('row') ? item : item?.querySelector('.row');
  };
  if (previous !== null && previous !== focus) {
    rowNode(previous)?.classList.remove('focus');
    if (follow.fill) settleInk(follow.fill.node, rows[previous].line.text);
  }
  const node = rowNode(focus);
  node?.classList.add('focus');
  prepareFill(focus, node);
  if (!reposition || !V.resumesFollowing(follow.manualAt, performance.now() / 1000)) return;
  list.classList.remove('browsing');
  const box = lyricsBox();
  if (!box) return;
  // Hidden interlude rows report offsetTop zero. Anchor to the preceding row to avoid jumping to the top.
  const placed = V.anchorRow(focus, i => {
    const row = list.children[i];
    return !!row && row.offsetParent !== null;
  });
  const atStart = root.dataset.phone && root.dataset.phSeg && transport.paused && pos <= 0;
  const anchor = !root.dataset.phone && root.dataset.mode === 'edit' ? 0.15 : 0.3,
    row = placed >= 0 ? list.children[placed] : null;
  const target =
    row && !atStart
      ? V.anchorScroll(row.offsetTop, box.clientHeight, anchor, row.offsetHeight, box.clientHeight - coveredBelow(box))
      : 0;
  // A rebuild or a long jump re-anchors at once; a line change while playing moves on the spring.
  const animated =
    !force && !reducedMotion() && !transport.paused && Math.abs(target - box.scrollTop) < box.clientHeight * 2;
  moveList(box, target, focus, animated);
}
/** How much of the list's foot the bar lies over: a phone held sideways runs the list on under it. */
function coveredBelow(box) {
  const list = box.getBoundingClientRect(),
    bar = root.querySelector('.transport').getBoundingClientRect();
  return !bar.height || bar.left >= list.right || bar.right <= list.left
    ? 0
    : Math.max(0, Math.min(box.clientHeight, list.bottom - bar.top));
}
/** Scrolls to `target` and, when animated, lets each nearby row travel from where it was. */
function moveList(box, target, focus, animated) {
  const before = box.scrollTop;
  if (Math.abs(target - before) < 1) return;
  box.scrollTop = target;
  const delta = box.scrollTop - before;
  if (!animated || !delta) return;
  const top = box.scrollTop - box.clientHeight,
    bottom = box.scrollTop + box.clientHeight * 2;
  for (const node of $('timeline').querySelectorAll('.row')) {
    if (node.offsetTop < top || node.offsetTop > bottom) continue;
    const [running] = node.getAnimations(),
      carry = running ? paintedShift(node) : 0; // Restart at the current position to avoid a jump.
    running?.cancel();
    const index = Number(node.dataset.row);
    node.animate([{ transform: `translateY(${delta + carry}px)` }, { transform: 'translateY(0)' }], {
      duration: SPRING.duration,
      easing: SPRING.easing,
      delay: V.staggerDelay(index, focus) * 1000,
      fill: 'backwards',
    });
  }
}
/** Splits the focus lyric into characters and measures them, once per focus change. */
function prepareFill(index, element) {
  follow.fill = null;
  const row = rows[index],
    node = row?.kind === 'line' && element?.querySelector('.text');
  if (!node) return;
  const ink = splitInk(node, row.line.text),
    widths = ink.spans.map(mark => mark.getBoundingClientRect().width),
    edges = V.characterEdges(widths);
  const feather = V.feather(parseFloat(getComputedStyle(node).fontSize) || 16);
  const counts = row.line.words?.map(word => ({
    start: word.start,
    end: word.end,
    count: graphemes(word.text).length,
  }));
  let words = counts?.length ? V.wordRanges(counts, row.end) : null;
  if (words?.at(-1).to !== widths.length) words = null;
  const lineSweep = words ? null : V.sweep(lyricLines(), row.lineIndex, duration());
  follow.fill = { index, node, ...ink, words, finishes: V.wordFinishes(words), lineSweep, feather, widths, edges };
}
/** Sets each character's ink for the current time; only changed values touch the page. */
export function updateFill(pos) {
  const fill = follow.fill;
  if (fill) paintInk(fill, pos >= rows[fill.index].start - 0.02, pos);
}
/** A manual scroll of the list holds it where the listener left it for a while. */
export function noteManualScroll() {
  follow.manualAt = performance.now() / 1000;
  $('timeline').classList.add('browsing');
}
let bandFrame, shownBand;
const highContrast = matchMedia('(prefers-contrast: more)');
export const markedWords = (words, readings, active, language) =>
  words.map((word, i) => {
    const column = V.rubyColumn(word, readings.kana?.[i], readings.romaji?.[i], state.display);
    return h(
      'span',
      { class: i === active ? 'w on' : i < active ? 'w past' : 'w' },
      h(
        'span',
        { class: 'orig', lang: language(i) },
        column.segments.map(({ base, ruby }) => (ruby ? h('ruby', {}, base, h('rt', {}, ruby)) : base))
      ),
      column.romaji ? h('span', { class: 'romaji', lang: 'ja-Latn' }, column.romaji) : null
    );
  });
export function renderBand(pos) {
  if (!state.ed) return;
  const contrast = highContrast.matches,
    begun = songBegun(pos),
    show = state.display;
  if (
    needsRender(
      renderBand,
      chart(),
      state.library,
      state.lyrics,
      contrast,
      show,
      transport.ready,
      root.dataset.mode,
      begun
    )
  )
    bandFrame = E.bandFrames(chart(), { library: state.library, ...bandLyrics(), increasedContrast: contrast });
  const view = bandFrame(cheerTime(pos));
  if (view === shownBand) return;
  shownBand = view;
  const band = clear($('band'));
  band.dataset.readings = show?.kana || show?.romaji ? 'on' : 'off';
  const colors = memberPalette(),
    tint = ([first]) => first && { '--member': colors.get(first.id) || first.color };
  if (begun && view.singers.length)
    band.append(
      h(
        'span',
        { class: 'item singing', style: tint(view.singers) },
        h('span', { class: 'kind meta' }, t('editor.kind.part')),
        view.singers.map(singer => singer.name).join(t('editor.timeline.memberSeparator'))
      )
    );
  if (begun)
    for (const item of view.current) {
      // Until song start show only the preview and countdown.
      const words = item.words.length ? item.words : [item.text];
      const lang = cheerLang(item.text); // Match app-cue-fill.js. Romaji alone is Japanese in Latin script.
      band.append(
        h(
          'span',
          { class: 'item', style: tint(item.singers) },
          h('span', { class: 'kind meta' }, item.label),
          markedWords(words, item, item.activeWord, i =>
            !show.original && !show.kana && item.romaji?.[i] ? 'ja-Latn' : lang
          )
        )
      );
    }
  if (view.upcoming) {
    const title = view.upcoming.title || view.upcoming.text || '',
      next = t.rich('editor.band.upcoming', ['title'], { title });
    band.append(
      h(
        'span',
        { class: 'next' },
        next.map(part =>
          part.tag
            ? h(
                'span',
                { lang: cheerLang(title) },
                part.children.map(child => child.text)
              )
            : part.text
        )
      ),
      h(
        'span',
        { class: 'count' },
        view.imminent ? String(view.countdown) : t('editor.band.inSeconds', { count: view.countdown })
      )
    );
  }
  // Keep the idle band at full height. Only a missing source needs explanation.
  if (!band.childNodes.length && !transport.ready)
    band.append(h('span', { class: 'idle' }, t('editor.band.needSource')));
  fitBand(band);
}
/** Watching, the band keeps one height: what does not fit is set smaller (down to 1 rem), not cut off. */
function fitBand(band) {
  band.style.removeProperty('font-size');
  if (root.dataset.mode !== 'watch') return;
  // A phone's band starts smaller and has less room beside a player in landscape: it only steps down.
  for (const size of root.dataset.phone
    ? ['--cb-type-input', '--cb-type-body']
    : ['--cb-type-title', '--cb-type-input', '--cb-type-body']) {
    if (band.scrollHeight <= band.clientHeight + 1) break;
    band.style.fontSize = `var(${size})`;
  }
}
// Lyrics dialog: paste, import a file, or look up LRCLIB on request.
export let lyricsDocument;
let openedFrom = null; // The no-lyrics line's button, when the dialog was opened from it: the focus goes back there when it closes.
export function openLyrics() {
  state.lyricsLookup?.abort(); // The dialog takes over: a lookup still running from the no-lyrics line is dropped.
  openedFrom = null;
  lyricsDocument = state.ed;
  const field = $('lyrics-text'),
    dialog = $('lyrics-dialog');
  field.value = state.lyricsText;
  const before = field.value; // Capture normalized line breaks before focus or paste can change the field.
  $('lyrics-result').textContent = '';
  state.lyricsDuration = null;
  renderCandidates(null);
  dialog.returnValue = '';
  dialog.showModal();
  return before;
}
/** Lyrics as the page holds them: LRC when any line has a time, else plain lines; null for blank text. */
function parsedLyrics(text) {
  if (!text.trim()) return null;
  const parsed = L.parseLRC(text);
  return parsed.lines.some(line => Number.isFinite(line.start)) ? parsed : L.parsePlain(text);
}
/** Store only lyrics that belong to this named song. Distinguish missing identity from storage refusal. */
export function keepSongLyrics() {
  if (!state.lyricsOwned) return 'unknown';
  const key = L.songLyricsKey(chart().song);
  if (!key) return 'unnamed';
  return drafts.updateJSON(LYRICS_KEY, old => L.rememberSongLyrics(old, key, state.lyricsText, Date.now())).ok
    ? 'kept'
    : 'refused';
}
function setLoadedLyrics(text, sourceDraft, assigned = true) {
  Object.assign(state, { lyricsAssigned: assigned, lyricsText: text, lyrics: parsedLyrics(text) });
  state.lyricsOwned = !sourceDraft || L.restoredLyricsOwned(sourceDraft, state.lyrics?.meta, chart().song);
  state.suggestions = null;
}
export function restoreLyrics(draft) {
  const stored = typeof draft?.lyricsText === 'string',
    text = stored ? draft.lyricsText : L.songLyrics(drafts.json(LYRICS_KEY).value, L.songLyricsKey(chart().song));
  setLoadedLyrics(text, stored ? draft : null, stored || !!text);
}
export function applyLyrics(text) {
  setLoadedLyrics(text);
  const timed = lyricLines().length > 0;
  if (timed && state.lyrics.meta) updateSong(missingSongFields(state.lyrics.meta.ti, state.lyrics.meta.ar));
  let lengthNote = ''; // Without audio or duration prefer the selected record, length tag, then a last-line estimate for review.
  if (state.lyrics && !chart().song.duration && !hasAudio()) {
    const picked = state.lyricsDuration && state.lyricsDuration.text === text ? state.lyricsDuration.duration : null;
    const guess = picked ? { duration: picked, source: 'picked' } : timed ? L.durationFromLyrics(state.lyrics) : null;
    if (guess) {
      updateSong({ duration: guess.duration });
      lengthNote = t(
        guess.source === 'lastLine' ? 'editor.status.lyrics.durationEstimated' : 'editor.status.lyrics.durationSet',
        { duration: formatClock(guess.duration) }
      );
    }
  }
  state.lyricsDuration = null;
  const kept = keepSongLyrics();
  // Saving lyrics by song keeps an unchanged published link live. Create a draft only if that storage fails.
  changed({ save: !(kept === 'kept' && sourceUnchanged() && !documentDraft.current) });
  if (state.video) renderVideo(); // "对齐首句" comes and goes with synced lyrics.
  const count = state.lyrics ? state.lyrics.lines.length : 0;
  // Without audio or a video, say that the play button now runs the lyrics on the page's own clock.
  const silentNote =
    timed && transport.kind === 'silent' && transport.ready && !manual()
      ? t('editor.status.lyrics.silentPlayback')
      : '';
  const message = !count
    ? t('editor.status.lyrics.cleared')
    : timed
      ? t('editor.status.lyrics.timed', { count, lengthNote, silentNote })
      : t('editor.status.lyrics.plain', { count });
  if (kept === 'refused') return notify.action('editor.drafts.lyrics');
  status(message, true, { brief: !count || (timed && !lengthNote && !silentNote), kind: 'done' });
}
/** The records an online search found when the song's length is not known yet; picking one fills the box. */
function renderCandidates(list) {
  const box = clear($('lyrics-candidates'));
  $('lyrics-candidates-note').hidden = !(list && list.length);
  if (!list) return;
  for (const found of list) {
    const parts = [
      found.title,
      found.artist,
      found.album,
      found.duration ? formatClock(found.duration) : t('editor.lyrics.unknownDuration'),
      t(found.synced ? 'editor.lyrics.timed' : 'editor.lyrics.untimed'),
    ].filter(Boolean);
    box.append(
      h(
        'li',
        {},
        h(
          'button',
          {
            class: 'ph-list-action',
            onclick: () => {
              const record = L.fromLRCLIB(found.record),
                text = record.synced || record.plain || '';
              $('lyrics-text').value = text;
              state.lyricsDuration = found.duration ? { duration: found.duration, text } : null;
              const length = found.duration
                ? t('editor.lyrics.duration', { duration: formatClock(found.duration) })
                : t('editor.lyrics.unknownDuration');
              $('lyrics-result').textContent = t(
                found.synced ? 'editor.lyrics.candidateTimed' : 'editor.lyrics.candidatePlain',
                { length }
              );
            },
          },
          parts.join(t('editor.lyrics.candidateSeparator'))
        )
      )
    );
  }
}
/** File imports and online searches share one cancellation slot. Only the latest may update the dialog. */
function beginLyricsLookup() {
  state.lyricsLookup?.abort();
  state.lyricsLookup = new AbortController();
  return state.lyricsLookup.signal;
}
function endLyricsLookup(signal) {
  if (state.lyricsLookup?.signal === signal) state.lyricsLookup = null;
}
export async function importLyricsFile(file, karaoke) {
  const signal = beginLyricsLookup(),
    field = $('lyrics-text'),
    before = field.value;
  const current = () => !signal.aborted && field.value === before && $('lyrics-dialog').open;
  renderCandidates(null);
  try {
    if (karaoke && file.size > lib.karaoke.MAX_ASS_BYTES) throw new Error(t('editor.lyrics.subtitleTooLarge'));
    const text = karaoke ? lib.karaoke.decodeASS(new Uint8Array(await file.arrayBuffer())) : await file.text();
    if (!current()) return;
    const result = karaoke ? lib.karaoke.convertASS(text, before) : null;
    field.value = result ? result.text : text;
    state.lyricsDuration = null;
    const shift = result?.offset;
    $('lyrics-result').textContent = !result
      ? ''
      : shift
        ? t(shift < 0 ? 'editor.lyrics.importEarlier' : 'editor.lyrics.importLater', {
            count: result.lines,
            seconds: Math.abs(shift).toFixed(2),
          })
        : t('editor.lyrics.importOriginal', { count: result.lines });
  } catch (error) {
    if (current())
      $('lyrics-result').textContent =
        error instanceof TypeError
          ? t('editor.lyrics.subtitleEncoding')
          : error.message || t('editor.lyrics.fileReadFailed');
  } finally {
    endLyricsLookup(signal);
  }
}
/** Waits `ms`, or less when `signal` fires; never rejects (lib/lyrics.js checks the signal after). */
const pauseFor = (ms, signal) =>
  new Promise(resolve => {
    if (signal?.aborted) return resolve();
    const stop = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
async function searchLRCLIB() {
  // Require song identity. Omit album, try alternate spellings in order and respect cancellation.
  const song = chart().song;
  if (!song.title || !song.artist) return null;
  const query = { title: song.title, artist: song.artist, duration: duration() || song.duration };
  const signal = beginLyricsLookup(),
    options = { referrerPolicy: 'no-referrer', credentials: 'omit' };
  try {
    const result = await L.lookupLRCLIB(query, {
      fetch: (url, init) => fetch(url, init),
      sleep: pauseFor,
      signal,
      options,
    });
    if (signal.aborted) return { query, outcome: 'aborted' };
    const { outcome, candidates } = result;
    return { query, outcome, candidates, record: outcome === 'found' ? L.fromLRCLIB(result.record) : null };
  } catch {
    return { query, outcome: signal.aborted ? 'aborted' : 'offline' };
  } finally {
    endLyricsLookup(signal);
  }
}
const lookupNotes = {
  busy: 'editor.lyrics.lookupBusy',
  offline: 'editor.lyrics.lookupOffline',
  instrumental: 'editor.lyrics.instrumental',
};
function showLookupResult(found, before) {
  const say = key => {
    $('lyrics-result').textContent = key ? t(key) : '';
  };
  if (!found) return say('editor.lyrics.lookupNeedsSong');
  const { query, outcome, candidates, record } = found;
  if (outcome === 'aborted') return;
  if (Object.hasOwn(lookupNotes, outcome)) return say(lookupNotes[outcome]);
  if (outcome === 'candidates') {
    renderCandidates(candidates);
    if (query.duration > 0) return say('editor.lyrics.nearMatches'); // Use a selected duration if missing. Otherwise these are near matches.
    return say(candidates.some(choice => choice.synced) ? null : 'editor.lyrics.noTimedMatches');
  }
  if (!record?.synced && !record?.plain)
    return say(query.duration > 0 ? 'editor.lyrics.noMatch' : 'editor.lyrics.noMatchWithoutDuration');
  const field = $('lyrics-text');
  if (field.value !== before) return say('editor.lyrics.preserveEdits');
  field.value = record.synced || record.plain;
  say(record.synced ? 'editor.lyrics.foundTimed' : 'editor.lyrics.foundPlain');
}
/** The dialog's "在线查找". */
export async function lookupLyrics() {
  if (!chart().song.title || !chart().song.artist) return showLookupResult(null);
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
  optionalAttribute(button, 'aria-busy', looking ? 'true' : null);
  button.firstChild.data = t(looking ? 'editor.lyrics.searching' : 'editor.lyrics.lookup'); // Keep the text node that locale.js updates.
}
export async function findLyricsForWatching() {
  // Auto-pick confident timed hits only. Ignore superseded searches and manual or chart changes.
  const button = $('watch-lyrics-find');
  if (button.getAttribute('aria-busy') === 'true') return;
  const ed = state.ed,
    text = state.lyricsText;
  setLooking(button, true);
  const found = await searchLRCLIB();
  setLooking(button, false);
  const song = chart().song,
    renamed = found && (found.query.title !== song.title || found.query.artist !== song.artist); // Ignore after a rename.
  if (found?.outcome === 'aborted' || state.ed !== ed || state.lyricsText !== text || renamed) return;
  const sure = found?.record?.synced;
  if (sure) {
    const active = document.activeElement;
    state.lyricsDuration = null;
    applyLyrics(sure);
    if (!active || active === button || active === document.body) focusPlay();
    return;
  }
  const before = openLyrics();
  openedFrom = button;
  requestAnimationFrame(() => {
    // Written once the dialog is shown, so a screen reader reads the result out.
    if (!$('lyrics-dialog').open || openedFrom !== button || lyricsDocument !== ed || state.lyricsLookup) return;
    showLookupResult(found, before);
    $('lyrics-candidates').querySelector('button')?.focus();
  });
}
/** On closing the lyrics dialog, restore the opener or focus play if the new lyrics removed that button. */
export function lyricsDialogClosed() {
  const from = openedFrom;
  openedFrom = null;
  if (!from || focusInOverlay()) return;
  if (from.checkVisibility()) from.focus();
  else focusPlay();
}
