// Play local audio and lyrics in the browser. Online lookup sends only title, artist and duration to LRCLIB.
import lib from '/editor/lib.js';
import {
  pageTranslator,
  h,
  retranslate,
  setText,
  formatTime,
  formatClock,
  storage,
  typingTarget,
} from '/editor/dom.js';
import { createTransport } from '/editor/timesource.js';
import { youtubeAPILoading } from '/editor/youtube.js';
import { cover } from '/editor/cover.js';
import { setupCueFill } from '/editor/app-cue-fill.js';
import { wire } from '/editor/app-wire.js';
import { setupVideoMemory } from '/editor/video-memory.js';
import { takeKey } from '/editor/app-motion.js';
import { notify, status, statusWord, refreshStatus } from '/editor/app-status.js';
import { syncTapButton, click, tapTempo, syncMetronomeTitle } from '/editor/app-beat.js';
import {
  renderIssues,
  removeEventAt,
  issueText,
  renderSelected,
  renderTimeline,
  focusStarts,
  syncSuggestLabel,
  showPhoneEmpty,
} from '/editor/app-timeline.js';
import {
  syncPhone,
  phoneDevice,
  sizeVideo,
  syncTiming,
  syncPhoneFold,
  sticksOpen,
  chosenMode,
} from '/editor/app-phone.js';
import { keepSongLyrics, follow, renderBand, syncFocus, updateFill } from '/editor/app-lyrics.js';
import {
  cancelWordTap,
  renderWordTap,
  pressWord,
  finishWordTap,
  wordTapEvent,
  startWordTap,
} from '/editor/app-wordtap.js';
import { renderShare, syncShareLink, fileName, wantShareIds, receiveHash } from '/editor/app-share.js';
import {
  renderHeldTags,
  dropHeld,
  cycleMember,
  press,
  release,
  stickForCode,
  currentStick,
  renderMembers,
  renderSticks,
  renderLibrary,
  refreshStickWords,
  syncGroupPreset,
} from '/editor/app-members.js';
import {
  loadVideo,
  renderVideo,
  rememberVideo,
  manual,
  syncSource,
  manualStart,
  setStart,
  markName,
  fillLengthFromVideo,
  renderFileVideos,
  refreshVideo,
  renderVideoList,
  setMode,
  fileVideos,
  preferredVideo,
} from '/editor/app-video.js';
import {
  refreshDraftList,
  safeLibraryPath,
  fetchOriginal,
  loadOriginal,
  openedDocumentAudio,
  mayLeave,
  changed,
  flushPendingDraft,
  syncDraftSource,
  showDraftError,
  draftError,
  initializeEditor,
  relateTo,
  check,
  canLeave,
} from '/editor/app-drafts.js';
const {
  drafts: D,
  cheer,
  editor: E,
  suggest: S,
  lyrics: L,
  messages: M,
  paths: P,
  lyricsview: V,
  mixes: MX,
  video: VD,
  namecall: N,
  handoff: HO,
  groups: G,
  watchview: W,
  contentlang: CL,
} = lib;
const OPENED_FILE = 'cheerbook.editor.opened-file.',
  LYRICS_NOTICE = 'cheerbook.editor.lyrics-not-remembered',
  NEW_SONG = 'cheerbook.editor.new-song';
function sessionValue(key, value) {
  try {
    if (value === undefined) return sessionStorage.getItem(key);
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
    return true;
  } catch {
    return null;
  }
}
const incomingHash = HO.fromHash(location.hash),
  waitingHashes = incomingHash ? [incomingHash] : [];
let receiveArrival,
  heldSearch = location.search,
  reloading = false,
  navigating = false,
  documentDraft;
function checkDocumentAddress(persisted = false) {
  if (!persisted && location.search === heldSearch) return true;
  if (!reloading) {
    reloading = true;
    if (!persisted && documentDraft && !mayLeave()) {
      heldSearch = documentDraft.current ? draftURL(documentDraft.current) : heldSearch; // Staying restores the URL of the locked draft.
      history.replaceState(history.state, '', location.pathname + heldSearch);
      reloading = false;
      return false;
    }
    if (persisted && documentDraft?.viewed && !documentDraft.current)
      history.replaceState({ detached: documentDraft.viewed.id }, '');
    if (!persisted) navigating = true; // mayLeave already committed the fields and obtained consent.
    location.reload();
  }
  return false;
}
window.addEventListener('pageshow', event => {
  if (event.persisted) checkDocumentAddress(true);
});
window.addEventListener('popstate', () => checkDocumentAddress());
window.addEventListener('hashchange', event => {
  if (!checkDocumentAddress()) return;
  const found = HO.fromHash(new URL(event.newURL).hash);
  if (!found) return;
  if (receiveArrival) receiveArrival(found);
  else waitingHashes.push(found);
});
const draftURL = d =>
  '?draft=' +
  encodeURIComponent(d.id) +
  (d.legacyDigest && d.legacy ? '&from=' + encodeURIComponent(d.legacyDigest) : '');
function identify(search, legacyText) {
  if (reloading) return;
  if (location.search !== search || legacyText !== history.state?.legacyText) {
    const url = location.pathname + search + location.hash;
    try {
      history.replaceState(legacyText ? { legacyText } : null, '', url);
    } catch {
      // Keep HTTP v1 data in history only, never URLs or requests.
      history.replaceState(null, '', url);
    }
  }
  heldSearch = location.search;
}
const arrivedAt = Date.now(); // Consume this tab's choice once. Only explicit picks override the default.
const playIntent = (() => {
  try {
    const raw = sessionStorage.getItem(lib.browse.PLAY_KEY);
    sessionStorage.removeItem(lib.browse.PLAY_KEY);
    return raw;
  } catch {
    return null;
  }
})();
await globalThis.CBLocale?.ready;
const t = pageTranslator(lib.i18n),
  fileWord = (key, params) => (t.has(key) ? t(key, params) : null);
lib.editor.useWords(t); // lib/editor.js names kinds, members and the band in the page's language too.
// The home page's cover, drawn where the video goes before the first frame (/editor/cover-sync.js), hands over to the player.
cover.bind({
  words: key => t(key),
  connecting: () => youtubeAPILoading(),
  retry: () => {
    const video = state.video;
    if (video && (video.mode === 'failed' || video.loading) && video.link) loadVideo(video.link, video.again || {});
  },
  changed: () => renderVideo(),
});
const draftLocks = globalThis.navigator?.locks,
  drafts = D.repository(() => localStorage, draftLocks);
documentDraft = D.documentDraft(drafts, draftLocks);
let pageActive = true;
const $ = id => document.getElementById(id),
  root = $('editor');
const audio = new Audio();
audio.preload = 'auto';
const transport = createTransport(audio); // The time comes from the audio file when one is chosen, otherwise from a silent clock.
const state = {
  ed: null,
  library: null,
  artistMixes: null, // Initialize before a draft or player exists.
  // Only an unchanged community file has a public link. An imported file's author need not be the visitor.
  sourcePath: null,
  sourceSha256: null,
  sourceChart: null,
  authorsFromFile: false,
  lyrics: null,
  lyricsText: '',
  lyricsOwned: true,
  lyricsLookup: null,
  lyricsDuration: null, // Earlier lyrics must stay with their original song.
  audioURL: null,
  audioName: '',
  analysisRun: 0,
  worker: null,
  // Keep the detected grid for Restore. A manual grid belongs to one recording (name and duration).
  grid: null,
  gridNote: () => '',
  gridDialogShown: null,
  manualGrid: null,
  autoGrid: null,
  autoNote: '',
  taps: null,
  tapsAt: 0,
  wallTaps: false,
  calibrating: false, // T extends a recent tempo. Without playback use wall time.
  member: null,
  selected: null,
  fresh: null,
  adding: null,
  held: new Map(), // Selection, new tag and row with its add menu open.
  suggestions: null,
  choices: new Map(),
  dismissed: new Set(),
  issues: [],
  heard: false,
  watched: false,
  skippedShareVideos: new Set(), // A silent edit needs a reminder before sharing. Imported files are assumed heard.
  // The active player or manual clock and the choices to resume or open later.
  video: null,
  resumeVideo: null,
  deferredVideo: null,
  changingStart: false,
  notice: null,
  loop: null,
  wordTap: null,
};
/** A cheer to look at now: it is the selected one, and the timeline's next rebuild marks its tag as new. */
function selectFresh(index) {
  state.selected = state.fresh = index;
  return chart().events[index];
}
const DISPLAY_KEY = 'cheerbook.editor.display.v1',
  CUES_KEY = 'cheerbook.editor.cues.v1';
state.display = V.mixDisplay(storage.get(DISPLAY_KEY));
state.cues = V.cueDisplay(storage.get(CUES_KEY));
function applyCues() {
  Object.assign(root.dataset, { band: state.cues.band ? 'on' : 'off', cues: state.cues.below ? 'below' : 'off' });
}
applyCues();
function wireSwitches(field, storageKey, required, refresh) {
  // Keep at least one option on, even after a manual change.
  for (const [key, checked] of Object.entries(state[field])) {
    const box = $('show-' + key);
    box.checked = checked;
    box.addEventListener('change', e => {
      const next = { ...state[field], [key]: e.target.checked };
      if (!Object.values(next).some(Boolean)) {
        e.target.checked = true;
        notify.action(required);
        return;
      }
      state[field] = next;
      storage.set(storageKey, next);
      refresh();
    });
  }
}
syncPhone();
if (phoneDevice()) root.dataset.device = 'phone'; // Hide the Mac-only link on phones. Keep it in narrow desktop windows.
// Time: the source plays in playback time; a cheer file is in cheer time (playback + offset).
const position = () => transport.position(),
  chart = () => state.ed.chart;
const cheerTime = pos => pos + (chart().offset || 0),
  playbackTime = time => time - (chart().offset || 0);
const songBegun = pos => !(pos < 0); // Before the song starts in a video (spec §3.6) nothing is under way, whatever the file's offset.
// Cheers and names use file language then script. Song details and lyrics use script alone. Missing tags inherit page language.
const cheerLang = text => CL.textLang(text, chart().language) || null,
  songLang = text => CL.textLang(text) || null;
const cueFill = setupCueFill({ cheerAt: cheerTime, begun: songBegun, lang: cheerLang }); // Use the band's fill rules and playback time in the list.
// With a video the song's own length comes first: the video usually runs on past the song.
const duration = () =>
  transport.kind === 'video'
    ? chart().song.duration || transport.duration()
    : transport.duration() || chart().song.duration || 0;
const hasAudio = () => transport.kind === 'audio';
const rendered = new Map(); // Mark a view dirty only when an input changes. Songs, lyrics and display options are replaced on edit.
export function needsRender(view, ...values) {
  const last = rendered.get(view);
  if (last?.length === values.length && values.every((value, i) => value === last[i])) return false;
  rendered.set(view, values);
  return true;
}
export function invalidate(view) {
  rendered.delete(view);
}
function forLoadedLyrics(read) {
  let value;
  return () => (needsRender(read, state.lyrics) ? (value = read(state.lyrics)) : value);
}
export const bandLyrics = forLoadedLyrics(lyrics => ({ lyrics, echoes: new WeakMap() }));
const lyricLines = forLoadedLyrics(lyrics => lyrics?.lines.filter(line => Number.isFinite(line.start)) || []);
export const firstLine = forLoadedLyrics(lyrics => VD.firstSungLine(lyrics));
const lyricIndex = forLoadedLyrics(lyrics => (lyrics ? L.indexLyrics(lyrics.lines) : [])),
  spans = forLoadedLyrics(lyrics => (lyricLines().length ? S.spans(lyrics) : []));
const videoMemory = setupVideoMemory({
  fields: () => [$('song-title'), $('song-artist')],
  write: () => rememberVideo(),
});
function navigate(target, confirmed = false) {
  if (!confirmed && !mayLeave()) return false;
  if (
    state.ed &&
    state.lyricsText.trim() &&
    state.lyricsOwned &&
    keepSongLyrics() === 'refused' &&
    !sessionValue(LYRICS_NOTICE, '1')
  )
    alert(t('editor.drafts.lyrics'));
  navigating = true;
  root.inert = true;
  location.assign(target);
  return true;
}
const LYRICS_KEY = 'cheerbook.editor.lyrics.v1'; // 按歌记住的歌词（lib/lyrics.js songLyricsKey），只在这个浏览器里。
// Playback controls and the frame loop.
function stepLine(direction) {
  // Lead visible rows slightly on phones. Repeats require seeking, unavailable in manual timing.
  if (!transport.ready) return;
  const target = focusStarts.step(state.loop ? state.loop.start : position(), direction); // Step from the repeated row despite the next lead-in.
  if (target === null) {
    status(statusWord('editor.status.lyrics.lastLine'), false, { kind: 'reply' });
    return;
  }
  const repeating = !!state.loop; // Repeating, the repeat moves with the step to the row stepped to.
  setLoop(null);
  seek(target);
  if (repeating) toggleLoop();
}
function rowEnd(row) {
  if (row.kind === 'event') {
    const event = row.events[0] && row.events[0].event;
    return event ? playbackTime(event.end) : NaN;
  }
  return row.end;
}
/** What is playing, so a loop ends when the video or audio is replaced. */
const loopSource = () =>
  [
    transport.kind,
    state.video && state.video.link ? VD.videoWatchURL(state.video.link) : '',
    state.audioURL || '',
  ].join('|');
function setLoop(span) {
  state.loop = span || null;
  $('line-loop')?.setAttribute('aria-pressed', String(!!state.loop));
}
function toggleLoop() {
  if (state.loop) {
    setLoop(null);
    return;
  }
  if (!transport.ready || manual()) return;
  const span = focusStarts.loop(position(), duration(), rowEnd);
  if (!span) return;
  const earliest = transport.kind === 'video' ? Math.max(0, -transport.videoOffset) : 0; // Cannot seek before the first video frame.
  span.start = Math.max(span.start, earliest);
  if (duration() > 0) span.end = Math.min(span.end, duration());
  if (span.end - span.start < 0.5) return notify.action('editor.status.video.noSegment');
  span.source = loopSource();
  setLoop(span);
  const pos = position();
  if (pos < span.start || pos >= span.end) seek(span.start);
}
function syncLineButtons() {
  const ready = transport.ready;
  $('line-prev').disabled = !ready;
  $('line-next').disabled = !ready;
  $('line-loop').disabled = !ready || !!manual();
  if (state.loop && $('line-loop').disabled) setLoop(null);
}
/** How far the song has played, for a phone's progress bar (the stylesheet draws it; a computer keeps the browser's own). */
let seekFilled = '';
function seekFill() {
  const node = $('seek'),
    max = Number(node.max),
    fill = max > 0 ? Math.min(100, Math.max(0, (Number(node.value) / max) * 100)).toFixed(1) + '%' : '0%';
  if (fill === seekFilled) return;
  seekFilled = fill;
  node.style.setProperty('--seek-fill', fill);
}
/** The source has its own label. Keep the manual clock's start/resume distinction. */
function syncPlayLabel() {
  const hand = manual();
  const label = t(
    !transport.paused
      ? 'editor.transport.pause'
      : hand
        ? hand.phase === 'standby'
          ? 'editor.transport.start'
          : 'editor.transport.resume'
        : 'editor.transport.play'
  );
  $('play').setAttribute('aria-label', label);
  $('play').title = label;
  $('play').dataset.playing = String(!transport.paused); // The phone's icon follows this, not the label's words (editor.css).
  $('play-icon').textContent = transport.paused ? '▶' : 'Ⅱ';
}
function togglePlay() {
  const hand = manual();
  if (hand && hand.phase === 'standby') {
    manualStart();
    return;
  }
  if (!transport.ready) return notify.action('editor.status.playback.needDuration');
  if (transport.paused) transport.play().catch(() => notify.action('editor.status.playback.blocked'));
  else transport.pause();
}
let pageSeek = { at: -Infinity, to: 0, from: 0 };
function seek(to) {
  if (!transport.ready) return;
  if (state.loop && (to < state.loop.start - 0.05 || to > state.loop.end)) setLoop(null);
  pageSeek = { at: performance.now(), to, from: position() };
  follow.manualAt = -Infinity;
  transport.seek(Math.min(Math.max(0, to), duration()));
  if (transport.kind !== 'silent') frame(true); // The silent clock fires seeked inside seek(). External players report it later.
}
let rafId = 0; // Only playback needs a loop. Keep one at most and draw other updates with frame().
function loop() {
  rafId = 0;
  frame();
  if (!transport.paused) rafId = requestAnimationFrame(loop);
}
function startLoop() {
  if (!rafId && !transport.paused) rafId = requestAnimationFrame(loop);
}
let loopTurnedAt = -Infinity; // Allow one turn per half second, outside the seek frame, to accommodate delayed seeks.
function frame(force = false, { reposition = true } = {}) {
  if (
    state.loop &&
    (manual() || (root.dataset.mode !== 'watch' && !root.dataset.phSeg) || state.loop.source !== loopSource())
  )
    setLoop(null);
  if (state.loop && !transport.paused && position() >= state.loop.end && performance.now() - loopTurnedAt > 500) {
    loopTurnedAt = performance.now();
    seek(state.loop.start);
    return;
  }
  const pos = transport.shownPosition(); // Display time resists tiny retreats. Record the actual position() (timesource.js).
  setText($('clock'), formatTime(V.clockTime(pos, duration())));
  if (!$('seek').matches(':active')) $('seek').value = String(pos);
  seekFill();
  const song = transport.kind === 'video' ? transport.shownSongTime() : pos; // During negative time count down but hold cues at zero.
  renderBand(song);
  renderBeatDot(pos);
  click.tick(pos);
  syncFocus(pos, { force, reposition });
  updateFill(pos);
  cueFill.update(song);
  if (state.held.size) renderHeldTags(pos);
  if (state.wordTap) renderWordTap();
}
function showPlayback() {
  syncPlayLabel();
  renderVideo();
}
function playbackChanged() {
  showPlayback();
  click.reset();
  frame(true);
}
transport.on('play', () => {
  // It was still buffering when a dialog opened, and starts only now: nothing plays under a dialog.
  if (transport.kind === 'video' && root.dataset.modal === 'open') {
    transport.pause();
    return;
  }
  if (state.video) state.video.ended = false;
  playbackChanged();
  startLoop();
});
transport.on('pause', playbackChanged);
transport.on('ended', () => {
  // The last row repeated to the song's end: back to its start.
  if (state.loop && !manual()) {
    seek(state.loop.start);
    transport.play().catch(() => setLoop(null));
    return;
  }
  const hand = manual(); // Hand sync that has run out waits for "开始" again, with nothing carried over.
  if (hand) {
    hand.phase = 'standby';
    hand.nudge = 0;
  }
  if (state.video) state.video.ended = true;
  syncSource();
  showPlayback();
});
transport.on('durationchange', () => {
  // Players may report duration late or change rate from their own menus.
  if (transport.kind !== 'video') return;
  const length = state.video?.player?.duration(); // The length arrived late and the remembered start lies beyond it: begin at the top.
  if (length > 0 && transport.videoOffset >= length) {
    setStart(0);
    notify.action('editor.status.video.staleStart', { mark: markName() });
  }
  fillLengthFromVideo(transport.duration());
  refreshVideo();
});
function showRate(value) {
  const choices = [...$('rate-menu').querySelectorAll('button')];
  if (!choices.some(choice => choice.value === value)) return;
  const button = Object.assign($('rate'), { value, textContent: value + '×' });
  button.setAttribute('aria-label', t('editor.transport.rateValue', { rate: button.textContent }));
  for (const choice of choices) choice.setAttribute('aria-checked', String(choice.value === value));
}
transport.on('ratechange', () => {
  if (transport.kind !== 'video') return;
  showRate(String(state.video.player.rate));
  click.reset();
});
transport.on('seeked', () => {
  if (state.loop) {
    // Stop repeating on external seeks out of range. Ignore our own seek reporting either endpoint while it lands.
    const at = position(),
      own =
        performance.now() - pageSeek.at < 1500 && (Math.abs(at - pageSeek.to) < 1 || Math.abs(at - pageSeek.from) < 1);
    if (!own && (at < state.loop.start - 0.5 || at > state.loop.end + 0.5)) setLoop(null);
  }
  click.reset();
  frame(true);
});
/** A dot that lights on each beat (brighter on bar lines), to check the grid by ear and eye. */
function renderBeatDot(pos) {
  const dot = $('beat-dot'),
    grid = state.grid;
  if (!grid || transport.paused) {
    dot.dataset.on = 'off';
    return;
  }
  const sinceBeat = (((pos - grid.anchor) % grid.beat) + grid.beat) % grid.beat,
    beatIndex = Math.round((pos - grid.anchor - sinceBeat) / grid.beat);
  dot.dataset.on = sinceBeat < 0.12 ? (((beatIndex % 4) + 4) % 4 === 0 ? 'bar' : 'beat') : 'off';
}
const SPRING = (() => {
  const spring = V.springEasing(),
    supported =
      typeof CSS !== 'undefined' && CSS.supports && CSS.supports('transition-timing-function', 'linear(0, 1)');
  return supported ? spring : { easing: 'cubic-bezier(0.22, 1, 0.36, 1)', duration: spring.duration };
})();
// Song fields.
const songFields = {
  'song-title': 'title',
  'song-artist': 'artist',
  'song-album': 'album',
  'song-isrc': 'isrc',
  'song-amid': 'appleMusicID',
};
const durationText = () => (chart().song.duration ? formatClock(chart().song.duration) : '');
function syncSongFields(force = false) {
  const sync = (input, value) => {
    if (force || document.activeElement !== input) input.value = value;
  };
  for (const [id, key] of Object.entries(songFields)) sync($(id), chart().song[key] || '');
  sync($('song-duration'), durationText());
  $('offset').value = String(chart().offset || 0);
  $('compensation').value = String(state.ed.compensation);
  syncSongSummary();
}
function syncSongSummary() {
  const song = chart().song,
    artist = G.artistName(song.artist);
  // A pause before each optional part separates the words for screen readers.
  const part = node => (node ? [h('span', { class: 'visually-hidden' }, t('editor.toolbar.songPause')), node] : []);
  $('song-summary-text').replaceChildren(
    h(
      'span',
      { class: 'song-title', lang: song.title ? songLang(song.title) : null },
      song.title || t('editor.toolbar.songUntitled')
    ),
    ...part(artist && h('span', { class: 'song-artist', lang: songLang(artist) }, artist)),
    ...part(!song.duration && h('span', { class: 'song-missing' }, t('editor.toolbar.songNoDuration')))
  );
}
/** A single field, or several fields supplied by the same import, make one undo step. */
export function changeFields(target, fields, coalescing, options) {
  state.ed.editMetadata(draft => {
    const record = target(draft);
    if (record)
      for (const [key, value] of Object.entries(fields)) {
        if (value === '' || value == null) delete record[key];
        else record[key] = value;
      }
  }, coalescing);
  changed(options);
}
function updateSong(patch, { coalescing = 'song', ...options } = {}) {
  if (Object.keys(patch).length) changeFields(draft => draft.song, patch, coalescing, options);
}
/** Imported audio and timed lyrics never overwrite a title or artist. */
export const missingSongFields = (title, artist) => ({
  ...(!chart().song.title && title && { title }),
  ...(!chart().song.artist && artist && { artist }),
});
// Ignore typing and dialogs. Reserve Space and Delete for the page, timeline rows and cheer tags. Controls keep native keys.
const editorSurface = target =>
  target === document.body || target === document.documentElement || !!target.closest('.row, .tag, .timeline');
function onEditorKey(type, handler, capture = false) {
  window.addEventListener(
    type,
    event => {
      if (!root.inert) handler(event);
    },
    capture
  );
}
let swallowSpaceUp = false; // Consume Space release even if the last tap moved focus to a button.
onEditorKey(
  'keydown',
  event => {
    if (!state.wordTap || typingTarget(event.target) || event.altKey || event.metaKey || event.ctrlKey) return;
    const space = event.code === 'Space',
      finish = event.code === 'KeyT';
    if (!space && !finish && event.key !== 'Escape') return;
    takeKey(event);
    if (space) swallowSpaceUp = true;
    if (!space && !finish) cancelWordTap();
    else if (!event.repeat) (space ? pressWord : finishWordTap)();
  },
  true
);
onEditorKey(
  'keyup',
  event => {
    if (event.code === 'Space' && swallowSpaceUp) {
      swallowSpaceUp = false;
      takeKey(event);
    }
  },
  true
);
onEditorKey('keydown', event => {
  const { key, code, target, repeat, shiftKey } = event;
  if (!state.ed || typingTarget(target) || event.altKey) return;
  const watching = root.dataset.mode === 'watch';
  const handle = action => {
    event.preventDefault();
    action();
  };
  if (event.metaKey || event.ctrlKey) {
    if (!watching && code === 'KeyZ') handle(shiftKey ? redo : undo);
    return;
  }
  if (code === 'Space') return editorSurface(target) && handle(togglePlay);
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    if (!target.closest('input, select'))
      handle(() => seek(position() + (key === 'ArrowLeft' ? -1 : 1) * (shiftKey ? 1 : 5)));
    return;
  }
  if (key === 'Escape') {
    if (state.held.size) return dropHeld(t('editor.status.recording.cancelled'), 'done');
    state.selected = null;
    renderTimeline();
    renderSelected();
    return;
  }
  if (watching) return;
  if ((key === 'Delete' || key === 'Backspace') && state.selected !== null && editorSurface(target))
    return handle(() => removeEventAt(state.selected));
  if (code === 'KeyT' && !repeat)
    return handle(() => {
      const tempoTapping = !!state.taps?.length && performance.now() / 1000 - (state.tapsAt || 0) <= 3;
      const action = E.tKeyAction({ wordTapping: !!state.wordTap, tempoTapping, selected: wordTapEvent() });
      if (action === 'start') startWordTap();
      else if (action === 'finish') finishWordTap();
      else tapTempo();
    });
  if (code === 'BracketLeft' || code === 'BracketRight')
    return handle(() => {
      if (!repeat) cycleMember(code === 'BracketLeft' ? -1 : 1);
    });
  const stick = code === 'KeyP' ? currentStick() : stickForCode(code);
  if (!stick && code !== 'KeyP') return;
  event.preventDefault();
  if (repeat) return;
  if (stick) press(stick, { code });
  else if (!chart().members.length) notify.action('editor.status.member.addFirst');
  else notify.action(root.dataset.phone ? 'editor.status.member.selectPhone' : 'editor.status.member.selectDesktop');
});
onEditorKey('keyup', event => {
  // Match the physical key even after focus moves.
  if (!state.ed) return;
  for (const { code, stick } of [...state.held.values()])
    if (code === event.code) {
      event.preventDefault();
      release(stick);
    }
});
window.addEventListener('blur', () => dropHeld(t('editor.status.recording.windowBlurred')));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    dropHeld(t('editor.status.recording.pageHidden'));
    flushPendingDraft();
  }
});
function reorderEvents(action, message) {
  // Undo, redo or sort can change the event at an index.
  cancelWordTap(null);
  state.ed[action]();
  state.selected = null;
  if (message) notify.brief(message);
  changed();
}
function undo() {
  if (state.ed.canUndo) reorderEvents('undo', 'editor.status.history.undone');
}
function redo() {
  if (state.ed.canRedo) reorderEvents('redo', 'editor.status.history.redone');
}

export function layoutTimeline(syncRows) {
  // Render chart-dependent views.
  renderTimeline();
  syncRows?.();
  requestAnimationFrame(() => {
    sizeVideo();
    frame(true);
  }); // Restore the current line after the list resizes.
}
export function renderWithSource() {
  syncSource();
  renderAll();
}
function renderAll({ panel = true, timeline = true } = {}) {
  if (!state.ed) return;
  for (const render of [syncSongFields, renderMembers, renderSticks]) render();
  if (timeline)
    renderTimeline(); // Editing a name or note leaves row times, labels and actions intact. Keep the live player in sync.
  else frame(true, { reposition: false });
  if (panel) renderSelected();
  renderIssues();
  renderLibrary();
  $('undo').disabled = !state.ed.canUndo;
  $('redo').disabled = !state.ed.canRedo;
  renderFileVideos();
  syncShareLink();
}

document.addEventListener('cb-locale-change', () => {
  // Keep document, player, history and unfinished IME input during translation.
  syncPhone(true);
  if (!state.ed) return;
  rendered.clear();
  for (const sync of [syncSongSummary, refreshStickWords, syncPhoneFold]) sync();
  $('sticks-toggle').textContent = t(sticksOpen() ? 'editor.sticks.collapse' : 'editor.sticks.expand');
  renderWordTap(true);
  syncTapButton();
  for (const [id, render] of [
    ['selected-editor', renderSelected],
    ['members', renderMembers],
    ['mix-library', renderLibrary],
    ['timeline', renderTimeline],
    ['issues', renderIssues],
    ['share-videos-list', renderVideoList],
  ])
    retranslate($(id), render);
  cover.refreshWords();
  refreshStatus();
  syncDraftSource();
  showDraftError(draftError);
  for (const render of [refreshDraftList, renderVideo, syncSource, syncSuggestLabel]) render(); // Refresh script captions after containers render.
  $('grid-status').textContent = state.gridNote();
  for (const sync of [syncMetronomeTitle, syncGroupPreset, syncPlayLabel, syncTiming]) sync();
  if ($('share-dialog').open) renderShare();
  frame(true, { reposition: false }); // Paused, no frame is due: the band is drawn once more.
});
export function editText(input, write) {
  // Keep composing text in the control. A final input may follow compositionend.
  const commit = event => write(event.target.value);
  input.addEventListener('input', event => {
    if (!event.isComposing) commit(event);
  });
  input.addEventListener('compositionend', commit);
  return input;
}
async function start() {
  const { wanted, path: requested } = lib.browse.editorLocation(location.search),
    path = safeLibraryPath(requested);
  // Reserve the watch player under the incoming cover from frame one. The chart will open in watch mode.
  if (cover.holding() && !incomingHash && path && !hasAudio()) {
    root.dataset.mode = 'watch';
    sizeVideo();
  }
  const fetchJSON = async url => {
    try {
      const reply = await fetch(url);
      return reply.ok ? await reply.json() : null;
    } catch {
      return null;
    }
  };
  const [library, artists] = await Promise.all([fetchJSON('/spec/mix-library.json'), fetchJSON('/mix/artists.json')]);
  state.library = library && typeof library === 'object' ? library : { entries: [], sources: {} };
  state.artistMixes = artists && Array.isArray(artists.mixes) ? artists.mixes : [];
  try {
    if (draftLocks) await draftLocks.request('cheerbook.editor.migrate.v2', drafts.migrate);
    else await drafts.migrate();
  } catch {
    await drafts.migrate();
  }
  if (!pageActive) return;
  const params = new URLSearchParams(location.search),
    id = params.get('draft'),
    legacy = D.LEGACY.includes(id);
  const listing = drafts.list(key => !params.has('new') && (!id || legacy || key === id));
  const proof = legacy && !params.has('from') ? await drafts.legacyProof(id, history.state?.legacyText) : null;
  const unlisted = !listing.ok && !params.has('original'); // An explicit published URL is independent of the local list.
  const choice =
    unlisted && !params.has('new') && !params.has('draft')
      ? { error: 'readDenied' }
      : D.choose(listing.items, params, path, proof);
  let draft = choice.draft;
  const detached = !!draft?.id && history.state?.detached === draft.id;
  if (history.state?.detached) history.replaceState(null, '');
  let prepared = await documentDraft.prepare(draft?.legacy ? null : draft, detached);
  if (!pageActive || prepared.error === 'left') return;
  let problem = choice.error || prepared.error || (draft?.corrupt && 'corrupt');
  if (problem) {
    documentDraft.release();
    draft = null;
    prepared = await documentDraft.prepare(null);
  } else draft = prepared.record || draft;
  let communityOpened = !!(choice.path && draft),
    source;
  if (choice.path && !draft && !problem) {
    try {
      source = await fetchOriginal(choice.path);
      draft = { chart: source.result.chart, sourcePath: source.path, sourceSha256: source.sha256 };
      communityOpened = true;
    } catch {
      problem = 'link';
    }
  }
  if (!pageActive) return;
  let song = {};
  if (params.has('new')) {
    try {
      song = JSON.parse(sessionValue(NEW_SONG)) || {};
    } catch {
      /* invalid seed */
    }
    sessionValue(NEW_SONG, null);
  }
  wire();
  try {
    initializeEditor(draft, prepared, song);
  } catch {
    documentDraft.release();
    prepared = await documentDraft.prepare(null);
    if (!pageActive) return;
    draft = null;
    initializeEditor(null, prepared);
    problem = 'corrupt';
    source = null;
    communityOpened = false;
  }
  if (source) {
    relateTo(choice.related);
    state.sourceChart = chart();
    wantShareIds();
    syncShareLink();
    syncDraftSource();
  } else if (state.sourcePath) loadOriginal(state.sourcePath);
  const handed = params.has('edit');
  if (source) identify(lib.browse.originalSearch(source.path, params.get('from')));
  else if (draft) identify(draftURL(draft), draft.legacy ? draft.legacyText : undefined);
  else if (!path && !choice.id && !problem && listing.ok) identify('?new');
  const notices = [];
  if (sessionValue(LYRICS_NOTICE)) {
    sessionValue(LYRICS_NOTICE, null);
    notices.push(t('editor.drafts.lyrics'));
  }
  notices.push(...documentDraft.takeWarnings().map(issueText));
  const fileName = draft?.id && sessionValue(OPENED_FILE + draft.id);
  if (fileName) sessionValue(OPENED_FILE + draft.id, null);
  if (problem || unlisted) {
    // Carry draft warnings with the error for their only chance to appear.
    const word = statusWord(
      unlisted
        ? 'editor.drafts.readDenied'
        : problem === 'link'
          ? 'editor.drafts.badLink'
          : 'editor.status.draft.unreadable'
    );
    status(() => [word(), ...notices].join(' '), true);
  } else if (prepared.busy) notify.info('editor.drafts.busy');
  else if (fileName)
    status(
      statusWord('editor.status.file.opened', {
        source: fileName,
        count: chart().events.length,
        lyricsNote: '',
        tempo: '',
        notes: notices.join(' '),
      }),
      true,
      { kind: notices.length ? 'action' : 'done' }
    );
  else if (notices.length) status(notices.join(' '), true);
  else if (draft && !source)
    notify.info(draft.audioName ? 'editor.status.draft.restoredAudio' : 'editor.status.draft.restored', {
      count: chart().events.length,
      name: draft.audioName,
    });
  else notify.info('editor.status.draft.start');
  const chosenVideo =
    communityOpened && playIntent && lib.browse.fromHome(document.referrer, location.origin)
      ? lib.browse.acceptIntent(playIntent, wanted, fileVideos(), arrivedAt)
      : null;
  if (communityOpened) {
    state.notice = 'community';
    setMode(true);
  }
  root.inert = false;
  receiveArrival = receiveHash;
  if (waitingHashes.length) {
    await Promise.all(waitingHashes.splice(0).map(receiveHash));
    if (navigating) return;
  }
  refreshDraftList();
  const entry = V.entryMode({
    phone: phoneDevice(),
    handoff: handed,
    community: communityOpened,
    stored: chosenMode.get(),
    hasContent: chart().events.length > 0 || lyricLines().length > 0 || !!preferredVideo(),
  });
  if (entry === 'watch' && !communityOpened && !hasAudio() && !state.video) state.notice = 'community';
  if (entry === 'watch' && $('mode-watch').getAttribute('aria-checked') !== 'true')
    setMode(true); // Covers can switch to watching before setMode.
  else if (entry === 'edit' && root.dataset.mode !== 'edit') setMode(false);
  else if (entry === 'empty') showPhoneEmpty(true);
  check.flush();
  renderWithSource();
  if (incomingHash?.kind === 'paste' && $('paste-dialog').open) {
    $('paste-dialog').addEventListener(
      'close',
      () => {
        if (!navigating) openedDocumentAudio();
      },
      { once: true }
    );
  } else openedDocumentAudio(chosenVideo?.explicit && fileVideos()[chosenVideo.index], false);
  frame(true);
}
window.addEventListener('pagehide', () => {
  flushPendingDraft();
  pageActive = false;
  root.inert = true;
  documentDraft.release();
});
window.addEventListener('beforeunload', event => {
  if (!navigating && !canLeave()) {
    event.preventDefault();
    event.returnValue = '';
  }
});
let startup = start().finally(() => {
  // Settles after draft restoration, then becomes null.
  startup = null;
  if (!state.ed) return;
  // Watching was taken ahead for a cover (start): a file that never opened goes back to editing.
  if ($('mode-watch').getAttribute('aria-checked') !== String(root.dataset.mode === 'watch')) setMode(false);
  cover.settle(state.video);
});
export {
  $,
  root,
  t,
  state,
  transport,
  S,
  duration,
  lyricLines,
  hasAudio,
  position,
  E,
  documentDraft,
  V,
  W,
  chart,
  playbackTime,
  cueFill,
  seek,
  frame,
  cheer,
  N,
  spans,
  M,
  L,
  VD,
  SPRING,
  cheerTime,
  songBegun,
  cheerLang,
  songLang,
  drafts,
  LYRICS_KEY,
  updateSong,
  HO,
  fileWord,
  P,
  lyricIndex,
  G,
  MX,
  audio,
  renderAll,
  videoMemory,
  showRate,
  syncLineButtons,
  syncPlayLabel,
  setLoop,
  pageActive,
  navigating,
  sessionValue,
  OPENED_FILE,
  navigate,
  draftURL,
  NEW_SONG,
  syncSongFields,
  identify,
  selectFresh,
  DISPLAY_KEY,
  CUES_KEY,
  applyCues,
  wireSwitches,
  stepLine,
  toggleLoop,
  seekFill,
  togglePlay,
  songFields,
  durationText,
  reorderEvents,
  undo,
  redo,
};
