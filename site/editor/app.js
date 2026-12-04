// CheerBook web editor: plays a local audio file, shows lyrics as a scroll, records cheers with
// hold-to-record sticks and keys, inserts built-in MIX, analyses the beat in a worker, suggests MIX
// for lyric gaps, and checks the file as it changes. The rules are the shared modules in lib/
// (bundled as /editor/lib.js); this file only wires them to the page. Audio and lyrics never leave
// the browser, except that "在线查找" sends the song's title, artist and length to lrclib.net.
import lib from '/editor/lib.js';
import { setupSubmission } from '/editor/submission.js';
import { setupEditKey } from '/editor/editkey.js';
import { h, clear, refreshLabels, formatTime, formatClock, debounce, download, storage, typingTarget } from '/editor/dom.js';
import { createTransport } from '/editor/timesource.js';
import { createYouTubePlayer, youtubeAPILoading } from '/editor/youtube.js';
import { createNiconicoPlayer } from '/editor/niconico.js';
import { cover } from '/editor/cover.js';
import { watchBilibili } from '/editor/bilibili-bridge.js';
import { setupBilibiliEgg, bilibiliUnlocked, markBilibiliUnlocked } from '/editor/bilibili-egg.js';
import { parseSignedStart, formatSignedStart, startActions, typedStart } from '/editor/videostart.js';
import { setupCalltableDialog } from '/editor/calltable-dialog.js';

const { drafts: D, cheer, editor: E, suggest: S, lyrics: L, messages: M, paths: P, lyricsview: V, mixes: MX, video: VD, namecall: N, handoff: HO, groups: G } = lib;

// Consume the native draft link once, before any asynchronous editor startup.
function sessionValue(key, value) {
  try {
    if (value === undefined) return sessionStorage.getItem(key);
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
    return true;
  } catch { return null; }
}

function address(path) {
  const search = lib.browse.editorSearch(path, location.search);
  if (search !== location.search) history.replaceState(null, '', location.pathname + search + location.hash);
}
function acceptHandoff(payload) {
  if (!sessionValue(D.HANDOFF, payload)) return;
  if (HO.fromHash(location.hash)?.payload === payload) history.replaceState(null, '', location.pathname + location.search);
}
const incomingHash = HO.fromHash(location.hash);
const recoveringPayload = sessionValue(D.HANDOFF);

// A click on a video card on the home page (lib/browse.js): taken out of this tab's session storage at
// once. Only a choice by name overrides the chart's usual video.
const arrivedAt = Date.now();
const playIntent = (() => {
  try {
    const raw = sessionStorage.getItem(lib.browse.PLAY_KEY);
    sessionStorage.removeItem(lib.browse.PLAY_KEY);
    return raw;
  } catch { return null; }
})();

await globalThis.CBLocale?.ready;

const t = lib.i18n.liveTranslator(() => globalThis.CB_MESSAGES, {
  strict: /[?&]i18n-debug(?:[=&]|$)/.test(location.search || ''), warn: message => console.warn(message),
});
const fileWord = (key, params) => t.has(key) ? t(key, params) : null;
// lib/editor.js names kinds, members and the band in the page's language too.
lib.editor.useWords(t);

// The home page's cover, drawn where the video goes before the first frame (/editor/cover-sync.js), hands over to the player.
cover.bind({ words: key => t(key), connecting: () => youtubeAPILoading(), retry: () => { const video = state.video; if (video && (video.mode === 'failed' || video.loading) && video.link) loadVideo(video.link, video.again || {}); }, changed: () => renderVideo() });

const draftLocks = globalThis.navigator?.locks;
const drafts = D.repository(() => localStorage, draftLocks);
const documentDraft = D.documentDraft(drafts, draftLocks);
let openRequest = 0;
let original = null;
let relatedId = null;
let draftError = null;
let savingPayload = null;
let failedPaste = null;
let transitionRequest = 0;
let deleting = null;
const REPO = 'https://github.com/alexpsz/cheerbook';
const BAND_LEAD = 5;
const $ = id => document.getElementById(id);
const root = $('editor');
const audio = new Audio();
audio.preload = 'auto';
// The time comes from the audio file when one is chosen, otherwise from a silent clock.
const transport = createTransport(audio);

const state = {
  ed: null,
  library: null,
  // Every artist MIX on the site (/mix/artists.json); the ones for this song come first in the MIX list.
  artistMixes: null,
  // The repository path of the community file this chart was opened from, so it can be edited in place.
  sourcePath: null,
  sourceSha256: null,
  // the chart exactly as that community file gave it. "复制链接" is offered only while the chart on
  // screen is still this one: the link opens the published file, not the visitor's edits.
  sourceChart: null,
  audioURL: null,
  audioName: '',
  lyrics: null,
  lyricsText: '',
  // Whether the loaded lyrics are this chart's: kept for its song (lib/lyrics.js songLyricsKey) when another is opened.
  // False only for lyrics restored from an older draft that may hold another song's.
  lyricsOwned: true,
  // The video dialog was opened to change a loaded Bilibili video's start, not to paste a new link.
  changingStart: false,
  grid: null,
  gridNote: () => '',
  // The last analysis of the loaded audio, to go back to after tapping or typing a grid.
  autoGrid: null,
  autoNote: '',
  // A grid typed in by hand, `{ bpm, anchor, audioName, duration }`: kept with the draft and used
  // again when an audio file of that name and length is chosen, since a grid is in that recording's time.
  manualGrid: null,
  gridDialogShown: null,
  member: null,
  selected: null,
  suggestions: null,
  choices: new Map(),
  dismissed: new Set(),
  skippedShareVideos: new Set(),
  issues: [],
  taps: null,
  // When the last tempo tap came (seconds on the page clock): T counts as tempo tapping only right after one.
  tapsAt: 0,
  held: new Map(),
  fresh: null,
  analysisRun: 0,
  worker: null,
  calibrating: false,
  lyricsLookup: null,
  // The length that came with lyrics picked from an online search, until those lyrics are applied.
  lyricsDuration: null,
  // Whether this cheer has been edited against real audio; a cheer made on the silent clock alone
  // is reminded to say so in its note. Unknown for a file opened from elsewhere (counts as true).
  heard: false,
  // The timeline row whose "add here" actions are open, as `kind:start`; and the row to give focus back to after a rebuild.
  adding: null,
  // Whether the taps being counted are timed on the wall clock (no playback) rather than on the song.
  wallTaps: false,
  // 'community' for silent playback, 'audioChoice' for a newly opened chart with video over local audio.
  notice: null,
  // A pasted video or a hand-synced one: `{ mode: 'youtube' | 'niconico' | 'bilibili' | 'external' | 'failed', link, … }`.
  video: null,
  resumeVideo: null,
  deferredVideo: null,
  // Whether this cheer has been edited against a video that the page follows (YouTube).
  watched: false,
  // 重复这一段 on a phone: `{ start, end }` in playback time, played again and again, or null.
  loop: null,
  // 逐词跟拍 in progress: `{ index, words, presses, grid, spans, expectedStart }` (playback times), or null.
  wordTap: null,
};
const DISPLAY_KEY = 'cheerbook.editor.display.v1';
state.display = (() => {
  const saved = storage.get(DISPLAY_KEY) || {};
  const display = { original: saved.original !== false, kana: saved.kana === true, romaji: saved.romaji === true };
  return display.original || display.kana || display.romaji ? display : { original: true, kana: false, romaji: false };
})();
// Watching: the cheers along the bottom (the band), under each lyric line, or both (lib/editor.js cueDisplay).
const CUES_KEY = 'cheerbook.editor.cues.v1';
state.cues = V.cueDisplay(storage.get(CUES_KEY));
function applyCues() {
  root.dataset.band = state.cues.band ? 'on' : 'off';
  root.dataset.cues = state.cues.below ? 'below' : 'off';
}
applyCues();

// Phones: watching has a layout of its own (one screen: the player, what is shouted now, the lyrics and
// a bar of large buttons), and a phone opens the page for watching (lib/lyricsview.js entryMode).
// A computer's window made as narrow keeps the computer's. The mode a visitor picks is kept for the tab.
const PHONE_LAYOUT = '(max-width: 540px), (max-height: 500px) and (pointer: coarse)';
const MODE_KEY = 'cheerbook.editor.mode.v1';
// 现场喊法写成片假名还是平假名（默认片假名，与 MIX 库一致），添加全员与“换成现场喊法”共用。
const CALLNAME_SCRIPT_KEY = 'cheerbook.editor.callname-script.v1';
const savedCallNameScript = () => (storage.get(CALLNAME_SCRIPT_KEY) === 'hiragana' ? 'hiragana' : 'katakana');
const media = query => (typeof matchMedia === 'function' ? matchMedia(query) : null);
const phoneLayout = media(PHONE_LAYOUT);
function phoneDevice() {
  const touch = media('(pointer: coarse) and (hover: none)');
  const shortSide = typeof screen === 'object' && screen ? Math.min(screen.width, screen.height) : Infinity;
  return !!(touch && touch.matches) && shortSide <= 500;
}
// Keep the original desktop wording, including the initial MIX hint before a grid is set.
let desktopMixHint = 'editor.mix.libraryHint';
const shortcutTitles = [['undo','editor.toolbar.undoTitle'], ['redo','editor.toolbar.redoTitle'], ['tap-tempo','editor.beat.tapTempoTitle']];

function syncMixHint() {
  $('mix-hint').textContent = root.dataset.phone ? t(state.grid ? 'editor.mix.insertOnBeatPhone' : 'editor.mix.insertHere') : t(desktopMixHint);
}

/** Focuses a dialog's text field as it opens, on a computer only (see syncPhone). */
function focusField(input, { select = false } = {}) {
  if (root.dataset.phone || !input) return;
  input.focus();
  if (select) input.select();
}

/**
 * whether the page is wider than tall because the device is held sideways. On a touch device the
 * page's own shape cannot say: a keyboard (or a browser's bars) in a browser that shrinks the page leaves
 * a portrait phone with a page shorter than it is wide, and the landscape layout would take over mid-typing.
 * So there the device's orientation decides; a window on a computer goes by its shape as before.
 */
function heldSideways() {
  if (window.innerWidth <= window.innerHeight) return false;
  if (!window.matchMedia?.('(pointer: coarse)').matches) return true;
  const type = window.screen?.orientation?.type;
  if (typeof type === 'string') return type.startsWith('landscape');
  return typeof window.orientation === 'number' ? Math.abs(window.orientation) === 90 : true;
}

/** data-phone: "tall" (portrait) or "wide" (landscape) on a phone-sized screen, absent otherwise. Whether it changed. */
function syncPhone(force = false) {
  const value = phoneLayout && phoneLayout.matches ? (heldSideways() ? 'wide' : 'tall') : null;
  if (!force && (root.dataset.phone || null) === value) return false;
  if (value) root.dataset.phone = value;
  else delete root.dataset.phone;
  (value ? $('my-drafts') : $('song-summary-hint')).before($('draft-toggle'));
  const startInput = $('video-start-edit');
  startInput.inputMode = root.dataset.phone ? 'text' : 'decimal';
  if (value) startInput.enterKeyHint = 'done';
  else startInput.removeAttribute('enterkeyhint');
  for (const [id, title] of shortcutTitles) {
    const button = $(id);
    const touchTitle = button.id === 'tap-tempo' ? t('editor.beat.tapTempoPhoneTitle') : button.getAttribute('aria-label');
    button.title = root.dataset.phone ? touchTitle : t(title);
  }
  // A phone's dialog opens with focus on itself: a text field focused at once would raise the
  // on-screen keyboard over half the sheet before anything is chosen. A computer focuses the first field.
  // Not every browser honours autofocus on the dialog itself: whatever showModal focused gives way
  // to the dialog in the same task, before the keyboard comes up.
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.toggleAttribute('autofocus', !!value);
    if (value) dialog.tabIndex = -1; else dialog.removeAttribute('tabindex');
    if (!value || dialog.showModal.phoneFocus) continue;
    const showModal = dialog.showModal;
    dialog.showModal = function () {
      showModal.call(this);
      if (root.dataset.phone) this.focus({ preventScroll: true });
    };
    dialog.showModal.phoneFocus = true;
  }
  $('paste-intro').textContent = root.dataset.phone ? t('editor.paste.phoneIntro') : t('editor.paste.desktopIntro');
  syncMixHint();
  return true;
}
syncPhone();
// Liveglow runs on the Mac only: its link is hidden on a phone itself, not on a narrow computer window.
if (phoneDevice()) root.dataset.device = 'phone';
const chosenMode = {
  get() { try { return sessionStorage.getItem(MODE_KEY); } catch { return null; } },
  set(mode) { try { sessionStorage.setItem(MODE_KEY, mode); } catch { /* kept for this page only */ } },
};

// ---------------------------------------------------------------------------------------------
// Time: the source plays in playback time; a cheer file is in cheer time (playback + offset).

const position = () => transport.position();
const chart = () => state.ed.chart;
const cheerTime = pos => pos + (chart().offset || 0);
const playbackTime = time => time - (chart().offset || 0);
// With a video the song's own length comes first: the video usually runs on past the song.
const duration = () => (transport.kind === 'video' ? chart().song.duration || transport.duration() : transport.duration() || chart().song.duration || 0);
const hasAudio = () => transport.kind === 'audio';
const lyricLines = () => (state.lyrics && state.lyrics.lines.filter(line => Number.isFinite(line.start))) || [];
const lyricTexts = () => (state.lyrics ? state.lyrics.lines.map(line => line.text) : []);
const spans = () => (lyricLines().length ? S.spans(state.lyrics) : []);

// A message that only confirms something done, needing nothing from the maker (`brief`), is read out
// and shown for a few seconds, then fades from the toolbar: a confirmation like "已加载 YouTube 视频"
// left standing there says nothing. Errors and messages that ask for a step stay until the next one.
// `kind` says what a message is, never its wording (the words change with the page's language):
// 'done' reports something finished and is not repeated as a toast where the toolbar is clipped;
// 'action' (the default) asks for a step, warns, or reports a problem.
const BRIEF_SHOWN = 4000;
let statusTimer = 0;
let statusMessage = null;
// Capture the parameters when the action happens; a later edit may replace that song or video.
const statusWord = (key, params) => () => t(key, params);
function refreshStatus() {
  const node = $('status');
  if (!node.textContent || !statusMessage) return;
  const toast = $('phone-toast');
  if (!toast.hidden && toast.textContent === node.textContent) toast.textContent = statusMessage();
  node.title = node.textContent = statusMessage();
}
function status(message, flash = false, { brief = false, kind = 'action' } = {}) {
  statusMessage = typeof message === 'function' ? message : null;
  const text = statusMessage ? statusMessage() : message;
  const node = $('status');
  clearTimeout(statusTimer);
  node.classList.remove('fading');
  node.textContent = text;
  // It sits in the toolbar's one line, cut short when long: the whole message on hover (and read out).
  node.title = text;
  node.classList.toggle('flash', flash);
  // A clipped toolbar still announces the status. Also show actionable messages on screen.
  if ((flash && !brief && kind !== 'done')
      && (root.dataset.phone || getComputedStyle(node).clipPath !== 'none')) phoneToast(text);
  if (!brief) return;
  statusTimer = setTimeout(() => {
    const clearIt = () => { statusMessage = null; node.textContent = ''; node.title = ''; node.classList.remove('fading'); };
    if (reducedMotion()) { clearIt(); return; }
    node.classList.add('fading');
    statusTimer = setTimeout(clearIt, 400);
  }, BRIEF_SHOWN);
}

let toastTimer = 0;
function phoneToast(text) {
  const toast = $('phone-toast');
  if (!toast) return;
  clearTimeout(toastTimer);
  toast.textContent = text;
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, BRIEF_SHOWN);
}

// ---------------------------------------------------------------------------------------------
// Draft and editor lifecycle.

function newChart(song = {}) {
  const base = { title: song.title || '', artist: song.artist || '', duration: song.duration || 0 };
  return E.newChart(base, '');
}

function useChart(next, { compensation, quiet } = {}) {
  // A pending lift belongs to the chart where the finger went down, even across a resize.
  if (root.dataset.phone || [...state.held.values()].some(held => held.pointerId !== undefined)) dropHeld(null);
  cancelWordTap(null);
  setLoop(null);
  const keep = state.ed ? state.ed.compensation : E.DEFAULT_COMPENSATION;
  state.ed = new E.CheerEditor(next, { compensation: compensation ?? keep });
  if (state.member && !next.members.some(member => member?.id === state.member)) state.member = null;
  // The page's current member and the editor's are one (P, and a MIX's name).
  if (state.member) state.ed.selectMember(state.member);
  state.selected = null;
  state.suggestions = null;
  state.choices.clear();
  state.dismissed.clear();
  state.skippedShareVideos.clear();
  syncSongFields(true);
  if (!quiet) changed({ save: false });
  else renderAll();
}

function rememberDocument(view) {
  sessionValue(D.TAB, JSON.stringify(view));
  address(view.original || null);
}

function showDraftError(error) {
  draftError = error;
  $('draft-failure').hidden = !error;
  $('draft-manage').hidden = error !== 'quota';
  $('draft-error-text').textContent = error ? t(error === 'quota' ? 'editor.drafts.quota' : 'editor.drafts.failed') : '';
}

function saveNow() {
  if (!documentDraft.pending) return true;
  const result = documentDraft.flush();
  if (!result.ok) { showDraftError(result.error); return false; }
  showDraftError(null);
  if (savingPayload) {
    if (sessionValue(D.HANDOFF) === savingPayload) sessionValue(D.HANDOFF, null);
    if (HO.fromHash(location.hash)?.payload === savingPayload) history.replaceState(null, '', location.pathname + location.search);
    savingPayload = null;
  }
  rememberDocument({ id: result.value.id });
  if (state.sourcePath) relatedId = result.value.id;
  syncDraftSource();
  $('my-drafts').hidden = false;
  return true;
}
const delayedSave = debounce(saveNow, 400);
function saveDraft(force = false) {
  if (!state.ed) return;
  try { rememberVideo(); } catch { /* video preference is optional */ }
  if (!documentDraft.change(draftRecord(), force)) return;
  // The first edit gives a library view its durable identity immediately.
  if (!documentDraft.current) saveNow();
  else delayedSave();
}

let composing = null;
const fieldValues = new WeakMap();
function commitPendingFields() {
  const field = document.activeElement;
  if (composing) {
    const target = composing;
    composing = null;
    target.dispatchEvent(new Event('compositionend', { bubbles: true }));
  }
  if (fieldValues.has(field) && field.value !== fieldValues.get(field)) {
    fieldValues.set(field, field.value);
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
}
function flushPendingDraft() {
  if (!state.ed) return true;
  commitPendingFields();
  delayedSave.cancel();
  return saveNow();
}

function mayLeave() {
  return flushPendingDraft() || confirm(t('editor.drafts.leave'));
}

async function prepareDocument(record, confirmed = false) {
  const request = ++transitionRequest;
  let prepared;
  try { prepared = await documentDraft.prepare(record); }
  catch { prepared = { error: 'writeDenied' }; }
  if (request !== transitionRequest || (!confirmed && !mayLeave())) { documentDraft.discard(prepared); return null; }
  if (record?.id && record.id === documentDraft.current?.id && !prepared.busy && !prepared.error) prepared.record = documentDraft.current;
  return prepared;
}
function beginDocument(keepDialog) {
  ++openRequest;
  status('');
  delayedSave.cancel();
  if (state.audioURL && !hasAudio()) dropAudio({ quiet: true });
  state.analysisRun++;
  state.autoGrid = null;
  sourceKey = '';
  state.lyricsLookup?.abort();
  shareEditsPending = false;
  shareInitialCredits = null;
  for (const dialog of root.querySelectorAll('dialog[open]:not(#drafts-dialog)')) {
    if (dialog !== keepDialog) dialog.close('cancel');
  }
  for (const form of root.querySelectorAll('form:not(dialog form)')) form.reset();
  composing = null;
  state.lyricsDuration = null;
  original = relatedId = savingPayload = failedPaste = null;
  deleting = null;
  state.resumeVideo = state.deferredVideo = null;
  state.notice = null;
  closeVideo({ quiet: true });
  state.member = state.manualGrid = state.taps = null;
  state.tapsAt = 0;
  if (state.grid) setGrid(null, '');
  state.sourceChart = state.sourcePath = state.sourceSha256 = null;
  syncDraftSource();
}

function syncDraftSource() {
  const local = !!documentDraft.viewed;
  $('draft-toggle').hidden = !relatedId || !state.sourcePath;
  $('draft-toggle').textContent = t(local ? 'editor.drafts.see' : 'editor.drafts.back');
  $('draft-toggle').disabled = local && !original;
}

/**
 * Whether the chart on screen is still the community file it was opened from, with nothing changed.
 * undo gives the opened object back, so identity answers first; a chart typed back to what the file
 * says is a new object with the same content, so content answers next. That answer is kept per chart
 * object, since this is asked on every render.
 */
let sourceDiffers = null;
function sourceUnchanged() {
  if (!state.ed || !state.sourcePath || !state.sourceChart) return false;
  const now = chart();
  if (now === state.sourceChart) return true;
  if (sourceDiffers && sourceDiffers.chart === now && sourceDiffers.from === state.sourceChart) return false;
  if (E.same(state.sourceChart, now)) { state.sourceChart = now; return true; }
  sourceDiffers = { chart: now, from: state.sourceChart };
  return false;
}
// The short links of the community library (index.json `share`, by path), read only when a file from the
// library is open: the editor makes no link of its own, so it can never name a page that is not there.
// the index is asked for again when the read failed (SHARE_IDS_RETRY later, by itself up to
// SHARE_IDS_TRIES times, since a viewer left watching draws nothing new; after that only when the editor
// next draws itself, never sooner than that wait) or when a library file is opened that the index in hand
// does not list; the browser is told to check its copy with the site first, so an index cached before a
// deploy does not hide the link.
const SHARE_IDS_RETRY = 3000;
const SHARE_IDS_TRIES = 3;
let shareIdsFailed = 0;
let shareIds = null;
let shareIdsLoading = false;
let shareIdsWanted = true;
let shareIdsNotBefore = 0;
async function loadShareIds() {
  shareIdsLoading = true;
  shareIdsWanted = false;
  let ids = null;
  try {
    const reply = await fetch('/index.json', { credentials: 'omit', cache: 'no-cache' });
    if (reply.ok) {
      const index = await reply.json();
      ids = new Map();
      for (const item of Array.isArray(index?.cheers) ? index.cheers : []) {
        if (typeof item?.path === 'string' && /^[0-9a-f]{8}$/.test(item.share)) ids.set(item.path, item.share);
      }
    }
  } catch { /* without the index there is no link to copy; everything else works */ }
  shareIdsLoading = false;
  if (ids) { shareIds = ids; shareIdsFailed = 0; } else {
    shareIdsWanted = true;
    shareIdsNotBefore = Date.now() + SHARE_IDS_RETRY;
    if (++shareIdsFailed < SHARE_IDS_TRIES) setTimeout(syncShareLink, SHARE_IDS_RETRY);
  }
  syncShareLink();
}
/** The short link id of the chart on screen, or null: not from the library, changed since, or not in the index. */
const shareLinkId = () => (sourceUnchanged() && shareIds ? shareIds.get(state.sourcePath) || null : null);
function syncShareLink() {
  if (state.sourcePath && shareIdsWanted && !shareIdsLoading && Date.now() >= shareIdsNotBefore) loadShareIds();
  $('copy-link').hidden = !shareLinkId();
}
async function copyShareLink() {
  const id = shareLinkId();
  if (!id) return;
  const link = `${location.origin}/s/${id}/`;
  try {
    await navigator.clipboard.writeText(link);
    const said = statusWord('editor.status.share.linkCopied');
    status(said, true, { brief: true });
    // A phone, or a toolbar too narrow for the status, shows it on screen (as the lyric-line notice does).
    if (root.dataset.phone || getComputedStyle($('status')).clipPath !== 'none') phoneToast(said());
  } catch {
    // the browser refused the clipboard. The status line is one clipped line and the phone's notice
    // goes away by itself, so the link is shown in a dialog's field, selected, to be copied by hand
    // (as /share.js does on the song pages).
    const field = $('link-field');
    field.value = link;
    $('link-dialog').showModal();
    field.focus();
    field.select();
  }
}

/** The draft as this browser keeps it, from the editor as it is now. */
function draftRecord() {
  return {
    chart: chart(), compensation: state.ed.compensation, lyricsText: state.lyricsText, lyricsOwned: state.lyricsOwned,
    audioName: state.audioName, heard: state.heard, watched: state.watched, member: state.member, sourcePath: state.sourcePath, sourceSha256: state.sourceSha256, grid: state.manualGrid,
  };
}

/** After any change to the chart: re-check, re-render and remember the draft. */
function changed({ save = true, panel = true } = {}) {
  if (draftSnapshot && draftSnapshot !== chart()) resetDraftLink();
  if (save && hasAudio()) state.heard = true;
  if (save && (transport.kind === 'video' || manual())) state.watched = true;
  syncSource();
  check();
  renderAll({ panel });
  if ($('share-dialog').open) renderShare();
  if (save) saveDraft();
}

function markExported() {
  state.ed.markSaved();
}

function commit(next, coalescing) {
  if (!next) return;
  state.ed.apply(next, coalescing);
  changed();
}

// ---------------------------------------------------------------------------------------------
// Live check: the same reader the community checks use, plus the lyric check (spec §10).

const check = debounce(() => {
  const result = E.validateChart(chart(), { sharing: false });
  const issues = result.valid ? result.warnings.slice() : result.errors.slice();
  if (state.lyrics && lyricLines().length) {
    for (const found of L.lyricIssues(chart(), lyricTexts())) if (found.code === 'lyricOverlap') issues.push(found);
  }
  state.issues = issues.map(found => ({ ...found, error: !M.isWarning(found) }));
  renderIssues();
}, 120);

function eventIndexOf(path) {
  const match = /^events\[(\d+)\]/.exec(path || '');
  return match ? Number(match[1]) : null;
}

// ---------------------------------------------------------------------------------------------
// Audio: local file only, played through a blob: URL; the beat is analysed in a worker.

function pickAudio() { $('audio-file').click(); }

async function loadAudio(file) {
  if (!file) return;
  state.deferredVideo = null;
  cancelWordTap(t('editor.status.words.sourceChanged'), 'action');
  closeVideo({ quiet: true });
  if (state.audioURL) URL.revokeObjectURL(state.audioURL);
  state.audioURL = URL.createObjectURL(file);
  state.audioName = file.name;
  audio.src = state.audioURL;
  status(statusWord('editor.status.audio.loading', { file: file.name }));
  const request = openRequest, url = state.audioURL;
  const meta = await new Promise(resolve => {
    const done = () => { audio.removeEventListener('loadedmetadata', done); audio.removeEventListener('error', fail); resolve(true); };
    const fail = () => { audio.removeEventListener('loadedmetadata', done); audio.removeEventListener('error', fail); resolve(false); };
    audio.addEventListener('loadedmetadata', done);
    audio.addEventListener('error', fail);
  });
  if (request !== openRequest || url !== state.audioURL) return;
  if (!meta) {
    status(statusWord('editor.status.audio.unsupported'), true);
    // The element now points at a file it cannot play, whatever it played before.
    dropAudio({ quiet: true });
    return;
  }
  transport.useAudio();
  transport.setRate(Number($('rate').value) || 1);
  const song = chart().song;
  const guess = guessSong(file.name);
  const edits = {};
  if (!song.title && guess.title) edits.title = guess.title;
  if (!song.artist && guess.artist) edits.artist = guess.artist;
  let mismatch = '';
  if (!song.duration || !chart().events.length) edits.duration = Math.round(audio.duration * 1000) / 1000;
  else if (!cheer.matchSong({ title: 'x', artist: 'x', duration: song.duration }, { title: 'x', artist: 'x', duration: audio.duration })) {
    mismatch = t('editor.status.audio.durationMismatch', {
      chartDuration: formatClock(song.duration), audioDuration: formatClock(audio.duration),
    });
  }
  if (Object.keys(edits).length) updateSong(edits, 'song');
  if (mismatch) status(mismatch, true);
  syncSource();
  renderAll();
  analyseBeat(file);
}

/** "Artist - Title.mp3" → both; otherwise the file name is the title. */
function guessSong(name) {
  const base = name.replace(/\.[^.]+$/, '').replace(/^\d{1,3}[\s._-]+/, '').trim();
  const parts = base.split(/\s+[-–—]\s+/);
  return parts.length === 2 ? { artist: parts[0].trim(), title: parts[1].trim() } : { title: base };
}

// ---------------------------------------------------------------------------------------------
// A pasted video. YouTube is followed through its own player API; Bilibili can only be
// shown, so the cheers run on the silent clock, started by hand when the song starts ("手动对时"),
// as they do for a video playing anywhere else — unless the visitor installed this site's user
// script, which then reports from inside the player and Bilibili is followed too (`synced`,
// site/editor/bilibili-bridge.js).

const VIDEOS_KEY = 'cheerbook.editor.videos.v1';
// 按歌记住的歌词（lib/lyrics.js songLyricsKey），只在这个浏览器里。
const LYRICS_KEY = 'cheerbook.editor.lyrics.v1';
const manual = () => (state.video && ((state.video.mode === 'bilibili' && !state.video.synced) || state.video.mode === 'external') ? state.video : null);
/** Whether the loaded video is the time: YouTube, or Bilibili while the visitor's script reports from it. */
const follows = video => !!video && !video.loading && (VD.followsByAPI({ platform: video.mode }) || (video.mode === 'bilibili' && video.synced === true));
const platformName = link => (link.platform === 'youtube' ? 'YouTube' : link.platform === 'niconico' ? 'niconico' : 'Bilibili');

// The videos the cheer file itself carries (spec/README.md §3.6) that this page can play.
// Written into the file only when the maker asks ("附带到这份应援"); pasting and adjusting stay in this browser.
const fileVideos = () => (Array.isArray(chart().videos) ? chart().videos : []).filter(entry => VD.linkFromFile(entry));
const videoKinds = () => ({
  mv: t('editor.video.kind.mv'),
  audio: t('editor.video.kind.audio'),
  performance: t('editor.video.kind.performance'),
  live: t('editor.video.kind.live'),
  other: t('editor.video.kind.other'),
});
/** Where the song's 0 s is in the video now loaded: one value for what is shown, remembered and written (lib/video.js). */
const songStartOf = video => VD.loadedSongStart(video, transport.videoOffset);
// A start in a sentence: "视频 0:12.3", or for a video that begins mid-song "−0:01.2（视频从歌曲 0:01.2 开始）".
const startWords = start => start < 0
  ? t('editor.timing.signedMidSong', { offset: formatSignedStart(start), start: formatSignedStart(-start) })
  : t('editor.timing.signedStart', { start: formatSignedStart(start) });
const describeStart = start => start < 0
  ? t('editor.timing.videoStartsAt', { start: formatTime(-start) })
  : t('editor.timing.songStartsAt', { start: formatTime(start) });

function describeFileVideo(entry) {
  const link = VD.linkFromFile(entry), offset = VD.fileStart(entry);
  const platform = platformName(link);
  const site = link.platform === 'bilibili' && link.page > 1 ? t('editor.video.platformPage', { platform, page: link.page }) : platform;
  const start = describeStart(offset);
  const kind = videoKinds()[entry.kind];
  return t(kind ? 'editor.video.descriptionWithKind' : 'editor.video.description', { site, kind, start });
}
function fileVideoChoice(entry) {
  const link = VD.linkFromFile(entry), start = VD.fileStart(entry);
  return VD.followsByAPI(link) ? { link, fromFile: true, offset: start, marked: start !== 0 }
    : { link, fromFile: true, start: start > 0 ? Math.floor(start) : null, songStart: start };
}

function savedVideoChoice(saved) {
  return { link: saved.link, marked: saved.marked === true, offset: Number.isFinite(saved.offset) ? saved.offset : 0,
    start: Number.isInteger(saved.start) && saved.start > 0 ? saved.start : null,
    songStart: Number.isFinite(saved.songStart) ? saved.songStart : null };
}

/** What a remembered video is kept under: the community file, or the song when it has a name. */
function chartKey() {
  const song = chart().song;
  return state.sourcePath || (song.title && song.artist ? [song.artist, song.title].join('\n') : null);
}

function rememberVideo() {
  const key = chartKey(), video = state.video;
  // Not while it is still loading: the start it will have is not in place yet.
  if (!key || !video || !video.link || video.mode === 'failed' || video.loading) return;
  const all = videoHistory();
  // `custom`: the listener's own choice (another video, or another start than the file's), which then
  // comes before the file's videos next time; a video used as the file has it is not.
  const songStart = songStartOf(video);
  all[key] = {
    link: video.link, offset: VD.followsByAPI(video.link) ? transport.videoOffset : 0, marked: video.marked === true, start: video.start ?? null,
    ...(video.mode === 'bilibili' ? { songStart } : {}), custom: !VD.matchesFile(video.link, songStart ?? 0, fileVideos()), v: VD.RECORD_VERSION, at: Date.now(),
  };
  storage.set(VIDEOS_KEY, Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 20)));
}

/** What is remembered, without anything that is not a record (the store may hold what an older page or an extension left). */
function videoHistory() {
  const saved = storage.get(VIDEOS_KEY);
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  return Object.fromEntries(Object.entries(saved)
    .filter(([, entry]) => entry && typeof entry === 'object' && !Array.isArray(entry) && entry.link && typeof entry.link === 'object')
    .map(([key, entry]) => [key, { ...entry, at: typeof entry.at === 'number' && Number.isFinite(entry.at) ? entry.at : 0 }]));
}

function preferredVideo(files = fileVideos()) {
  const key = chartKey();
  const saved = key ? videoHistory()[key] : null;
  if (!files.length) return saved && VD.videoWatchURL(saved.link) ? savedVideoChoice(saved) : null;
  const choice = lib.browse.cardChoice(files, saved);
  return choice.own ? savedVideoChoice(saved) : fileVideoChoice(files[choice.index]);
}

// Only a width-deferred load is retried by resize. Closing a player keeps its alignment for the menu.
const videoFits = () => root.clientWidth >= px($('video-frame'), 'minWidth');
function openChartVideo(explicitEntry) {
  if (state.video || hasAudio() || state.audioURL) return;
  const choice = explicitEntry ? fileVideoChoice(explicitEntry) : preferredVideo();
  if (!choice) return;
  if (videoFits()) loadVideo(choice.link, choice);
  else state.deferredVideo = choice;
}

function renderVideoChoices() {
  const video = state.video, files = fileVideos();
  const menu = $(video ? 'video-alternatives' : 'source-videos');
  $(video ? 'source-videos' : 'video-alternatives').hidden = true;
  const first = video ? null : state.resumeVideo || state.deferredVideo || preferredVideo(files);
  const choices = [];
  if (first) choices.push({ ...first, label: t('editor.video.offer.loadNamed', { what: platformName(first.link) }) });
  for (const entry of files) {
    if (!VD.sameVideo(entry, video?.link || first?.link)) choices.push({ ...fileVideoChoice(entry), label: describeFileVideo(entry) });
  }
  clear(menu).append(...choices.map(choice => h('button', { type: 'button',
    onclick: () => loadVideo(choice.link, choice) }, choice.label)));
  if (video?.fromFile && files.some(entry => VD.sameVideo(entry, video.link))) {
    menu.append(h('p', { class: 'menu-note' }, t('editor.video.attachment.unchecked')));
  }
  menu.hidden = !menu.childElementCount;
}

function openVideoDialog() {
  state.changingStart = false;
  $('video-link').value = '';
  $('video-start').value = '';
  renderVideoDialog();
  $('video-dialog').showModal();
  focusField($('video-link'));
}

/**
 * Bilibili's player cannot be moved from this page, and its own controls may offer no seeking: the
 * dialog opens again on the loaded video with its start filled in, to load it from another point.
 */
function changeBilibiliStart() {
  const video = state.video;
  if (!video || video.mode !== 'bilibili') return;
  state.changingStart = true;
  $('video-link').value = VD.videoWatchURL(video.link) || '';
  $('video-start').value = video.start ? formatClock(video.start) : '';
  renderVideoDialog();
  $('video-dialog').showModal();
  focusField($('video-start'), { select: true });
}

/** Reads the pasted link and says what it is; returns it when it is one this page can load. */
// a link is not judged while it is still being typed: a half-typed address is not a mistake.
// The complaint waits for a pause (or for the field to be left); a recognised link shows at once.
let videoLinkPause = 0;
function typedVideoLink() {
  clearTimeout(videoLinkPause);
  renderVideoDialog({ typing: true });
  videoLinkPause = setTimeout(renderVideoDialog, 900);
}
function renderVideoDialog({ typing = false } = {}) {
  if (typing !== true) clearTimeout(videoLinkPause);
  const text = $('video-link').value.trim();
  const found = text ? VD.parseVideoLink(text) : null;
  const ok = !!found && found.ok;
  const bilibili = ok && found.platform === 'bilibili';
  $('video-load').disabled = !ok;
  $('video-start-row').hidden = !bilibili;
  $('video-start-note').hidden = !bilibili;
  if (!bilibili) $('video-start').value = '';
  else if (!$('video-start').value && found.start) $('video-start').value = formatClock(found.start);
  $('video-recognized').textContent = !text || (!ok && typing === true) ? ''
    : !ok ? t(found.reason === 'shortLink' ? 'editor.video.dialog.shortLink' : 'editor.video.dialog.unknownLink')
      : bilibili ? t(bilibiliUnlocked() ? 'editor.video.dialog.bilibiliAuto' : 'editor.video.dialog.bilibiliManual')
        : t(found.platform === 'niconico' ? 'editor.niconico.recognized' : 'editor.video.dialog.youtube');
  return ok ? found : null;
}

/** Where in a video to start, as typed: seconds, m:ss or h:mm:ss, from 0 up to a day (a song's length is read elsewhere and is stricter). */
function parseStartClock(text) {
  const match = /^(\d{1,5})(?:[:：](\d{1,2}))?(?:[:：](\d{1,2}))?$/.exec(String(text).trim());
  if (!match) return null;
  const parts = match.slice(1).filter(part => part !== undefined).map(Number);
  if (parts.slice(1).some(part => part >= 60)) return null;
  const seconds = parts.reduce((total, part) => total * 60 + part, 0);
  return seconds <= 86400 ? seconds : null;
}

function loadFromDialog() {
  const link = renderVideoDialog();
  if (!link) return;
  let start = null;
  if (link.platform === 'bilibili' && $('video-start').value.trim()) {
    start = parseStartClock($('video-start').value);
    if (start === null) {
      $('video-recognized').textContent = t(state.changingStart ? 'editor.video.dialog.invalidRestart' : 'editor.video.dialog.invalidStart');
      return;
    }
  }
  $('video-dialog').close('load');
  // 新贴的正是这份应援用过或附带的视频、又没给起点时，沿用对好的起点，不从 0 开始；
  // 本机自定义过的优先。“改起点”时清空起点框仍是从头加载。
  const key = chartKey(), files = fileVideos();
  const choice = VD.pastedVideoChoice({ link, typedStart: start, changing: state.changingStart, saved: key ? videoHistory()[key] : null, fileVideos: files });
  if (choice.kind === 'file') {
    const file = fileVideoChoice(files[choice.index]);
    loadVideo(file.link, { ...file, fromFile: false });
    return;
  }
  if (choice.kind === 'saved') {
    loadVideo(link, savedVideoChoice(videoHistory()[key]));
    return;
  }
  loadVideo(link, { start, fromFile: state.changingStart && state.video?.fromFile && VD.sameVideo(state.video.link, link) });
}

/**
 * Loads the video of a link that lib/video.js has read (never a string the visitor typed).
 * `start` is where Bilibili's player should open; `offset` and `marked` restore a YouTube start.
 */
async function loadVideo(link, { start = null, offset = null, marked = false, songStart = null, fromFile = false } = {}) {
  if (!videoFits()) {
    status(statusWord('editor.status.video.tooNarrow'), true);
    return;
  }
  closeVideo({ quiet: true });
  state.resumeVideo = state.deferredVideo = null;
  if (state.notice) {
    state.notice = null;
    syncSource();
  }
  if (hasAudio()) dropAudio({ quiet: true });
  if (link.platform === 'bilibili') {
    const src = VD.bilibiliEmbedURL(link, start === null ? {} : { start });
    if (!src) return;
    // The frame may run its player and open Bilibili in a new tab, but can never navigate this page away.
    const player = h('iframe', {
      src, title: t('editor.video.bilibiliFrame'), allow: 'fullscreen; encrypted-media; picture-in-picture', allowfullscreen: true,
      sandbox: 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation',
    });
    clear($('video-frame')).append(player);
    // `songStart`: where the song's 0 s is in the video, which a file may put before the video begins.
    const video = { mode: 'bilibili', link, fromFile, start, songStart: Number.isFinite(songStart) ? songStart : start ?? 0, phase: 'standby', nudge: 0 };
    state.video = video;
    // Hand timing first; the visitor's own script, if any, answers from inside the player.
    video.bridge = watchBilibili(player, link, {
      notify: name => transport.notify(name),
      onSync: source => bilibiliSynced(video, source),
      onLost: () => bilibiliLost(video, 'editor.status.video.bilibiliDisconnected'),
      onBlocked: () => status(statusWord('editor.status.video.blocked'), true),
      onStall: () => { const dropped = letGoRecording(); if (dropped) status(statusWord('editor.status.video.stalled', { dropped }), true); },
    });
    restAtStart();
    rememberVideo();
    syncSource();
    renderVideo();
    const lead = formatTime(-state.video.songStart);
    const message = !transport.ready ? statusWord('editor.status.video.bilibiliNeedDuration')
      : state.video.songStart < 0 ? statusWord('editor.status.video.bilibiliMidSong', { lead })
        : statusWord('editor.status.video.bilibiliReady');
    status(message, true, { kind: 'done' });
    return;
  }
  // `again` is what a retry needs, so a start marked earlier survives a failed load.
  const video = { mode: link.platform === 'niconico' ? 'niconico' : 'youtube', link, fromFile, loading: true, marked: false, again: { offset, marked } };
  state.video = video;
  renderVideo();
  try {
    let from = offset ?? link.start ?? 0;
    const events = {
      notify: name => transport.notify(name), current: () => state.video === video,
      onError: kind => { if (state.video === video) videoFailed(video, kind); },
    };
    const player = video.mode === 'niconico' ? await loadNiconico(video, from, events)
      : await createYouTubePlayer($('video-frame'), link.id, { start: from, ...events });
    // Closed, or another one chosen, while this one was loading.
    if (state.video !== video) { player.destroy(); return; }
    video.player = player;
    video.loading = false;
    // A start remembered for another upload of this length no longer fits: begin at the top.
    const stale = player.duration() > 0 && from >= player.duration();
    if (stale) from = 0;
    video.marked = !stale && (marked || from !== 0);
    // Before the video becomes the source, so filling in a length is not taken for editing against it.
    // A length that has not arrived (0) says nothing yet, whatever the start (it may be negative).
    if (player.duration() > 0) fillLengthFromVideo(player.duration() - from);
    transport.useVideo(player, from);
    transport.setRate(Number($('rate').value) || 1);
    rememberVideo();
    syncSource();
    renderVideo();
    frame(true);
    // An MV often runs longer than the recording a cheer was timed to (an intro, a drama part): at 0:00
    // the cheers would all come early by however long the video plays before the song starts.
    const extra = player.duration() - (chart().song.duration || 0);
    let message;
    if (video.marked) {
      message = () => t('editor.status.video.youtubeMarked', { platform: platformName(link), start: describeStart(from) });
    } else {
      const collapsed = root.dataset.timing === 'collapsed';
      const longer = chart().song.duration > 0 && extra >= 2;
      let key;
      if (longer) {
        key = firstLine()
          ? (collapsed ? 'editor.status.video.youtubeLongFirstLineCollapsed' : 'editor.status.video.youtubeLongFirstLine')
          : (collapsed ? 'editor.status.video.youtubeLongSongStartCollapsed' : 'editor.status.video.youtubeLongSongStart');
      } else {
        key = firstLine()
          ? (collapsed ? 'editor.status.video.youtubeFirstLineCollapsed' : 'editor.status.video.youtubeFirstLine')
          : (collapsed ? 'editor.status.video.youtubeSongStartCollapsed' : 'editor.status.video.youtubeSongStart');
      }
      message = () => t(key, { platform: platformName(link), count: Math.round(extra), mark: markName() });
    }
    status(message, true, { brief: !!video.marked, kind: 'done' });
  } catch (error) {
    if (state.video === video) videoFailed(video, error && error.message);
  }
}

// niconico: its embed player is followed like YouTube's, at 1× only (site/editor/niconico.js).
let niconicoPlayers = 0;
/** Opens a niconico link's player at a whole second (the most its address can say) and resolves with its source. */
function loadNiconico(video, from, events) {
  const link = video.link;
  const playerId = 'cheerbook-' + ++niconicoPlayers;
  const opensAt = Math.max(0, Math.floor(from));
  const src = VD.niconicoEmbedURL(link, { start: opensAt, playerId });
  if (!src) return Promise.reject(new Error('failed'));
  return createNiconicoPlayer($('video-frame'), src, playerId, {
    ...events, start: opensAt, videoId: link.id, title: t('editor.niconico.frameTitle'),
    onBlocked: () => status(statusWord('editor.niconico.playBlocked'), true),
    // Closing or replacing the video while it loads lets it go at once (closeVideo, videoFailed).
    onCreate: cancel => { video.cancelLoad = cancel; },
    // The visitor (or the player at the end) moved on to another video inside the frame: no longer followed.
    onSwitched: () => { if (state.video === video) videoFailed(video, 'switched'); },
  });
}

/** A cheer with no length yet takes the rest of the video, until "歌到这里结束" says better. */
function fillLengthFromVideo(seconds) {
  if (chart().song.duration || !(seconds >= 10)) return;
  // The page did this, not the maker: it does not count as editing against the video.
  const watched = state.watched;
  updateSong({ duration: Math.min(7200, Math.round(seconds * 1000) / 1000) }, 'song');
  state.watched = watched;
}

function videoFailed(video, kind) {
  // What a retry should restore: the start as the maker last left it, read before the video is let go.
  const again = transport.kind === 'video' ? { offset: transport.videoOffset, marked: video.marked === true } : video.again || {};
  if (transport.kind === 'video') transport.useSilent(chart().song.duration || 0);
  if (video.player) video.player.destroy();
  else if (video.cancelLoad) video.cancelLoad();
  clearVideoFrame();
  state.video = { mode: 'failed', link: video.link, fromFile: video.fromFile, failure: kind, again: { ...again, fromFile: video.fromFile } };
  syncSource();
  renderVideo();
  frame(true);
}

/**
 * The visitor's script answered from inside the Bilibili player (site/editor/bilibili-bridge.js): the
 * video is the time from here on, at the song start it was loaded with, and every YouTube tool works.
 */
function bilibiliSynced(video, source) {
  if (state.video !== video) { source.destroy(); return; }
  // What was being recorded on the hand clock would end on the video's: it is let go, and said so.
  const dropped = letGoRecording();
  Object.assign(video, { synced: true, player: source, phase: 'standby', nudge: 0, ended: false });
  // A start remembered for another upload of this length no longer fits: begin at the top.
  const stale = video.songStart >= source.duration();
  if (stale) { video.songStart = 0; video.start = null; source.seek(0); }
  video.marked = video.songStart !== 0;
  fillLengthFromVideo(source.duration() - video.songStart);
  transport.useVideo(source, video.songStart);
  transport.setRate(Number($('rate').value) || 1);
  rememberVideo();
  syncSource();
  renderVideo();
  frame(true);
  const first = !bilibiliUnlocked();
  markBilibiliUnlocked();
  if (stale) { status(statusWord('editor.status.video.staleStartWithRecording', { mark: markName(), dropped }), true); return; }
  const message = first ? statusWord('editor.status.video.bilibiliUnlocked', { dropped })
    : video.marked ? statusWord('editor.status.video.bilibiliFollowing', { dropped })
      : statusWord(firstLine() ? 'editor.status.video.bilibiliMarkFirstLine' : 'editor.status.video.bilibiliMarkSongStart', { mark: markName(), dropped });
  status(message, true, { brief: !first && video.marked && !dropped, kind: first ? 'done' : 'action' });
}

/** Back to hand timing (the script stopped answering, or the visitor chose it); the start found so far is kept for it. */
function bilibiliLost(video, messageKey, kind = 'action') {
  if (state.video !== video || !video.synced) return;
  // What was being recorded on the video's clock would end on the hand clock: it is let go, and said so.
  const dropped = letGoRecording();
  const start = transport.kind === 'video' ? transport.videoOffset : video.songStart;
  // Hand timing runs at 1× from "开始": when the script still answers (the visitor chose this), the
  // video is set back to 1× and paused, then let go (the script stops watching the player).
  const source = video.player;
  if (source && source.rate !== 1) source.setRate(1);
  Object.assign(video, { synced: false, player: null, songStart: start, phase: 'standby', nudge: 0 });
  transport.useSilent(chart().song.duration || 0);
  // The clock may keep a rate chosen here earlier, whatever the rate button shows now.
  transport.setRate(1);
  if (video.bridge) video.bridge.destroy();
  restAtStart();
  rememberVideo();
  syncSource();
  renderVideo();
  frame(true);
  status(statusWord(messageKey, { dropped }), true, { kind });
}

/**
 * The time source is about to change under what is being recorded (a stick held, a word tap, taps
 * for a tempo): all of it is let go, as nothing would end on the clock it began on. Returns the words
 * to add to the message that says why, or ''.
 */
function letGoRecording() {
  const held = state.held.size > 0, tapping = !!state.wordTap;
  dropHeld(null);
  cancelWordTap(null);
  if (state.taps) { state.taps = null; syncTapButton(); }
  return held ? t('editor.status.recording.cancelled') : tapping ? t('editor.status.words.cancelled') : '';
}

/** Hand sync waits at 0:00 for "开始", whatever the silent clock was doing. */
function restAtStart() {
  if (transport.kind !== 'silent') return;
  transport.pause();
  transport.seek(0);
}

/** "外部播放 · 手动对时": the video or the song plays somewhere else; the cheers are started by hand. */
function startExternal() {
  closeVideo({ quiet: true });
  if (hasAudio()) dropAudio({ quiet: true });
  state.video = { mode: 'external', link: null, phase: 'standby', nudge: 0 };
  state.resumeVideo = state.deferredVideo = null;
  restAtStart();
  syncSource();
  renderVideo();
  status(statusWord(transport.ready ? 'editor.status.video.externalReady' : 'editor.status.video.externalNeedDuration'), true);
}

function currentVideoChoice(video) {
  if (!video.link) return null;
  const timing = transport.kind === 'video' ? { offset: transport.videoOffset, marked: video.marked } : video.again;
  return { ...timing, link: video.link, fromFile: video.fromFile, start: video.start, songStart: video.synced ? transport.videoOffset : video.songStart };
}

/** Empties the video area, but for the home page's cover while it still holds the place (the same node, so it keeps focus). */
function clearVideoFrame() {
  for (const child of [...$('video-frame').childNodes]) if (!cover.owns(child)) child.remove();
}

function closeVideo({ quiet = false, keepWordTap = false } = {}) {
  const video = state.video;
  if (!video) return;
  if (!quiet) state.resumeVideo = currentVideoChoice(video);
  if (!keepWordTap) cancelWordTap(null);
  // The silent clock takes over from where the video was, so it is asked before the player goes.
  if (transport.kind === 'video') transport.useSilent(chart().song.duration || 0);
  if (video.player) video.player.destroy();
  else if (video.cancelLoad) video.cancelLoad();
  if (video.bridge) video.bridge.destroy();
  clearVideoFrame();
  state.video = null;
  $('rate').disabled = false;
  syncSource();
  renderVideo();
  frame(true);
  if (!quiet) {
    status(statusWord(video.link ? 'editor.status.video.closed' : 'editor.status.video.manualEnded'), true, { brief: true });
    $('more-button').focus();
  }
}

/** "开始" when the song starts; with `line` (synced lyrics' first sung line), "首句起跑" as that line begins. */
function manualStart(line = null) {
  const hand = manual();
  if (!hand) return;
  if (!transport.ready) { status(statusWord('editor.status.video.needDuration'), true); return; }
  // A Bilibili video that begins after the song's 0 s: "开始" at its first frame is that far in.
  const lead = hand.mode === 'bilibili' && hand.songStart < 0 ? -hand.songStart : 0;
  if (lead >= duration()) { status(statusWord('editor.status.video.startsAfterSong'), true); return; }
  // Pressed a reaction time after the line began, as "对齐首句" takes it (lib/video.js startFromPress).
  const from = line ? line.start + state.ed.compensation : lead;
  if (from >= duration()) return;
  hand.phase = 'running';
  hand.nudge = 0;
  transport.seek(from);
  transport.play();
  syncSource();
  renderVideo();
}

/** 提前 / 推后: the cheers come that much sooner or later from here on; the running total stays in view. */
function manualNudge(delta) {
  const hand = manual();
  if (!hand || hand.phase !== 'running') return;
  hand.nudge = Math.round((hand.nudge + delta) * 10) / 10;
  seek(position() + delta);
  renderVideo();
}

function manualReset() {
  cancelWordTap(null);
  const hand = manual();
  if (!hand) return;
  hand.phase = 'standby';
  hand.nudge = 0;
  hand.ended = false;
  transport.pause();
  transport.seek(0);
  syncSource();
  renderVideo();
  frame(true);
}

/** The rate the video plays at: the reaction time is wall time, and the video ran on at this rate meanwhile. */
const playRate = () => Number($('rate').value) || 1;
/** The first sung line of the synced lyrics (lib/video.js firstSungLine), the anchor for "对齐首句"; null without one. */
const firstLine = () => VD.firstSungLine(state.lyrics);
/** The main timing action's name, as the status messages refer to it. */
const markName = () => t(firstLine() ? 'editor.timing.alignFirstLine' : 'editor.timing.markStart');

/**
 * One press of "设为起点" (`line` null: the song's 0 s is where the video is) or "对齐首句" (`line`: the
 * first sung line begins where the video is). Pressed while it plays, the press comes a little after
 * the note: the calibrated reaction time comes off, once, inside lib/video.js startFromPress.
 */
function pressStart(line) {
  const video = state.video;
  if (!video || transport.kind !== 'video') return;
  const lag = transport.paused ? 0 : state.ed.compensation;
  const start = VD.startFromPress({ videoPosition: transport.videoPosition(), lineStart: line ? line.start : 0, lag, rate: playRate() });
  if (start === null) { status(statusWord('editor.status.video.invalidStart'), true); return; }
  setStart(start);
  if (!line) { status(statusWord('editor.status.video.startSet', { start: startWords(transport.videoOffset) }), true, { brief: true }); return; }
  status(statusWord('editor.status.video.firstLineAligned', { start: formatSignedStart(transport.videoOffset) }), true, { brief: true });
}
/** YouTube: the song starts where the video is now; from then on the editor's time is the song's. */
function markStart() { pressStart(null); }
/** YouTube with synced lyrics: the first sung line begins where the video is now. */
function alignFirstLine() {
  const line = firstLine();
  if (!line) { status(statusWord('editor.status.video.noFirstLine'), true); return; }
  pressStart(line);
}
/** The song's 0 s in the video (negative: the video begins after it); every change goes through here. */
function setStart(seconds) {
  const video = state.video;
  if (!video || transport.kind !== 'video') return;
  transport.setVideoOffset(Math.round(seconds * 1000) / 1000);
  video.marked = transport.videoOffset !== 0;
  afterOffset();
}
function nudgeStart(delta) {
  if (transport.kind !== 'video') return;
  setStart(transport.videoOffset + delta);
}
/** The start the cheer file gives this video, when it gives one. */
function fileStartFor(video) {
  const entry = video && video.link ? fileVideos().find(item => VD.sameVideo(item, video.link)) : null;
  return entry ? VD.fileStart(entry) : null;
}
/** "从起点前 2 秒试听": plays from just before the song's 0 s, to hear whether the clock passes 0:00 with the first note. */
function previewStart() {
  const video = state.video;
  if (!video || !video.player || transport.kind !== 'video') return;
  const length = video.player.duration();
  const to = Math.max(0, transport.videoOffset - 2);
  video.player.seek(length > 0 ? Math.min(to, Math.max(0, length - 1)) : to);
  if (transport.paused) transport.play();
}
// What the start field opened with, so Enter on it unchanged keeps the start to the millisecond.
let startEdit = null;
function editStart(open) {
  const input = $('video-start-edit'), value = $('video-mark-at');
  if (open) {
    startEdit = { shown: formatSignedStart(transport.videoOffset), start: transport.videoOffset };
    input.value = startEdit.shown;
    value.hidden = true; input.hidden = false; input.focus(); input.select();
    return;
  }
  startEdit = null;
  input.hidden = true; value.hidden = false;
}

function commitStart(focusValue) {
  const input = $('video-start-edit');
  // The exact start only while it is still the one in use (a late video length can reset it meanwhile).
  const kept = startEdit && startEdit.start === transport.videoOffset ? startEdit : null;
  const seconds = kept ? typedStart(input.value, kept.shown, kept.start) : parseSignedStart(input.value);
  if (seconds === null) { status(statusWord('editor.status.video.startFormat'), true); return; }
  const length = state.video && state.video.player ? state.video.player.duration() : 0;
  if (length > 0 && seconds >= length) { status(statusWord('editor.status.video.startBeyondVideo', { duration: formatTime(length) }), true); return; }
  editStart(false);
  setStart(seconds);
  if (focusValue) $('video-mark-at').focus();
  status(statusWord('editor.status.video.songStartSet', { start: startWords(transport.videoOffset) }), true, { brief: true });
}

function wireStartEdit() {
  $('video-mark-at').addEventListener('click', () => editStart(true));
  $('video-start-edit').addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); editStart(false); $('video-mark-at').focus(); return; }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    commitStart(true);
  });
  $('video-start-edit').addEventListener('blur', () => {
    if (!startEdit) return;
    if (root.dataset.phone) commitStart(false);
    else editStart(false);
  });
}

function afterOffset() {
  cancelWordTap(t('editor.status.words.startChanged'), 'action');
  rememberVideo();
  syncSource();
  renderVideo();
  frame(true);
}
/**
 * Cheers that a song of `seconds` would leave past its end (the format allows 5 s over): a length
 * that cuts them off would make a file this page itself refuses to open, so it is not taken.
 */
function pastEnd(seconds) {
  const late = chart().events.filter(event => event.end > seconds + 5);
  if (!late.length) return '';
  const last = Math.max(...late.map(event => event.end));
  return t('editor.timing.pastEnd', { count: late.length, end: formatTime(playbackTime(last)) });
}

/** YouTube, while making a cheer: the song ends where the video is now. */
function markEnd() {
  if (transport.kind !== 'video') return;
  const seconds = Math.round(position() * 1000) / 1000;
  if (seconds < 10) { status(statusWord('editor.status.video.endTooEarly'), true); return; }
  if (seconds > 7200) { status(statusWord('editor.status.song.tooLong'), true); return; }
  const conflict = pastEnd(seconds);
  if (conflict) { status(statusWord('editor.status.song.durationConflict', { conflict }), true); return; }
  updateSong({ duration: seconds }, 'song:duration');
  const from = transport.videoOffset;
  status(statusWord('editor.status.video.durationSet', { duration: formatClock(seconds), start: formatTime(from), end: formatTime(from + seconds) }), true, { brief: true });
}

const VIDEO_FAILURES = {
  embedDisabled: 'editor.video.failure.embedDisabled',
  gone: 'editor.video.failure.gone',
  switched: 'editor.niconico.switched',
};

function renderVideo() {
  const video = state.video;
  // The home page's cover keeps the video area open until the player takes over (/editor/cover.js).
  const covered = cover.track(video);
  $('video-panel').hidden = !video && !covered;
  renderFileVideoRow();
  renderVideoChoices();
  root.dataset.video = covered || (video && ['youtube', 'bilibili', 'niconico'].includes(video.mode)) ? 'frame' : 'none';
  if (!video) { $('timing-toggle').hidden = true; requestAnimationFrame(sizeVideo); return; }
  // `youtube`: the video is the time (YouTube, or Bilibili followed through the visitor's script).
  const youtube = follows(video), failed = video.mode === 'failed', hand = manual();
  $('video-panel').dataset.platform = video.mode;
  // Why the last load failed ('timeout', 'failed', 'gone', …), for whoever looks into it; nothing shows it.
  if (failed) $('video-panel').dataset.failure = String(video.failure || ''); else delete $('video-panel').dataset.failure;
  $('video-panel').dataset.sync = video.mode === 'bilibili' && video.synced ? 'on' : 'off';
  $('video-mark').hidden = !youtube;
  $('video-mark-more').hidden = !youtube;
  $('video-manual').hidden = !hand;
  $('video-manual-note').hidden = !(hand && video.mode === 'bilibili');
  $('video-restart').hidden = !(hand && video.mode === 'bilibili');
  $('video-unsync').hidden = !(youtube && video.mode === 'bilibili');
  $('bili-egg').hidden = video.mode !== 'bilibili';
  $('video-failed-open').hidden = !failed;
  if (failed) $('video-failed-open').href = VD.videoWatchURL(video.link);
  $('video-open').hidden = !video.link;
  if (video.link) $('video-open').href = VD.videoWatchURL(video.link);
  for (const id of ['video-change', 'video-retry', 'video-to-external']) $(id).hidden = !failed;
  $('video-close').textContent = t(video.mode === 'external' ? 'editor.timing.endManual'
    : 'editor.video.close');
  $('video-status').textContent = failed ? t(VIDEO_FAILURES[video.failure] || 'editor.video.failure.connection', { platform: platformName(video.link) })
    : video.loading ? (video.mode === 'niconico' ? t('editor.niconico.connecting') : t('editor.video.connectingYoutube'))
      : youtube ? t('editor.video.following', { platform: platformName(video.link) })
        : hand.phase === 'standby' ? t(video.mode === 'bilibili'
          ? (video.ended ? 'editor.timing.manual.replayBilibili' : 'editor.timing.manual.standbyBilibili')
          : (video.ended ? 'editor.timing.manual.replayExternal' : 'editor.timing.manual.standbyExternal'))
          : t(transport.paused ? 'editor.timing.paused' : 'editor.timing.running');
  // Only what asks for a step (connecting, a failure, "点开始") stays on screen; the rest is still
  // read out (the element keeps aria-live) but no longer sits beside the player.
  $('video-status').classList.toggle('visually-hidden', youtube || (!!hand && hand.phase !== 'standby'));
  if (youtube) {
    // The start and its nudges are there as soon as the video is: no marking first.
    const offset = transport.videoOffset, actions = startActions(offset, fileStartFor(video));
    $('video-mark-at').textContent = formatSignedStart(offset);
    $('video-mark-at').title = t('editor.timing.changeStart', { start: describeStart(offset) });
    $('video-zero').disabled = !actions.zero;
    $('video-file-start').hidden = !actions.fileStart;
    // With synced lyrics the first sung line is the anchor; without, the song's start, and a way to load lyrics.
    const line = firstLine();
    $('video-align').hidden = !line;
    $('video-first-line').hidden = !line;
    $('video-mark-start').hidden = !!line;
    $('video-mark-here').hidden = !line;
    $('video-no-anchor').hidden = !!line;
    if (line) {
      $('video-first-line').textContent = t('editor.timing.firstLine', { line: line.text });
      $('video-first-line').title = line.text;
      $('video-align').title = t('editor.timing.alignTitle');
    }
  }
  if (hand) {
    const running = hand.phase === 'running';
    for (const id of ['manual-earlier', 'manual-later', 'manual-reset']) $(id).disabled = !running;
    $('manual-first-line').hidden = running || !firstLine();
    $('manual-nudge').textContent = hand.nudge > 0.049 ? t('editor.timing.manual.advanced', { count: hand.nudge.toFixed(1) })
      : hand.nudge < -0.049 ? t('editor.timing.manual.delayed', { count: (-hand.nudge).toFixed(1) }) : '';
    // The page cannot slow a video it does not control, so the clock keeps to 1×.
    if ($('rate').value !== '1') { showRate('1'); transport.setRate(1); }
  }
  // niconico's player has one speed (site/editor/niconico.js): the clock keeps to 1× with it too.
  const oneSpeed = video.mode === 'niconico' && !failed;
  if (oneSpeed && $('rate').value !== '1') { showRate('1'); transport.setRate(1); }
  $('rate').disabled = !!hand || oneSpeed;
  syncLineButtons();
  syncTiming();
  syncPlayLabel();
  requestAnimationFrame(sizeVideo);
}

/** Whether the loaded video is written into the cheer file, and the buttons to write or remove it. */
function renderFileVideoRow() {
  const video = state.video, start = songStartOf(video);
  const show = start !== null && !!video.link;
  $('video-file-row').hidden = !show;
  const hint = $('video-local-hint'), prompt = $('share-video-prompt');
  if (!show) {
    hint.hidden = true;
    prompt.hidden = true;
    return;
  }
  const files = fileVideos();
  const written = VD.matchesFile(video.link, start, files);
  const present = files.some(entry => VD.sameVideo(entry, video.link));
  const writable = !!VD.fileEntry(video.link, start);
  const full = !present && (chart().videos || []).length >= VD.MAX_FILE_VIDEOS;
  const attach = $('video-write');
  attach.hidden = written;
  attach.disabled = !writable || full;
  attach.textContent = t(present ? 'editor.video.attachment.update' : 'editor.video.attachment.attach');
  $('video-unwrite').hidden = !present;
  hint.hidden = written;
  if (written) prompt.hidden = true;
  else {
    const limit = t('editor.video.attachment.limit', { count: VD.MAX_FILE_VIDEOS });
    const unavailable = t(video.link.aid ? 'editor.video.attachment.needBv' : 'editor.video.attachment.invalidStart');
    const blocked = !writable ? unavailable : full ? limit : '';
    hint.textContent = blocked || t(present ? 'editor.video.attachment.localStartHint' : 'editor.video.attachment.localLinkHint');
    prompt.dataset.key = JSON.stringify([VD.videoWatchURL({ ...video.link, start: null }), Math.round(start * 1000)]);
    prompt.hidden = state.skippedShareVideos.has(prompt.dataset.key);
    $('share-video-question').textContent = blocked || t(present ? 'editor.video.attachment.askUpdate' : 'editor.video.attachment.askShare');
    const platform = platformName(video.link);
    const site = video.link.page > 1 ? t('editor.video.platformPage', { platform, page: video.link.page }) : platform;
    $('share-video-detail').textContent = t('editor.video.description', { site, start: describeStart(start) });
    $('share-video-attach').textContent = attach.textContent;
    $('share-video-attach').hidden = attach.disabled;
    $('share-video-skip').textContent = t(present ? 'editor.video.attachment.skipUpdate' : 'editor.video.attachment.skipAttach');
  }
  const manualBilibili = writable && video.mode === 'bilibili' && !video.synced;
  const fileState = $('video-file-state');
  if (written) {
    fileState.textContent = t(manualBilibili ? 'editor.video.attachment.writtenBilibili' : 'editor.video.attachment.written', { start: describeStart(start) });
  } else if (!writable || full) {
    fileState.textContent = manualBilibili ? t('editor.video.attachment.limitBilibili', { count: VD.MAX_FILE_VIDEOS }) : hint.textContent;
  } else if (present) {
    fileState.textContent = t(manualBilibili ? 'editor.video.attachment.localStartBilibili' : 'editor.video.attachment.localStart', { start: describeStart(start) });
  } else {
    fileState.textContent = t(manualBilibili ? 'editor.video.attachment.localLinkBilibili' : 'editor.video.attachment.localLink');
  }
}

/** "附带到这份应援": the loaded video and its start go into the file, as one step that can be undone. */
function writeVideo() {
  const video = state.video, start = songStartOf(video);
  const entry = start === null ? null : VD.fileEntry(video.link, start);
  if (!entry) return;
  const next = VD.withFileVideo(chart().videos, entry);
  if (!next) { status(statusWord('editor.status.video.attachmentLimit', { count: VD.MAX_FILE_VIDEOS }), true); return; }
  state.ed.edit(draft => { draft.videos = next.videos; });
  changed();
  rememberVideo();
  renderFileVideoRow();
  const message = t(next.replaced ? 'editor.video.attachment.updated' : 'editor.video.attachment.attached');
  if ($('share-dialog').open) $('share-video-result').textContent = message;
  status(message, true, { brief: true });
}

/** Removes the file's entry for a video (the loaded one, or one listed when sharing); one step that can be undone. */
function removeFileVideos(matches) {
  const list = (chart().videos || []).filter((entry, index) => !matches(entry, index));
  if (list.length === (chart().videos || []).length) return;
  state.ed.edit(draft => { if (list.length) draft.videos = list; else delete draft.videos; });
  changed();
  if (state.video && state.video.link) rememberVideo();
  renderFileVideoRow();
  if ($('share-dialog').open) $('share-video-result').textContent = t('editor.video.attachment.removed');
  status(statusWord('editor.status.video.attachmentRemoved'), true, { brief: true });
}

// Compare the raw fields: even an entry the player cannot open must be removable.
function sameShareVideo(a, b) {
  return a === b || (!!a && !!b && a.platform === b.platform && a.id === b.id &&
    a.page === b.page && (a.start ?? 0) === (b.start ?? 0));
}

function shareVideoRow(entry, index) {
  const identity = [entry?.platform, entry?.id].filter(value => typeof value === 'string').join(' ');
  const name = { n: index + 1, video: identity };
  const current = () => {
    const files = chart().videos;
    if (Array.isArray(files) && index < files.length && sameShareVideo(entry, files[index])) return true;
    renderShare();
    return false;
  };
  const label = h('span');
  const remove = h('button', { type: 'button', 'aria-label': t('editor.video.attachment.removeNamed', name),
    onclick: () => { if (current()) removeFileVideos((_, at) => at === index); },
  }, t('editor.video.attachment.remove'));
  const playable = VD.linkFromFile(entry);
  const kind = playable ? h('select', { class: 'field', 'aria-label': t('editor.video.kind.labelNamed', name) },
    h('option', { value: '' }, t('editor.video.kind.unspecified')),
    ...Object.entries(videoKinds()).map(([value, title]) => h('option', { value }, title))) : null;
  // After a language switch the same controls are named again; the chosen type and the focus stay.
  function relabel() {
    remove.textContent = t('editor.video.attachment.remove');
    remove.setAttribute('aria-label', t('editor.video.attachment.removeNamed', name));
    if (!kind) return;
    kind.setAttribute('aria-label', t('editor.video.kind.labelNamed', name));
    const titles = { '': t('editor.video.kind.unspecified'), ...videoKinds() };
    for (const option of kind.options) option.textContent = titles[option.value];
  }
  kind?.addEventListener('change', () => {
    if (!current()) return;
    state.ed.edit(draft => {
      const target = draft.videos?.[index];
      if (!target) return;
      if (kind.value) target.kind = kind.value; else delete target.kind;
    });
    changed();
  });
  function update(video, problem) {
    const description = playable ? describeFileVideo(video) : identity;
    const text = [description, problem && issueText(problem)].filter(Boolean).join(' · ');
    if (text !== label.textContent) label.textContent = text;
    if (kind && kind.value !== (video.kind || '')) kind.value = video.kind || '';
  }
  return { entry, element: h('li', {}, label, kind, remove), kind, update, relabel };
}

let shareVideoRows = [];
/** The list keeps the draft's indices and keeps its controls while only their values change. */
function renderShareVideos(issues) {
  const files = Array.isArray(chart().videos) ? chart().videos : [];
  renderFileVideoRow();
  $('share-videos').hidden = !files.length;
  let restoreFocus;
  if (files.length !== shareVideoRows.length || files.some((entry, i) => !sameShareVideo(entry, shareVideoRows[i].entry))) {
    const focused = shareVideoRows.findIndex(row => row.kind && row.kind === document.activeElement);
    shareVideoRows = files.map(shareVideoRow);
    clear($('share-videos-list')).append(...shareVideoRows.map(row => row.element));
    restoreFocus = shareVideoRows[focused]?.kind;
  }
  files.forEach((entry, index) => {
    const path = `videos[${index}]`;
    shareVideoRows[index].update(entry, issues.find(issue => issue.path === path || issue.path?.startsWith(path + '.')));
  });
  restoreFocus?.focus();
}

/** Leaves the audio file for the silent clock ("切回无声"), or clears a file that would not load. */
function dropAudio({ quiet = false } = {}) {
  cancelWordTap(null);
  if (state.worker) { state.worker.terminate(); state.worker = null; }
  state.analysisRun++;
  // The clock takes over from where the audio was, so it is asked before the file is let go.
  transport.useSilent(chart().song.duration || 0);
  if (state.audioURL) URL.revokeObjectURL(state.audioURL);
  state.audioURL = null;
  if (state.notice === 'audioChoice') state.notice = null;
  state.audioName = '';
  state.autoGrid = null;
  audio.removeAttribute('src');
  audio.load();
  // A beat already found stays (it is this song's); an analysis cut short is no longer "正在分析…".
  const kept = state.grid;
  setGrid(kept, () => !kept ? '' : kept.source === 'beatMap' ? t('editor.beat.automatic', { bpm: Math.round(kept.bpm) }) : handNote(kept));
  state.taps = null;
  syncTapButton();
  syncSource();
  frame(true);
  if (!quiet) status(statusWord('editor.status.audio.silent'), true, { brief: true });
}

// Without an audio file the silent clock plays the song's own length, so a cheer with a length can
// be played at once. The controls follow whichever source is in use.
let sourceKey = '';
function syncSource() {
  if (!state.ed) return;
  if (!hasAudio() && transport.kind !== 'video') {
    const length = chart().song.duration || 0;
    if (transport.kind !== 'silent' || transport.duration() !== length) transport.useSilent(length);
  }
  const ready = transport.ready;
  const video = state.video;
  const key = [transport.kind, ready, duration(), state.notice, !!state.lyrics, video && video.mode, video && video.phase, video && video.synced].join(':');
  if (key === sourceKey) return;
  sourceKey = key;
  for (const id of ['play', 'seek']) $(id).disabled = !ready;
  syncLineButtons();
  $('seek').max = String(duration());
  $('total-time').textContent = formatClock(duration());
  $('grid-set').hidden = !ready;
  $('source').hidden = !ready;
  $('source').textContent = hasAudio() ? t('editor.transport.sourceAudio') : transport.kind === 'video' ? platformName(video.link)
    : video && video.mode === 'bilibili' ? t('editor.transport.sourceBilibili') : video && video.mode === 'external' ? t('editor.transport.sourceExternal') : t('editor.transport.sourceSilent');
  $('source-silent').hidden = !hasAudio();
  $('song-duration').readOnly = hasAudio();
  const audioChoice = state.notice === 'audioChoice' && hasAudio();
  const notice = $('notice');
  notice.hidden = !audioChoice && !(state.notice === 'community' && !hasAudio() && !video && ready);
  notice.toggleAttribute('data-audio-choice', audioChoice);
  notice.setAttribute('aria-label', t(audioChoice ? 'editor.menu.sources' : 'editor.video.notice.label'));
  for (const id of ['notice-silent', 'notice-audio', 'notice-video', 'notice-external']) $(id).hidden = audioChoice;
  for (const id of ['notice-audio-choice', 'notice-use-video', 'notice-keep-audio']) $(id).hidden = !audioChoice;
  syncPlayLabel();
  root.dataset.ready = String(ready || !!state.lyrics);
  // A tempo typed or tapped for the silent clock comes back with the draft, as one for a file does.
  if (!hasAudio() && ready && !state.grid && typedForThisAudio()) {
    const typed = S.gridFromBPM(state.manualGrid.bpm, state.manualGrid.anchor, duration());
    if (typed) setGrid(typed, () => handNote(typed));
  }
}

function setMode(watching) {
  dropHeld(t('editor.status.recording.cancelled'), 'done');
  if (watching) cancelWordTap(null);
  root.dataset.mode = watching ? 'watch' : 'edit';
  if (!watching) setLoop(null);
  if (root.dataset.phone) syncPhoneMaking();
  // Only with a player does the bar fold; without one (manual timing, a failure) it is all there is.
  syncTiming();
  for (const mode of ['edit', 'watch']) {
    const selected = mode === root.dataset.mode;
    const button = $('mode-' + mode);
    button.setAttribute('aria-checked', String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
  state.adding = null;
  if (watching && state.selected !== null) { state.selected = null; renderSelected(); }
  // Its switch is not shown while watching, so it does not keep ticking there.
  if (watching && click.on) { click.enable(false); $('metronome').checked = false; }
  renderTimeline();
  // The lyric list changes size between the modes; the current line goes back to its place.
  requestAnimationFrame(() => { sizeVideo(); frame(true); });
}

// Ratios refer to the space shared by the two panes, excluding the controls between them.
const STICKS_KEY = 'cheerbook.editor.sticks.v1';
const splitPrefs = {
  x: { key: 'cheerbook.editor.column-ratio.v2', initial: 0.46 },
  y: { key: 'cheerbook.editor.video-ratio.v2', initial: null },
};
function loadSplit(axis, space) {
  const pref = splitPrefs[axis];
  if (pref.ratio === undefined) {
    const saved = storage.get(pref.key);
    const old = Number(storage.get(axis === 'x' ? 'cheerbook.editor.split.v1' : 'cheerbook.editor.video-height.v1'));
    const legacy = old / (axis === 'x' ? 100 : space);
    pref.ratio = saved > 0 && saved <= 1 ? saved
      : saved == null && old > 0 ? Math.min(1, legacy) : pref.initial;
    // convert legacy pixels once, while the original usable height is known.
    if (axis === 'y' && saved == null && old > 0 && space > 0) storage.set(pref.key, pref.ratio);
  }
  return pref.ratio;
}
const px = (element, property) => parseFloat(getComputedStyle(element)[property]) || 0;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
function showSplit(axis, space, min, max, autoSize) {
  const pref = splitPrefs[axis];
  const ratio = loadSplit(axis, space);
  const value = clamp(ratio === null ? autoSize : ratio * space, min, max);
  Object.assign(pref, { space, min, max, value });
  const handle = $(axis === 'x' ? 'splitter' : 'vsplitter');
  for (const [name, n] of Object.entries({ min, max, now: value })) handle.setAttribute('aria-value' + name, String(Math.round(n)));
  handle.setAttribute('aria-valuetext', t(axis === 'x' ? 'editor.layout.columnWidth' : 'editor.layout.videoHeight', { px: Math.round(value) }));
  return value;
}

function workRoom() {
  let above = $('workarea').previousElementSibling;
  while (above && !above.getClientRects().length) above = above.previousElementSibling;
  const top = above ? above.getBoundingClientRect().bottom + window.scrollY : root.getBoundingClientRect().top + window.scrollY;
  return window.innerHeight - top - 2 * px(root, 'rowGap') - document.querySelector('.ed-dock').offsetHeight
    - px(document.querySelector('main'), 'paddingBottom');
}
// A page needs an extra 16px before returning to the bench. A bench yields as soon as it stops fitting.
function fitsBench(width, height, requiredWidth, requiredHeight, previous) {
  const margin = previous === 'page' ? 16 : 0;
  return width >= requiredWidth + margin && height >= requiredHeight + margin;
}
// Measure the normal grid before paint, even after a previous resize put the bar on
// the right. Its scroll height includes wrapped timing controls and other grid rows.
function syncPhoneWatchRows(timingBar, player, watchBar) {
  root.removeAttribute('data-ph-bar-right');
  if (root.dataset.phone) root.style.setProperty('--ph-timing-h', timingBar.getBoundingClientRect().height + 'px');
  else root.style.removeProperty('--ph-timing-h');
  if (root.dataset.phone !== 'wide' || root.dataset.mode !== 'watch' || root.dataset.video !== 'frame') return;
  const height = player.getBoundingClientRect().height;
  if (!height) return;
  const available = root.clientHeight - px(root, 'paddingTop');
  const bandRow = 3.5 * px(document.documentElement, 'fontSize');
  if (height + bandRow + watchBar.getBoundingClientRect().height > available || root.scrollHeight > root.clientHeight) {
    root.setAttribute('data-ph-bar-right', '');
  }
}

function sizeVideo() {
  const work = $('workarea'), left = $('left-column'), panel = $('video-panel'), bar = $('timing-bar');
  const hasPlayer = !panel.hidden && root.dataset.video === 'frame';
  const watching = root.dataset.mode === 'watch';
  const width = root.clientWidth;
  const frame = $('video-frame');
  if (state.deferredVideo && videoFits() && !hasAudio() && !state.audioURL) {
    const choice = state.deferredVideo;
    loadVideo(choice.link, choice);
    return;
  }
  // Keep the alignment until the viewport can fit this player again.
  if (hasPlayer && state.video && width > 0 && !videoFits()) {
    const video = state.video;
    state.deferredVideo = currentVideoChoice(video);
    state.notice = 'community';
    const tapping = !!state.wordTap;
    const wasPlaying = !transport.paused;
    if (wasPlaying) transport.pause();
    closeVideo({ quiet: true, keepWordTap: tapping });
    if (tapping && wasPlaying) transport.play().catch(() => status(statusWord('editor.status.video.resumeTapping'), true));
    status(statusWord(tapping ? 'editor.status.video.narrowKeepTaps' : 'editor.status.video.narrowClosed'), true);
    return;
  }
  // Phone layouts size the player in the stylesheet.
  if (root.dataset.phone) {
    root.dataset.layout = 'page';
    bar.style.width = '';
    work.style.removeProperty('--left-w');
    panel.style.removeProperty('--video-w');
    return;
  }
  const previous = root.dataset.layout;
  const rem = px(document.documentElement, 'fontSize');
  const room = workRoom();
  const minHeight = px(frame, 'minHeight'), cap = px(frame, 'maxWidth');
  const minPlayer = Math.ceil(minHeight * 16 / 9);
  const minLeft = Math.max(22 * rem, hasPlayer ? minPlayer : 0), minLyrics = 24 * rem;
  const gutter = watching ? px(work, 'columnGap') : px($('splitter'), 'width');
  const space = width - gutter;
  const wide = fitsBench(width, Infinity, minLeft + minLyrics + gutter, 0, previous);
  const hasPanel = !watching || !panel.hidden;
  let column = width;
  if (wide && hasPanel) {
    column = watching ? Math.min(cap, room * 16 / 9, space - minLyrics) : showSplit('x', space, minLeft, space - minLyrics);
  }

  // Wrap controls before allocating height. In watch mode the controls keep this compact width
  // even as the video grows, so assigning the rest to lyrics cannot wrap the controls again.
  bar.style.width = wide && !panel.hidden ? (watching && hasPlayer ? minLeft : column) + 'px' : '';
  const timing = panel.hidden || bar.hidden ? 0 : bar.offsetHeight + (hasPlayer ? px(panel, 'rowGap') : 0);
  const split = $('vsplitter');
  const splitHeight = px(split, 'height') + px(split, 'marginTop') + px(split, 'marginBottom');
  const between = watching || panel.hidden ? 0 : px(left, 'rowGap') * (hasPlayer ? 2 : 1) + (hasPlayer ? splitHeight : 0);
  const usable = room - timing - between;
  const tabs = $('side-tabs');
  const tabList = document.querySelector('.tab-list');
  const sideRail = getComputedStyle(tabList).flexDirection === 'column';
  tabList.setAttribute('aria-orientation', sideRail ? 'vertical' : 'horizontal');
  const panelBorder = px(tabs, 'borderTopWidth') + px(tabs, 'borderBottomWidth');
  const controls = tabList.offsetHeight + document.querySelector('.issues-bar > summary').offsetHeight + px($('issues-bar'), 'borderTopWidth');
  const pages = document.querySelector('.tab-panels');
  const panelPadding = px(pages, 'paddingTop') + px(pages, 'paddingBottom');
  const panelSpace = content => panelBorder + (sideRail ? Math.max(controls, content) : controls + content);
  const minPanel = watching ? 0 : panelSpace(4 * rem);
  const preferredPanel = panelSpace(panelPadding + 13 * rem);
  const bench = wide && fitsBench(width, room, minLeft + minLyrics + gutter,
    Math.max(8 * rem, timing + between + minPanel + (hasPlayer ? minPlayer * 9 / 16 : 0)), previous);
  root.dataset.layout = bench ? 'bench' : 'page';
  if (bench && hasPanel && !(watching && hasPlayer)) work.style.setProperty('--left-w', column + 'px');
  if (!bench || !watching || !hasPlayer) bar.style.width = '';
  if (!hasPlayer) { panel.style.removeProperty('--video-w'); return; }

  let videoWidth;
  if (bench) {
    const maxHeight = Math.min(column, cap) * 9 / 16;
    const height = watching ? Math.min(maxHeight, usable) : showSplit('y', usable, minPlayer * 9 / 16, Math.min(maxHeight, usable - minPanel), usable - preferredPanel);
    videoWidth = Math.min(column, height * 16 / 9);
    if (watching) work.style.setProperty('--left-w', Math.max(minLeft, videoWidth) + 'px');
  } else {
    const gap = px(root, 'rowGap');
    const minLines = 6 * rem;
    const atPageWidth = (bar.hidden ? 0 : bar.offsetHeight + px(panel, 'rowGap')) + px(panel, 'paddingBottom');
    const available = room - atPageWidth - (watching ? minLines + gap : 0);
    const height = watching ? available : Math.min(window.innerHeight * 0.35, available);
    videoWidth = Math.min(width, cap, Math.max(minPlayer, height * 16 / 9));
    // A short viewport must be able to scroll the entire player away to reach the controls.
    root.dataset.pinVideo = String(room >= atPageWidth + Math.max(minHeight, videoWidth * 9 / 16) + minLines + gap);
    if (watching) root.style.setProperty('--watch-lyrics-h', Math.max(minLines,
      room - atPageWidth - Math.max(minHeight, videoWidth * 9 / 16) - gap) + 'px');
  }
  panel.style.setProperty('--video-w', videoWidth + 'px');
}

// 节拍提示音: a tick on each beat of the grid while the clock runs, so a tempo typed or tapped
// without audio can be checked by ear. It is synthesised here; nothing is loaded.
const click = {
  on: false, context: null, next: null, pending: [],
  /** Forgets where it was and silences the ticks already handed over (a seek, a pause, a new rate or grid). */
  reset() {
    this.next = null;
    const now = this.context ? this.context.currentTime : 0;
    for (const { osc, when } of this.pending) if (when > now) { try { osc.stop(); } catch { /* already stopped */ } }
    this.pending = [];
  },
  enable(on) {
    this.on = on;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (on && !this.context && Context) this.context = new Context();
    if (on && this.context && this.context.state === 'suspended') this.context.resume();
    this.reset();
  },
  tick(pos) {
    const grid = state.grid, context = this.context;
    if (!this.on || !context || !grid || transport.paused) return;
    const rate = transport.kind === 'video' && state.video && state.video.player ? state.video.player.rate : Number($('rate').value) || 1;
    // Beats in the next 0.15 s of real time are handed to the audio clock, which keeps them even.
    const horizon = pos + 0.15 * rate;
    let index = this.next ?? Math.ceil((pos - grid.anchor) / grid.beat - 1e-6);
    for (; grid.anchor + index * grid.beat <= horizon; index++) {
      const at = grid.anchor + index * grid.beat;
      if (at < pos - 0.02) continue;
      const when = context.currentTime + Math.max(0, (at - pos) / rate);
      const osc = context.createOscillator();
      const gain = context.createGain();
      osc.frequency.value = ((index % 4) + 4) % 4 === 0 ? 1320 : 880;
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(0.25, when + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
      osc.connect(gain).connect(context.destination);
      osc.start(when);
      osc.stop(when + 0.08);
      this.pending.push({ osc, when });
    }
    if (this.pending.length > 16) this.pending = this.pending.filter(tick => tick.when > context.currentTime - 0.1);
    this.next = index;
  },
};

async function analyseBeat(file) {
  const run = ++state.analysisRun;
  state.autoGrid = null;
  // Called once the metadata is in, so the length is known.
  const typed = typedForThisAudio() ? S.gridFromBPM(state.manualGrid.bpm, state.manualGrid.anchor, duration()) : null;
  const kept = typed || (state.grid && (state.grid.source === 'taps' || state.grid.source === 'words') ? state.grid : null);
  setGrid(kept, () => kept ? handNote(kept, 'analysing') : t('editor.beat.analysing'));
  if (state.worker) { state.worker.terminate(); state.worker = null; }
  try {
    const bytes = await file.arrayBuffer();
    const buffer = await decodeForAnalysis(bytes);
    if (run !== state.analysisRun) return;
    const channels = [];
    for (let i = 0; i < Math.min(2, buffer.numberOfChannels); i++) channels.push(new Float32Array(buffer.getChannelData(i)));
    const worker = new Worker('/editor/analysis-worker.js', { type: 'module' });
    state.worker = worker;
    let reply;
    try {
      reply = await new Promise((resolve, reject) => {
        worker.onmessage = event => resolve(event.data);
        worker.onerror = event => reject(new Error(event.message || t('editor.beat.workerError')));
        worker.postMessage({ channels, sampleRate: buffer.sampleRate }, channels.map(channel => channel.buffer));
      });
    } finally {
      worker.terminate();
      if (state.worker === worker) state.worker = null;
    }
    if (run !== state.analysisRun) return;
    if (!reply.ok) throw new Error(reply.message);
    const found = reply.result;
    if (found) {
      const note = found.confidence >= 0.66 ? 'editor.beat.autoHigh' : found.confidence >= 0.4 ? 'editor.beat.autoMedium' : 'editor.beat.autoLow';
      state.autoGrid = S.makeGrid(found.beat, found.anchor, 'beatMap');
      state.autoNote = () => t(note, { bpm: Math.round(found.bpm) });
    }
    // A grid tapped or typed in by hand stays over the analysis.
    const hand = handMade(state.grid);
    if (hand) {
      setGrid(hand, () => found ? handNote(hand, 'found', { detected: Math.round(found.bpm) }) : handNote(hand));
      status(statusWord(hand.source === 'manual' ? 'editor.status.audio.manualTempo' : 'editor.status.audio.tappedTempo', { bpm: bpmText(hand) }), false, { brief: true });
      return;
    }
    // A grid guessed from word taps stays when the analysis finds none.
    const guessed = state.grid && state.grid.source === 'words' ? state.grid : null;
    if (!found && guessed) { setGrid(guessed, () => t('editor.beat.wordsNoTempo', { bpm: bpmText(guessed) })); status(statusWord('editor.status.beat.useWordTempo'), true, { kind: 'done' }); return; }
    if (!found) { setGrid(null, () => t('editor.beat.noTempo')); status(statusWord('editor.status.beat.noTempo'), true, { kind: 'done' }); return; }
    const doubtful = found.confidence < 0.4 || (found.downbeatConfidence ?? 1) < 0.5;
    setGrid(state.autoGrid, state.autoNote);
    status(statusWord(lyricLines().length ? 'editor.status.audio.beatReady' : 'editor.status.audio.beatReadyNoLyrics', { bpm: Math.round(found.bpm) }), false, { brief: true });
    if (doubtful) status(statusWord('editor.status.beat.uncertain'), true);
  } catch (error) {
    if (run !== state.analysisRun) return;
    const hand = handMade(state.grid) || (state.grid && state.grid.source === 'words' ? state.grid : null);
    setGrid(hand, () => hand ? handNote(hand, 'failed', { reason: error.message }) : t('editor.beat.analysisFailed', { reason: error.message }));
  }
}

/**
 * Decodes the file at the analysis rate (11025 Hz) where the browser allows it, which needs a
 * fraction of the memory of full-rate audio; otherwise at the browser's own rate. Any context
 * opened is closed again, whatever happens.
 */
async function decodeForAnalysis(bytes) {
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  for (const rate of [11025, 22050]) {
    try { return await new Offline(1, 1, rate).decodeAudioData(bytes.slice(0)); } catch { /* try the next rate */ }
  }
  const Context = window.AudioContext || window.webkitAudioContext;
  const context = new Context();
  try { return await context.decodeAudioData(bytes.slice(0)); } finally { context.close(); }
}

/** A grid's tempo as shown: whole BPM, or up to two decimals for one typed in by hand. */
const bpmText = grid => String(grid.source === 'manual' ? Math.round(grid.bpm * 100) / 100 : Math.round(grid.bpm));
/**
 * The grid when it was tapped or typed in rather than analysed, else null. A grid guessed from
 * word-by-word tapping ('words') is only a stand-in until the audio is analysed, as in Liveglow,
 * where the song's beat map comes before it.
 */
const handMade = grid => (grid && grid.source !== 'beatMap' && grid.source !== 'words' ? grid : null);
/** The grid status for a tapped or typed-in grid, with an optional note on the analysis. */
const handNotes = {
  ready: {
    manual: 'editor.beat.manual',
    words: 'editor.beat.words',
    tapped: 'editor.beat.tapped',
  },
  analysing: {
    manual: 'editor.beat.manualAnalysing',
    words: 'editor.beat.wordsAnalysing',
    tapped: 'editor.beat.tappedAnalysing',
  },
  found: {
    manual: 'editor.beat.manualFound',
    tapped: 'editor.beat.tappedFound',
  },
  failed: {
    manual: 'editor.beat.manualFailed',
    words: 'editor.beat.wordsFailed',
    tapped: 'editor.beat.tappedFailed',
  },
};
function handNote(grid, analysis = 'ready', params = {}) {
  const method = grid.source === 'manual' ? 'manual' : grid.source === 'words' ? 'words' : 'tapped';
  return t(handNotes[analysis][method], { bpm: bpmText(grid), ...params });
}

function syncMetronomeTitle() {
  $('metronome-row').title = t(state.grid ? 'editor.beat.metronomeReady' : 'editor.beat.metronomeUnavailable');
}

function setGrid(grid, note) {
  state.grid = grid;
  // Kept as a function so a language switch can say the same thing again.
  state.gridNote = typeof note === 'function' ? note : () => note;
  $('grid-status').textContent = state.gridNote();
  for (const id of ['grid-double', 'grid-half', 'grid-shift']) $(id).hidden = !grid;
  desktopMixHint = grid ? 'editor.mix.insertOnBeat' : 'editor.mix.insertHere';
  syncMixHint();
  $('metronome').disabled = !grid;
  syncMetronomeTitle();
  if (!grid && click.on) { click.enable(false); $('metronome').checked = false; }
  click.reset();
  state.suggestions = null;
  syncSuggestLabel();
  // The analysis can finish while the beat dialog is open.
  if ($('grid-dialog').open) syncGridRestore();
  renderTimeline();
}

// ---------------------------------------------------------------------------------------------
// Playback controls and the frame loop.

/** Manual corrections for the usual estimator slips: double / half tempo, bar line a beat off. */
function adjustGrid(kind) {
  const grid = state.grid;
  if (!grid) return;
  const beat = kind === 'double' ? grid.beat / 2 : kind === 'half' ? grid.beat * 2 : grid.beat;
  if (60 / beat < S.GRID_BPM.min || 60 / beat > S.GRID_BPM.max) return;
  const anchor = kind === 'shift' ? grid.anchor + grid.beat : grid.anchor;
  const next = S.makeGrid(beat, anchor, grid.source);
  if (next.source === 'manual') rememberManualGrid(next);
  setGrid(next, () => t('editor.beat.adjusted', { bpm: bpmText(next) }));
  status(statusWord(kind === 'shift' ? 'editor.status.beat.barShifted' : 'editor.status.beat.tempoChanged', { bpm: bpmText(next) }), true, { brief: true });
}

// Tempo and first bar line typed in by hand, for when the analysis and the taps both miss: a
// recording whose first beat is not at 0:00, or a tempo the estimator halves or doubles.

/** Whether the remembered typed grid is for the loaded audio: same file name and length. */
const typedForThisAudio = () => !!state.manualGrid && state.manualGrid.audioName === state.audioName && Math.abs(state.manualGrid.duration - duration()) <= 0.5;
const audioKnown = () => duration() > 0;
/** One of the grid's bar lines inside the recording: its own, or else the first after 0:00 (after many "移一拍"). */
const barLineInside = grid => (grid.anchor >= 0 && grid.anchor <= duration() ? grid.anchor : Math.max(0, S.barLine(grid, 0)));

/** Remembers (or with null forgets) the typed grid for the loaded audio, with the draft. */
function rememberManualGrid(grid) {
  state.manualGrid = grid ? { bpm: grid.bpm, anchor: barLineInside(grid), audioName: state.audioName, duration: duration() } : null;
  saveDraft();
}

function syncGridRestore() {
  $('grid-auto').hidden = !state.autoGrid || state.grid === state.autoGrid;
}

function openGridDialog() {
  if (!audioKnown()) { status(statusWord('editor.status.beat.needDuration'), true); return; }
  const grid = state.grid;
  $('grid-bpm').value = grid ? String(Math.round(grid.bpm * 100) / 100) : '';
  $('grid-anchor').value = String(Math.round((grid ? barLineInside(grid) : 0) * 1000) / 1000);
  $('grid-anchor').max = String(Math.floor(duration() * 1000) / 1000);
  // What the fields opened with: applying them unchanged leaves the grid (and its source) alone.
  state.gridDialogShown = { grid, bpm: $('grid-bpm').value, anchor: $('grid-anchor').value };
  syncGridRestore();
  $('grid-dialog').returnValue = '';
  $('grid-dialog').showModal();
}

/** The current position for the first bar line; a click while playing lands late, as taps do. */
function gridAnchorHere() {
  const at = position() - (transport.paused ? 0 : state.ed.compensation);
  $('grid-anchor').value = String(Math.round(Math.max(0, at) * 1000) / 1000);
}

function applyGridDialog() {
  const shown = state.gridDialogShown;
  if (shown && shown.grid && shown.grid === state.grid && $('grid-bpm').value === shown.bpm && $('grid-anchor').value === shown.anchor) return;
  if (!audioKnown()) return;
  const grid = S.gridFromBPM(Number($('grid-bpm').value), Number($('grid-anchor').value), duration());
  if (!grid) { status(statusWord('editor.status.beat.invalid', { min: S.GRID_BPM.min, max: S.GRID_BPM.max }), true); return; }
  rememberManualGrid(grid);
  setGrid(grid, () => handNote(grid));
  status(statusWord('editor.status.beat.set', { bpm: bpmText(grid), anchor: grid.anchor.toFixed(3) }), true);
}

function restoreAutoGrid() {
  if (!state.autoGrid) return;
  if (typedForThisAudio()) rememberManualGrid(null);
  setGrid(state.autoGrid, state.autoNote);
  $('grid-dialog').close('cancel');
  status(statusWord('editor.status.beat.restored'), true, { brief: true });
}

/** The source has its own label. Keep the manual clock's start/resume distinction. */
// 上一句 / 下一句 / 重复这一段 (a phone watching): along the rows the list shows, a little early
// (lib/lyricsview.js). Repeating needs a player the page moves: not with manual timing.
function stepLine(direction) {
  if (!transport.ready) return;
  // Repeating, steps count from the row repeated, not from how far into it (or the next one's lead-in) it is.
  const target = V.stepTarget(V.stepRows(rows).map(row => row.start), state.loop ? state.loop.start : position(), direction);
  if (target === null) { const text = t('editor.status.lyrics.lastLine'); status(text, false, { brief: true }); if (root.dataset.phone) phoneToast(text); return; }
  // Repeating, the repeat moves with the step to the row stepped to.
  const repeating = !!state.loop;
  setLoop(null);
  seek(target);
  if (repeating) toggleLoop();
}
function rowEnd(row) {
  if (row.kind === 'event') { const event = row.events[0] && row.events[0].event; return event ? playbackTime(event.end) : NaN; }
  return row.end;
}
/** What is playing, so a loop ends when the video or audio is replaced. */
const loopSource = () => [transport.kind, state.video && state.video.link ? VD.videoWatchURL(state.video.link) : '', state.audioURL || ''].join('|');
function setLoop(span) {
  state.loop = span || null;
  const button = $('line-loop');
  if (button) button.setAttribute('aria-pressed', String(!!state.loop));
}
function toggleLoop() {
  if (state.loop) { setLoop(null); return; }
  if (!transport.ready || manual()) return;
  const list = V.stepRows(rows).map(row => ({ start: row.start, end: rowEnd(row) }));
  const at = Math.max(0, V.stepIndex(list.map(row => row.start), position()));
  const span = V.loopSpan(list, at, duration());
  if (!span) return;
  // A video that starts after the song does cannot go back before its own first frame.
  const earliest = transport.kind === 'video' ? Math.max(0, -transport.videoOffset) : 0;
  span.start = Math.max(span.start, earliest);
  if (duration() > 0) span.end = Math.min(span.end, duration());
  if (span.end - span.start < 0.5) { status(statusWord('editor.status.video.noSegment'), true); return; }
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
  const node = $('seek');
  const max = Number(node.max);
  const fill = max > 0 ? Math.min(100, Math.max(0, Number(node.value) / max * 100)).toFixed(1) + '%' : '0%';
  if (fill === seekFilled) return;
  seekFilled = fill;
  node.style.setProperty('--seek-fill', fill);
}

function syncPlayLabel() {
  const hand = manual();
  const label = t(!transport.paused ? 'editor.transport.pause' : hand ? (hand.phase === 'standby' ? 'editor.transport.start' : 'editor.transport.resume') : 'editor.transport.play');
  $('play').setAttribute('aria-label', label);
  $('play').title = label;
  // The phone's icon follows this, not the label's words (editor.css).
  $('play').dataset.playing = String(!transport.paused);
  $('play-icon').textContent = transport.paused ? '▶' : 'Ⅱ';
}

function togglePlay() {
  const hand = manual();
  if (hand && hand.phase === 'standby') { manualStart(); return; }
  if (!transport.ready) { status(statusWord('editor.status.playback.needDuration'), true); return; }
  if (transport.paused) transport.play().catch(() => status(statusWord('editor.status.playback.blocked'), true));
  else transport.pause();
}

let pageSeek = { at: -Infinity, to: 0, from: 0 };
function seek(to) {
  if (!transport.ready) return;
  if (state.loop && (to < state.loop.start - 0.05 || to > state.loop.end)) setLoop(null);
  pageSeek = { at: performance.now(), to, from: position() };
  follow.manualAt = -Infinity;
  transport.seek(Math.min(Math.max(0, to), duration()));
  frame(true);
}

// One animation loop at most, running only while the audio plays; everything else draws a single
// frame with `frame()`.
let rafId = 0;
function loop() {
  rafId = 0;
  frame();
  if (!transport.paused) rafId = requestAnimationFrame(loop);
}
function startLoop() { if (!rafId && !transport.paused) rafId = requestAnimationFrame(loop); }

// A video lands a seek a moment later: one turn back per half second, never from inside the seek's own frame.
let loopTurnedAt = -Infinity;
function frame(force = false, { reposition = true } = {}) {
  if (state.loop && (manual() || (root.dataset.mode !== 'watch' && !root.dataset.phSeg) || state.loop.source !== loopSource())) setLoop(null);
  if (state.loop && !transport.paused && position() >= state.loop.end && performance.now() - loopTurnedAt > 500) {
    loopTurnedAt = performance.now();
    seek(state.loop.start);
    return;
  }
  // What is drawn never steps back a little while a video plays (timesource.js); what is recorded reads position().
  const pos = transport.shownPosition();
  $('clock').textContent = formatTime(V.clockTime(pos, duration()));
  if (!$('seek').matches(':active')) $('seek').value = String(pos);
  seekFill();
  // Before the song starts in a video its time is negative: cheers at 0 s wait, the countdown runs.
  renderBand(transport.kind === 'video' ? transport.shownSongTime() : pos);
  renderBeatDot(pos);
  click.tick(pos);
  syncFocus(pos, { force, reposition });
  updateFill(pos);
  if (state.held.size) renderHeldTags(pos);
  if (state.wordTap) renderWordTap();
}

transport.on('play', () => {
  // It was still buffering when a dialog opened, and starts only now: nothing plays under a dialog.
  if (transport.kind === 'video' && root.dataset.modal === 'open') { transport.pause(); return; }
  if (state.video) state.video.ended = false;
  syncPlayLabel();
  renderVideo();
  click.reset();
  frame(true);
  startLoop();
});
transport.on('pause', () => { syncPlayLabel(); renderVideo(); click.reset(); frame(true); });
transport.on('ended', () => {
  // The last row repeated to the song's end: back to its start.
  if (state.loop && !manual()) { seek(state.loop.start); transport.play().catch(() => setLoop(null)); return; }
  // Hand sync that has run out waits for "开始" again, with nothing carried over.
  const hand = manual();
  if (hand) { hand.phase = 'standby'; hand.nudge = 0; }
  if (state.video) state.video.ended = true;
  syncSource();
  syncPlayLabel();
  renderVideo();
});
// A video's length can arrive after it is ready, and its rate can be changed in the player's own menu.
transport.on('durationchange', () => {
  if (transport.kind !== 'video') return;
  const video = state.video;
  // The length arrived late and the remembered start lies beyond it: begin at the top.
  if (video && video.player && video.player.duration() > 0 && transport.videoOffset >= video.player.duration()) {
    setStart(0);
    status(statusWord('editor.status.video.staleStart', { mark: markName() }), true);
  }
  fillLengthFromVideo(transport.duration());
  syncSource();
  renderVideo();
  frame(true);
});
function showRate(value) {
  const choices = [...$('rate-menu').querySelectorAll('button')];
  if (!choices.some(choice => choice.value === value)) return;
  const button = $('rate');
  button.value = value;
  button.textContent = value + '×';
  button.setAttribute('aria-label', t('editor.transport.rateValue', { rate: button.textContent }));
  for (const choice of choices) choice.setAttribute('aria-checked', String(choice.value === value));
}
transport.on('ratechange', () => {
  if (transport.kind !== 'video') return;
  showRate(String(state.video.player.rate));
  click.reset();
});
transport.on('seeked', () => {
  // Moved outside the stretch being repeated (in the video's own controls, say): the repeat ends. A
  // report of the page's own seek still landing (where it goes, or for a moment where it was) is not that.
  if (state.loop) {
    const at = position();
    const own = performance.now() - pageSeek.at < 1500 && (Math.abs(at - pageSeek.to) < 1 || Math.abs(at - pageSeek.from) < 1);
    if (!own && (at < state.loop.start - 0.5 || at > state.loop.end + 0.5)) setLoop(null);
  }
  click.reset();
  frame(true);
});

/** A dot that lights on each beat (brighter on bar lines), to check the grid by ear and eye. */
function renderBeatDot(pos) {
  const dot = $('beat-dot');
  const grid = state.grid;
  if (!grid || transport.paused) { dot.dataset.on = 'off'; return; }
  const sinceBeat = ((pos - grid.anchor) % grid.beat + grid.beat) % grid.beat;
  const beatIndex = Math.round((pos - grid.anchor - sinceBeat) / grid.beat);
  dot.dataset.on = sinceBeat < 0.12 ? (((beatIndex % 4) + 4) % 4 === 0 ? 'bar' : 'beat') : 'off';
}

// ---------------------------------------------------------------------------------------------
// Recording: sticks and keys. Hold to record a span; a short press takes the default length.

// Keys are matched by physical position (`event.code`), so Shift, the keyboard layout or a
// number pad never leave a hold without its release.
function stickKeys() {
  // Every member has a penlight; the first ten also have a digit (1–9, then 0), the rest record with P once current.
  const keys = chart().members.map((member, i) => {
    const hint = E.memberHint(i);
    return { key: { member: member.id }, codes: hint ? [`Digit${hint}`, `Numpad${hint}`] : [], label: member.name, hint, color: member.color, id: 'member:' + member.id };
  });
  keys.push({ key: 'mix', codes: ['KeyM'], hint: 'M', label: t('editor.kind.mix'), id: 'mix' }, { key: 'call', codes: ['KeyC'], hint: 'C', label: t('editor.kind.call'), id: 'call' }, { key: 'note', codes: ['KeyN'], hint: 'N', label: t('editor.kind.note'), id: 'note' });
  return keys;
}

// Two gestures can select the same member. Only the one that still owns the selection can undo it.
let memberSelectionId = null;
function press(stick, via = {}) {
  if (root.dataset.mode === 'watch' || state.held.has(stick.id)) return;
  if (!transport.ready) { status(statusWord('editor.status.recording.needDuration'), true); return; }
  const pos = via.placementPosition ?? position();
  const held = { stick, start: pos, code: via.code || null, pointerId: via.pointerId };
  const member = stick.key.member;
  if (member) {
    if (via.pointerId !== undefined) {
      held.previousSelection = { member: state.member, currentMember: state.ed.currentMember, id: memberSelectionId };
      held.selectionId = Symbol();
    }
    memberSelectionId = held.selectionId ?? null;
    if (state.member !== member) {
      state.member = member;
      state.ed.selectMember(member);
      saveDraft();
      renderMembers();
    }
  }
  // The clock is not running (no audio, or paused): nothing to hold against, so the cheer goes
  // down at this very position with its default length, and no reaction time is taken off.
  if (transport.paused || via.placementPosition !== undefined) { placeAt(stick.key === 'mix' || stick.key === 'call' || stick.key === 'note' ? stick.key : 'part', pos, NaN, { member: stick.key.member }); return; }
  state.ed.press(stick.key, pos);
  state.held.set(stick.id, held);
  const button = document.querySelector(`[data-stick="${CSS.escape(stick.id)}"]`);
  if (button) button.classList.add('down');
  status(statusWord('editor.status.recording.started', { label: stick.label }), true, { brief: !!root.dataset.phone });
  renderHeldTags(pos);
}

function release(stick) {
  const held = state.held.get(stick.id);
  if (!held) return;
  state.held.delete(stick.id);
  const button = document.querySelector(`[data-stick="${CSS.escape(stick.id)}"]`);
  if (button) button.classList.remove('down');
  const index = state.ed.release(stick.key, position());
  if (index === null || index === undefined) { status(statusWord('editor.status.recording.tooShort'), true); changed({ save: false }); return; }
  state.selected = index;
  state.fresh = index;
  const event = chart().events[index];
  status(statusWord('editor.status.recording.saved', { event: describe(event), start: formatTime(playbackTime(event.start)), end: formatTime(playbackTime(event.end)) }), true, { brief: true });
  changed();
}

/** Puts a cheer down at a position rather than by holding a key: from a lyric row, or with the clock stopped. */
function placeAt(kind, start, end, { member = null, echo = false, focusText = false } = {}) {
  if (kind === 'part') {
    if (!chart().members.length) { status(statusWord('editor.status.member.needSinger'), true); return; }
    member = member || state.member || chart().members[0].id;
  } else if (kind === 'mix') member = state.member;
  else member = null;
  const index = state.ed.place(kind, start, end, { member, echo });
  if (index === null || index === undefined) { status(statusWord('editor.status.event.outsideSong'), true); return; }
  state.selected = index;
  state.fresh = index;
  state.adding = null;
  const event = chart().events[index];
  const key = event.kind === 'part' || event.echo ? 'editor.status.event.added' : 'editor.status.event.addedFillText';
  status(statusWord(key, { event: describe(event), start: formatTime(playbackTime(event.start)) }), true, { kind: 'done' });
  changed();
  if (focusText) {
    $('issues-bar').open = false;
    revealSelectedTab();
    $('selected-editor').querySelector('[data-focus="text"]').focus();
  }
}

/** Notes offered with one click in "这一条": things the audience does without shouting (content, per language). */
const quickNotes = () => t.list('editor.content.quickNotes');
/** What a new note says until the maker writes something: the usual silent move. Never a key in a file. */
const defaultNote = () => fileWord('editor.content.defaultNote') ?? '';

/** The member a name call on this lyric line is for, and whether the line's own singer said so. */
function singerOf(row) {
  const offset = chart().offset || 0;
  const sung = N.singer(chart(), row.start + offset, row.end + offset);
  const current = chart().members.find(person => person.id === state.member);
  return { member: sung ?? current?.id ?? chart().members[0].id, sung: sung !== null };
}

/**
 * A member's name shouted on a lyric line (lib/namecall.js): once after the line, or four times
 * over the stretch that starts with it. The member is the one marked as singing the line, else
 * the current one; the text is written out, so it can be corrected in "这一条" like any call.
 */
function nameCall(pattern, row) {
  if (!chart().members.length) { status(statusWord('editor.status.member.needCallName'), true); return; }
  const { member, sung } = singerOf(row);
  const person = chart().members.find(item => item.id === member);
  const choices = G.callNamesFor(person.name);
  const nickname = choices?.choices.includes(person.name) ? person.name : choices?.choices[0] || person.name;
  const input = $('shout-name');
  input.value = N.remembered(chart(), member, pattern) ?? N.shout(nickname, pattern);
  const preview = () => {
    const value = input.value.trim();
    const text = value ? N.callText(value, pattern) : '';
    $('shout-preview').textContent = text;
    input.setCustomValidity(!value ? t('editor.shout.required') : cheer.length(text) > cheer.TEXT_LIMIT.call ? t('editor.shout.tooLong') : '');
  };
  $('shout-title').textContent = t(pattern === 'four' ? 'editor.shout.fourTitle' : 'editor.shout.onceTitle', { name: person.name });
  input.oninput = preview;
  preview();
  $('shout-form').onsubmit = e => {
    e.preventDefault();
    $('shout-dialog').close();
    insertNameCall(pattern, row, member, sung, input.value.trim());
  };
  $('shout-dialog').showModal();
  focusField(input, { select: true });
}

function insertNameCall(pattern, row, member, sung, shout) {
  // Once: from where the line is sung to, which the lyrics may only estimate; a row runs on to the next line.
  const line = spans().find(span => Math.abs(span.start - row.start) < 1e-3);
  const position = pattern === 'once' ? (line ? line.end : row.end) : row.start;
  // The line's start keeps the call on the line asked for (lib/namecall.js afterLine).
  const result = position < duration() ? N.place(chart(), { member, pattern, position, lineStart: row.start, lineEnd: row.end, grid: state.grid, spans: spans(), shout }) : { index: null, reason: 'room' };
  if (result.index === null) {
    status(statusWord(result.reason === 'long' ? 'editor.status.member.callTooLong'
      : result.reason === 'full' ? 'editor.status.event.limit' : 'editor.status.event.outsideSong'), true);
    return;
  }
  state.ed.apply(result.chart);
  state.selected = result.index;
  state.fresh = result.index;
  state.adding = null;
  const event = chart().events[result.index];
  const name = chart().members.find(item => item.id === member).name;
  const key = sung ? 'editor.status.member.callSinger'
    : state.member === member ? 'editor.status.member.callCurrent' : 'editor.status.member.callFirst';
  // Sung lines that follow one another without a rest leave no room after the line: the call goes over its end.
  const to = playbackTime(event.end);
  const lengthNote = pattern === 'four' ? (state.grid ? '' : t('editor.status.member.callWithoutBeat', { end: formatTime(to) }))
    : result.fit === 'tail' ? t('editor.status.member.callAtLineEnd') : '';
  status(statusWord(key, { pattern: N.NAMES[pattern], text: event.text, start: formatTime(playbackTime(event.start)), name, lengthNote }), true, { kind: 'done' });
  changed();
  $('issues-bar').open = false;
  revealSelectedTab({ focus: true });
}

/** 句后 Call: one second after the line, or over its end when the next line follows at once, so it stays on this line. */
function afterLineCall(row) {
  const line = spans().find(span => Math.abs(span.start - row.start) < 1e-3);
  const spot = N.afterLine({ lineStart: row.start, lineEnd: line ? line.end : row.end, spans: spans(), length: 1 });
  if (!spot) { status(statusWord('editor.status.event.outsideSong'), true); return; }
  placeAt('call', spot.start, spot.end);
}

/** What can be put on a lyric line or on a stretch nobody sings, without playing through it. */
function rowActions(row) {
  const start = row.start, end = row.end;
  const act = (label, run) => h('button', { type: 'button', onclick: event => { event.stopPropagation(); run(); } }, label);
  if (row.kind === 'line') return [
    act(t('editor.timeline.markSinger'), () => placeAt('part', start, end)),
    act(t('editor.timeline.markEcho'), () => placeAt('call', start, end, { echo: true })),
    act(t('editor.timeline.callBefore'), () => placeAt('call', Math.max(0, start - 1), start)),
    act(t('editor.timeline.callAfter'), () => afterLineCall(row)),
    act(t('editor.timeline.callName'), () => nameCall('once', row)),
    act(t('editor.timeline.callNameFour'), () => nameCall('four', row)),
    act(t('editor.timeline.addNote'), () => placeAt('note', start, start + 1, { focusText: true })),
  ];
  return [
    act(t('editor.timeline.insertMix'), () => {
      state.adding = null;
      seek(start);
      renderTimeline();
      $('mix-title').scrollIntoView({ block: 'nearest' });
      status(statusWord('editor.status.mix.gapLocated'), true, { kind: 'done' });
    }),
    act(t('editor.timeline.addCall'), () => placeAt('call', start, start + 1)),
    act(t('editor.timeline.addNote'), () => placeAt('note', start, start + 1, { focusText: true })),
  ];
}

/** Drops every hold without recording it (Escape, or the window losing focus mid-hold). */
function dropHeld(reason, kind = 'action') {
  if (!state.held.size) return;
  state.ed.cancelRecordings();
  for (const node of document.querySelectorAll('.stick.down')) node.classList.remove('down', 'cancelling');
  for (const node of document.querySelectorAll('.tag.recording')) node.remove();
  state.held.clear();
  if (reason) status(reason, true, { kind });
}

function describe(event) {
  if (event.kind === 'part') return t('editor.timeline.singers', { names: memberNames(event.members).join(t('editor.timeline.memberSeparator')) });
  return E.eventTitle(event, chart(), state.library);
}

function memberNames(ids = []) {
  const byId = new Map(chart().members.map(member => [member.id, member.name]));
  return ids.map(id => byId.get(id) || id);
}

// legibleColor lifts a colour for a dark ground; on the light theme a member's own colour reads better
// (lifted toward white it washes out on white), so only the dark theme lifts it.
function memberColor(ids = []) {
  const member = chart().members.find(item => item.id === ids[0]);
  if (!member) return null;
  return matchMedia('(prefers-color-scheme: dark)').matches ? E.legibleColor(member.color, matchMedia('(prefers-contrast: more)').matches) : member.color;
}

// ---------------------------------------------------------------------------------------------
// Timeline: lyric lines in order, each with the cheers that start during it; cheers before the
// first line or between lines get a gap row of their own.

function buildRows() {
  const lines = lyricLines();
  const events = chart().events.map((event, index) => ({ event, index, at: playbackTime(event.start) }));
  const ghosts = suggestionGhosts();
  const rows = [];
  if (!lines.length) {
    for (const item of events.sort((a, b) => a.at - b.at)) rows.push({ kind: 'event', start: item.at, events: [item], ghosts: [] });
    for (const ghost of ghosts) rows.push({ kind: 'event', start: ghost.at, events: [], ghosts: [ghost] });
    return rows.sort((a, b) => a.start - b.start);
  }
  const lineEnd = i => (Number.isFinite(lines[i].end) ? lines[i].end : i + 1 < lines.length ? lines[i + 1].start : duration());
  // Cheers tapped on a line's first word often land a little before it (reaction compensation),
  // so a line takes events from up to 0.3 s ahead of its start.
  const place = at => {
    if (at < lines[0].start - 0.3) return { gapBefore: 0 };
    for (let i = lines.length - 1; i >= 0; i--) {
      if (at >= lines[i].start - 0.3) return at <= lineEnd(i) + 0.05 || i === lines.length - 1 && !Number.isFinite(lines[i].end) ? { line: i } : { gapBefore: i + 1 };
    }
    return { gapBefore: 0 };
  };
  const lineRows = lines.map((line, i) => ({ kind: 'line', line, lineIndex: i, start: line.start, end: lineEnd(i), events: [], ghosts: [] }));
  const gapRows = new Map();
  const gapRow = before => {
    if (!gapRows.has(before)) {
      const start = before === 0 ? 0 : lineEnd(before - 1);
      gapRows.set(before, { kind: 'gap', before, start, end: before < lines.length ? lines[before].start : duration(), events: [], ghosts: [] });
    }
    return gapRows.get(before);
  };
  for (const item of events) {
    const where = place(item.at);
    (where.line !== undefined ? lineRows[where.line] : gapRow(where.gapBefore)).events.push(item);
  }
  for (const ghost of ghosts) {
    const where = place(ghost.at);
    (where.line !== undefined ? lineRows[where.line] : gapRow(where.gapBefore)).ghosts.push(ghost);
  }
  // While editing, a stretch nobody sings has a row even when it is empty, so a cheer can be put there.
  if (root.dataset.mode !== 'watch') {
    for (const gap of S.gaps(state.lyrics, duration(), state.grid)) {
      const next = lines.findIndex(line => line.start >= gap.end - 0.05);
      const row = gapRow(next === -1 ? lines.length : next);
      // A row that already holds cheers keeps its own times; the first stretch names an empty one.
      if (row.events.length || row.ghosts.length || row.named) continue;
      row.named = true;
      row.start = gap.start;
      row.end = gap.end;
    }
  }
  for (const [before, row] of gapRows) lineRows.splice(lineRows.findIndex(r => r.kind === 'line' && r.lineIndex === before) === -1 ? lineRows.length : lineRows.findIndex(r => r.kind === 'line' && r.lineIndex === before), 0, row);
  for (const row of lineRows) row.events.sort((a, b) => a.at - b.at);
  return lineRows;
}

/** A phone opening an empty draft: two ways in, "去社区找一份" and "开始制作", instead of the whole editor. */
function showPhoneEmpty(on) {
  $('phone-empty').hidden = !on;
  if (on) root.dataset.empty = 'phone';
  else delete root.dataset.empty;
  if (root.dataset.phone) syncPhoneMaking();
}

const motionLib = lib['editor-motion'];
function motionOptions(speed = 'enter') {
  const style = getComputedStyle(document.documentElement);
  return { duration: motionLib.motionMilliseconds(style.getPropertyValue('--cb-motion-' + speed)),
    easing: style.getPropertyValue('--cb-ease').trim() };
}

// Safari 支持开合用的离散过渡，却不支持 overlay，弹出层一隐藏就离开顶层，CSS 的收起过渡播不出来。
// 在这类浏览器里，页面自己发起的关闭（选项、Esc、滚动、避让）先用脚本播放收起再真正隐藏；
// 点外面的原生关闭拦不住，仍是瞬间消失。减少动态效果时令牌为 0，直接隐藏。
const menuClosings = new WeakMap();
const scriptedMenuClose = typeof CSS !== 'undefined' && CSS.supports('transition-behavior: allow-discrete') && !CSS.supports('overlay: auto');
function closeMenu(menu) {
  if (menuClosings.has(menu)) return;
  if (!scriptedMenuClose || !menu.animate || !menu.matches?.(':popover-open')) { menu.hidePopover(); return; }
  const { duration, easing } = motionOptions('enter');
  if (!duration) { menu.hidePopover(); return; }
  const closed = getComputedStyle(menu).getPropertyValue('--menu-closed').trim() || 'scale(.96)';
  menu.style.pointerEvents = 'none';
  const closing = menu.animate([{ transform: 'none', opacity: 1 }, { transform: closed, opacity: 0 }], { duration, easing, fill: 'forwards' });
  menuClosings.set(menu, closing);
  closing.finished.then(() => { if (menuClosings.get(menu) === closing && menu.matches(':popover-open')) menu.hidePopover(); }, () => {})
    .finally(() => { if (menuClosings.get(menu) === closing) { menuClosings.delete(menu); closing.cancel(); menu.style.removeProperty('pointer-events'); } });
}

// Read the painted positions together, including any unfinished move. Cancel only
// animations owned by this interaction; the lyric-follow spring runs on a separate node.
const moves = new WeakMap();
function positions(nodes) {
  return new Map(Array.from(nodes, node => [node, node.getBoundingClientRect().top]));
}
function paintedShift(node) {
  const value = getComputedStyle(node).transform;
  return value && value !== 'none' ? new DOMMatrixReadOnly(value).m42 : 0;
}
function moveFrom(before, speed = 'enter') {
  if (!before.size || !before.keys().next().value.animate) return;
  const options = motionOptions(speed);
  for (const node of before.keys()) moves.get(node)?.cancel();
  if (!options.duration) return;
  const offsets = [];
  for (const [node, oldTop] of before) {
    const delta = oldTop - node.getBoundingClientRect().top;
    if (delta && node.isConnected && node.animate) {
      offsets.push([node, paintedShift(node), delta]);
    }
  }
  for (const [node, target, delta] of offsets) {
    moves.set(node, node.animate([{ transform: `translateY(${target + delta}px)` }, { transform: `translateY(${target}px)` }], options));
  }
}

function actionGroup(row) {
  return h('div', { class: 'row-actions', role: 'group', 'aria-label': t('editor.timeline.addHere') }, rowActions(row));
}

// An exiting group leaves the layout and focus order immediately. Keeping its node
// until the fade ends also lets another press reverse it from the current frame.
const groupMoves = new WeakMap();
function setRowActions(button, row, open) {
  const body = button.closest('.row').querySelector('.body');
  let group = body.querySelector('.row-actions');
  const fresh = !group;
  if (fresh) {
    if (!open) return;
    group = actionGroup(row);
    body.append(group);
  }
  const style = getComputedStyle(group);
  const from = fresh ? { opacity: 0, transform: 'scale(.96)' }
    : { opacity: style.opacity, transform: style.transform };
  groupMoves.get(group)?.cancel();
  button.setAttribute('aria-expanded', String(open));
  const options = motionOptions();
  if (!open && (!options.duration || !group.animate)) { group.remove(); return; }
  if (open) {
    group.inert = false;
    group.style.cssText = '';
  } else {
    const width = group.offsetWidth, top = group.offsetTop, left = group.offsetLeft;
    group.inert = true;
    Object.assign(group.style, { position: 'absolute', top: top + 'px', left: left + 'px', width: width + 'px', margin: '0' });
  }
  if (!options.duration || !group.animate) return;
  const rect = button.getBoundingClientRect();
  const parent = body.getBoundingClientRect();
  group.style.transformOrigin = `${rect.left + rect.width / 2 - parent.left - group.offsetLeft}px ${rect.top + rect.height / 2 - parent.top - group.offsetTop}px`;
  const to = open ? { opacity: 1, transform: 'scale(1)' } : { opacity: 0, transform: 'scale(.96)' };
  const animation = group.animate([from, to], options);
  groupMoves.set(group, animation);
  animation.onfinish = () => { if (!open && group.inert && groupMoves.get(group) === animation) group.remove(); };
}

function toggleRowActions(button, row, key) {
  const list = $('timeline');
  const box = lyricsBox();
  const keep = box.scrollTop;
  const before = positions(list.children);
  const previous = list.querySelector('.row-add[aria-expanded="true"]');
  const open = state.adding !== key;
  state.adding = open ? key : null;
  if (previous) setRowActions(previous, rows[Number(previous.closest('.row').dataset.row)], false);
  if (open) setRowActions(button, row, true);
  box.scrollTop = keep;
  moveFrom(before);
  const target = open ? button.closest('.row').querySelector('.row-actions button') : button;
  target.focus({ preventScroll: true });
}


let rows = [];
function renderTimeline(list = $('timeline')) {
  if (!state.ed) return;
  if (root.dataset.empty && (chart().events.length || lyricLines().length)) showPhoneEmpty(false);
  // A rebuild after an edit keeps the list where it was; only the song moves it.
  const box = lyricsBox();
  const keep = box ? box.scrollTop : 0;
  clear(list);
  rows = buildRows();
  $('timeline-empty').hidden = rows.length > 0;
  const watching = root.dataset.mode === 'watch';
  root.dataset.lyrics = lyricLines().length ? 'timed' : 'none';
  $('watch-note').hidden = !(watching && !lyricLines().length && rows.length > 0);
  const singers = singersByLine();
  const cuesBelow = watching && state.cues.below;
  rows.forEach((row, i) => {
    const tags = h('div', { class: 'tags' },
      row.events.map(item => eventTag(item)),
      row.ghosts.map(ghost => ghostTag(ghost)));
    const cues = cuesBelow && row.kind !== 'event' ? E.watchCues(row.events, chart(), { library: state.library }) : [];
    const addKey = `${row.kind}:${row.start}`;
    const canAdd = !watching && row.kind !== 'event' && transport.ready;
    const open = canAdd && state.adding === addKey;
    const actions = open ? actionGroup(row) : null;
    const cueLine = cues.length ? cueText(cues) : null;
    const body = row.kind === 'line'
      ? h('div', { class: 'body' }, lineText(row.line), cueLine, tags, actions)
      : h('div', { class: 'body' }, row.kind === 'gap' ? h('div', { class: 'text' }, gapLabel(row)) : null, cueLine, tags, actions);
    const add = canAdd ? h('button', { type: 'button', class: 'row-add', 'aria-expanded': String(open), 'aria-label': t('editor.timeline.addCheerHere'), title: t('editor.timeline.addHere'),
      onclick: event => { event.stopPropagation(); toggleRowActions(event.currentTarget, row, addKey); } }, '＋') : null;
    const bars = h('span', { class: 'singers', 'aria-hidden': 'true' },
      (row.kind === 'line' ? singers.get(row.lineIndex) || [] : []).map(color => h('i', { style: { '--member': color } })));
    const rowLabel = row.kind === 'line' ? t('editor.timeline.lineLabel', { time: formatTime(row.start), text: row.line.text })
      : row.kind === 'gap' ? gapLabel(row) : formatTime(row.start);
    const cueLabels = cues.map(cue => cue.text ? t('editor.timeline.cueLabel', { kind: cue.label, text: cue.text }) : cue.label);
    const label = [rowLabel, ...cueLabels].join(t('editor.timeline.cueSeparator'));
    const cued = row.kind === 'gap' && watching && V.shownWhileWatching(row.kind, cues.length, state.cues.below);
    const content = h(watching ? 'li' : 'div', { class: `row ${row.kind}${cued ? ' cued' : ''}`, dataset: { row: String(i) }, tabindex: '-1', 'aria-label': watching ? label : null,
      onclick: event => { if (!event.target.closest('.tag, .row-actions, .row-add')) { follow.manualAt = -Infinity; seek(row.start); } } },
    h('span', { class: 'time' }, formatTime(row.start)), bars, body, add);
    // 编辑模式多一层包裹是为了让位移动画不碰歌词跟随的 transform；名称放在列表项上，读屏照旧能读到。
    list.append(watching ? content : h('li', { 'aria-label': label }, content));
  });
  if (list !== $('timeline')) return;
  if (box) box.scrollTop = keep;
  follow.focus = null;
  frame(true, { reposition: false });
  if (state.fresh !== null) {
    const node = list.querySelector(`[data-event="${state.fresh}"]`);
    if (node) node.classList.add('fresh');
    state.fresh = null;
  }
}

/** The cheers under a row while watching, on one compact line: "MIX いち！にー！ · Call ハイ！". */
function cueText(cues) {
  return h('p', { class: 'cues', 'aria-hidden': 'true' }, cues.map(cue => {
    const color = memberColor(cue.members);
    return h('span', { class: 'cue', dataset: { kind: cue.kind }, style: color ? { '--member': color } : undefined },
      h('span', { class: 'kind' }, cue.label), cue.text ? h('span', { class: 'say', lang: 'ja' }, cue.text) : null);
  }));
}

function lineText(line) {
  return h('div', { class: 'text' }, h('span', { class: 'ink' }, line.text));
}

// Gaps and suggestions in the page's language, from what lib/suggest.js and lib/lyricsview.js know of them
// (kind, confidence, times), not their Chinese titles.
const GAP_WORDS = { intro: 'editor.mix.gap.intro', interlude: 'editor.mix.gap.interlude', chorusLead: 'editor.mix.gap.chorusLead', outro: 'editor.mix.gap.outro' };
const CONFIDENCE_WORDS = { high: 'editor.mix.confidence.high', medium: 'editor.mix.confidence.medium', gapOnly: 'editor.mix.confidence.gapOnly' };
const gapTitle = kind => (Object.hasOwn(GAP_WORDS, kind) ? t(GAP_WORDS[kind]) : String(kind));
/** "2:05", as lib/suggest.js writes a gap's span. */
const gapClock = seconds => {
  const whole = Math.trunc(Math.max(0, Number.isFinite(seconds) ? seconds : 0));
  return `${Math.trunc(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};
/** A suggestion read out: its gap, span, and bars or seconds. */
function suggestionSummary(gap) {
  const params = { title: gapTitle(gap.kind), span: `${gapClock(gap.start)}–${gapClock(gap.end)}` };
  return gap.bars !== undefined ? t('editor.mix.summaryBars', { ...params, count: gap.bars })
    : t('editor.mix.summarySeconds', { ...params, count: Math.round(Math.max(0, gap.end - gap.start)) });
}
function gapLabel(row) {
  const name = gapTitle(V.gapKind(row, lyricLines().length));
  if (!Number.isFinite(row.start) || !Number.isFinite(row.end)) return name;
  return t('editor.timeline.gapSeconds', { name, count: Math.round(Math.max(0, row.end - row.start)) });
}

/** Colours of the members singing over most of each line, from the `part` events. */
function singersByLine() {
  const map = new Map();
  const lines = lyricLines();
  if (!lines.length) return map;
  const parts = chart().events.filter(event => event.kind === 'part');
  lines.forEach((line, i) => {
    const end = Number.isFinite(line.end) ? line.end : i + 1 < lines.length ? lines[i + 1].start : line.start + 4;
    let best = null, overlap = 0;
    for (const part of parts) {
      const o = Math.min(end, playbackTime(part.end)) - Math.max(line.start, playbackTime(part.start));
      if (o > overlap) { overlap = o; best = part; }
    }
    if (best) map.set(i, (best.members || []).map(id => memberColor([id])).filter(Boolean));
  });
  return map;
}

function eventTag({ event, index }) {
  const color = memberColor(event.members);
  const kind = { mix: t('editor.kind.mix'), call: t(event.echo ? 'editor.kind.echo' : 'editor.timeline.callTag'), part: t('editor.kind.part'), note: t('editor.kind.note') }[event.kind] || event.kind;
  const text = event.kind === 'part' ? memberNames(event.members).join(t('editor.timeline.memberSeparator')) : event.echo ? t('editor.timeline.echoLine') : describe(event);
  const tag = h('button', { type: 'button', class: 'tag', dataset: { event: String(index), kind: event.kind }, 'aria-pressed': state.selected === index ? 'true' : 'false',
    style: color ? { '--member': color } : undefined,
    'aria-label': t('editor.timeline.eventTime', { kind, text, start: formatTime(playbackTime(event.start)), end: formatTime(playbackTime(event.end)) }),
    onclick: () => select(index) },
  h('span', { class: 'kind' }, kind), h('span', {}, text), h('span', { class: 'when' }, formatTime(playbackTime(event.start))));
  // Deleted where it stands, one step that "撤销" takes back; shown on hover or focus, always on touch screens.
  const remove = h('button', { type: 'button', class: 'tag-remove', 'aria-label': t('editor.timeline.removeEvent', { kind, text }), title: t('editor.timeline.removeTitle'),
    onclick: e => { e.stopPropagation(); removeEventAt(index); } }, '×');
  return h('span', { class: 'tag-wrap' }, tag, remove);
}
function removeEventAt(index) {
  if (!chart().events[index]) return;
  cancelWordTap(null);
  state.ed.removeEvent(index);
  state.selected = null;
  status(statusWord('editor.status.event.deleted'), true, { brief: true });
  changed();
  // Keyboard users stay on the timeline: the next cheer, else the one before.
  const next = document.querySelector(`.tag[data-event="${index}"]`) || document.querySelector(`.tag[data-event="${index - 1}"]`);
  if (next) next.focus();
}

function renderHeldTags(pos) {
  for (const node of document.querySelectorAll('.tag.recording')) node.remove();
  const row = $('timeline').querySelector(`[data-row="${rowAt(pos)}"] .tags`) || $('timeline');
  for (const { stick, start, pendingPlace } of state.held.values()) {
    if (pendingPlace) continue;
    row.append(h('span', { class: 'tag recording', style: stick.color ? { '--member': stick.color } : undefined },
      h('span', { class: 'kind' }, t('editor.timeline.recording')), stick.label, h('span', { class: 'when' }, `${formatTime(start)}–${formatTime(pos)}`)));
  }
}

// ---------------------------------------------------------------------------------------------
// The lyric list, as Liveglow's 歌词 view (lib/lyricsview.js): it moves to the next row 0.3 s
// early, the focus row sits at 30% of the list, rows below follow as a wave on a no-bounce spring,
// every lyric is a dim ink and the sung part fills to full ink — word by word with word timing,
// otherwise a smooth sweep. A manual scroll holds the list for 4 s. Reduce Motion: no movement,
// the whole line lights at once.

const follow = { focus: null, manualAt: -Infinity, fill: null };
const SPRING = (() => {
  const spring = V.springEasing();
  const supported = typeof CSS !== 'undefined' && CSS.supports && CSS.supports('transition-timing-function', 'linear(0, 1)');
  return supported ? spring : { easing: 'cubic-bezier(0.22, 1, 0.36, 1)', duration: spring.duration };
})();
const lyricsBox = () => document.querySelector('.ed-lyrics');
const graphemes = text => (typeof Intl !== 'undefined' && Intl.Segmenter
  ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map(part => part.segment)
  : [...text]);

/** The row a time falls in, without the lead (for recording marks). */
function rowAt(pos) {
  let found = -1;
  for (let i = 0; i < rows.length; i++) if (rows[i].start <= pos + 0.02) found = i;
  return found;
}

function syncFocus(pos, { force = false, reposition = true } = {}) {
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
  const target = placed >= 0 && !atStart ? V.anchorScroll(list.children[placed].offsetTop, box.clientHeight, anchor) : 0;
  // A rebuild or a long jump re-anchors at once; a line change while playing moves on the spring.
  const animated = !force && !reducedMotion() && !transport.paused && Math.abs(target - box.scrollTop) < box.clientHeight * 2;
  moveList(box, target, focus, animated);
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
  clear(node);
  const spans = chars.map(c => h('span', { class: 'ch' }, c));
  node.append(...spans);
  const widths = spans.map(span => span.getBoundingClientRect().width);
  // Wrapped rows count in reading order: a character's position is its offset along the text.
  const along = []; let sum = 0;
  for (const width of widths) { along.push(sum); sum += width; }
  let words = null;
  if (row.line.words && row.line.words.length) {
    let at = 0;
    words = row.line.words.map((word, i) => {
      const count = graphemes(word.text).length;
      const next = row.line.words[i + 1];
      const range = { start: word.start, end: Number.isFinite(word.end) ? word.end : next ? next.start : row.end, from: at, to: at + count };
      at += count;
      return range;
    });
    if (at !== chars.length) words = null;
  }
  const lines = lyricLines();
  const lineSweep = words ? null : V.sweep(lines, row.lineIndex, duration());
  const fontSize = parseFloat(getComputedStyle(node).fontSize) || 16;
  follow.fill = { index, spans, along, widths, words, lineSweep, feather: fontSize * 0.9, last: [] };
}

/** Sets each character's ink for the current time; only changed values touch the page. */
function updateFill(pos) {
  const fill = follow.fill;
  if (!fill) return;
  if (reducedMotion()) {
    const on = pos >= rows[fill.index].start - 0.02 ? 1 : 0;
    for (let i = 0; i < fill.spans.length; i++) if (fill.last[i] !== on) { fill.last[i] = on; fill.spans[i].style.setProperty('--b', String(on)); }
    return;
  }
  const lit = V.litWidth(fill.widths, pos, { words: fill.words, lineSweep: fill.lineSweep });
  for (let i = 0; i < fill.spans.length; i++) {
    const b = Math.round(V.brightness(fill.along[i], lit, fill.feather) * 50) / 50;
    if (fill.last[i] !== b) { fill.last[i] = b; fill.spans[i].style.setProperty('--b', String(b)); }
  }
}

/** The line just sung eases back to the dim ink. */
function settleFill(index) {
  const node = $('timeline').querySelector(`[data-row="${index}"] .text`);
  if (!node) return;
  node.classList.add('settling');
  for (const span of node.querySelectorAll('.ch')) span.style.setProperty('--b', '0');
}

/** A manual scroll of the list holds it where the listener left it for a while. */
function noteManualScroll() {
  follow.manualAt = performance.now() / 1000;
  $('timeline').classList.add('browsing');
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------------------------------------
// The band: what a listener sees at this moment, as the app shows it during playback.

let bandKey = '';
const increasedContrast = () => matchMedia('(prefers-contrast: more)').matches;
function renderBand(pos) {
  const band = $('band');
  if (!state.ed) return;
  const view = E.bandItems(chart(), cheerTime(pos), { lead: BAND_LEAD, library: state.library, lyrics: state.lyrics, increasedContrast: increasedContrast() });
  // Before the song starts in a video (spec §3.6) nothing is under way, whatever the file's offset;
  // what comes next and its countdown still show.
  if (pos < 0) { view.current = []; view.singers = []; }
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
    band.append(h('span', { class: 'item', style: color ? { '--member': color } : undefined },
      h('span', { class: 'kind meta' }, item.label),
      columns.map((column, i) => h('span', { class: i === item.activeWord ? 'w on' : i < item.activeWord ? 'w past' : 'w' },
        h('span', { class: 'orig', lang: !show.original && !show.kana && item.romaji?.[i] ? 'ja-Latn' : 'ja' },
          column.segments.map(segment => segment.ruby
            ? h('ruby', {}, segment.base, h('rt', {}, segment.ruby))
            : segment.base)),
        column.romaji ? h('span', { class: 'romaji', lang: 'ja-Latn' }, column.romaji) : null))));
  }
  if (view.upcoming) {
    const next = t.rich('editor.band.upcoming', ['title'], { title: view.upcoming.title || view.upcoming.text || '' });
    band.append(h('span', { class: 'next' }, next.flatMap(part => part.tag ? part.children.map(child => child.text) : part.text)),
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
// Selection and the side panel's editor for one cheer.

function select(index) {
  // Watching changes nothing: a cheer's tag only jumps to it.
  if (root.dataset.mode === 'watch') { const event = chart().events[index]; if (event) seek(playbackTime(event.start)); return; }
  if (!root.dataset.phone) {
    const event = chart().events[index];
    if (!event) return;
    state.selected = index;
    // Selection alone does not change the rows. Keep the clicked or keyboard-focused tag alive.
    for (const tag of $('timeline').querySelectorAll('.tag[data-event]')) {
      tag.setAttribute('aria-pressed', String(Number(tag.dataset.event) === index));
    }
    renderSelected();
    if (transport.paused && !state.held.size) {
      seek(Math.max(0, playbackTime(event.start) - 1));
      showTab('selected');
    }
    return;
  }
  state.selected = index === state.selected ? null : index;
  if (root.dataset.phone && root.dataset.phSeg) {
    // Keep the live list and its scroll position under the finger throughout a recording.
    for (const tag of $('timeline').querySelectorAll('.tag[data-event]')) {
      tag.setAttribute('aria-pressed', String(Number(tag.dataset.event) === state.selected));
    }
    renderSelected();
    if (!transport.paused || state.held.size || state.selected === null) return;
    phoneSeg('selected');
    $('timeline').querySelector(`[data-event="${index}"]`)?.closest('.row')?.scrollIntoView({ block: 'nearest' });
    return;
  }
  renderTimeline();
  renderSelected();
  // Picking a cheer on the timeline opens it; inserting from the MIX list does not go through here.
  if (state.selected !== null) showTab('selected');
}

// The panel is rebuilt only when the selection or the event's shape changes; typing into its
// text fields updates the chart without replacing them (so input methods and focus survive), and
// after a rebuild focus returns to the control that had it.
function renderSelected(box = $('selected-editor')) {
  const panel = $('selected-panel');
  const focused = box.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
  clear(box);
  const event = state.selected !== null ? chart().events[state.selected] : null;
  panel.hidden = !event;
  syncWordTapButton();
  // Whom a name call was for before its members are changed here: the one member this event last had while selected.
  if (event && (event.members || []).length === 1) state.nameOwner = { index: state.selected, member: event.members[0] };
  else if (!event || !state.nameOwner || state.nameOwner.index !== state.selected) state.nameOwner = null;
  if (!event) return;
  const index = state.selected;
  const update = (patch, { coalescing = null, keepPanel = false } = {}) => {
    const next = { ...chart().events[index], ...patch };
    for (const key of Object.keys(next)) if (next[key] === undefined || next[key] === '') delete next[key];
    state.ed.edit(draft => { draft.events[index] = next; }, coalescing);
    changed({ panel: !keepPanel });
  };
  const typed = (field, transform = value => value) => ({
    oninput: e => { if (!e.isComposing) update({ [field]: transform(e.target.value) }, { coalescing: `${field}:${index}`, keepPanel: true }); },
    oncompositionend: e => update({ [field]: transform(e.target.value) }, { coalescing: `${field}:${index}`, keepPanel: true }),
  });
  const kinds = [['mix', t('editor.kind.mix')], ['call', t('editor.kind.call')], ['note', t('editor.kind.note')], ['part', t('editor.selected.singingPart')]];
  const kindSelect = h('select', { class: 'field', id: 'sel-kind', dataset: { focus: 'kind' }, onchange: e => {
    const kind = e.target.value;
    const patch = { kind };
    if (kind === 'part') { patch.text = undefined; patch.echo = undefined; patch.mixRef = undefined; patch.name = undefined; patch.steps = undefined; patch.readings = undefined; if (!(event.members || []).length && chart().members[0]) patch.members = [chart().members[0].id]; }
    else if (!event.text && !(kind === 'call' && event.echo)) patch.text = kind === 'note' ? defaultNote() : '';
    if (kind !== 'mix') patch.mixRef = undefined;
    if (kind !== 'call') patch.echo = undefined;
    update(patch);
  } }, kinds.map(([value, label]) => h('option', { value, selected: event.kind === value }, label)));
  // A MIX or call's words: typing keeps the panel (input methods survive), so the word chips, the
  // "改自" line and the name field, which a text change may rename, are refreshed in place.
  const wordy = (event.kind === 'mix' || event.kind === 'call') && !event.echo;
  const wordBox = wordy ? h('div', { class: 'word-edit' }) : null;
  let nameInput = null;
  const renderWords = () => {
    if (!wordBox) return;
    clear(wordBox);
    const current = chart().events[index];
    const words = cheer.words(current.text || '');
    if (words.length) {
      wordBox.append(h('div', { class: 'word-chips', role: 'group', 'aria-label': t('editor.selected.removeWords') }, words.map((word, i) => h('span', { class: 'word-chip' }, word,
        words.length > 1 ? h('button', { type: 'button', dataset: { focus: 'word:' + i }, 'aria-label': t('editor.selected.removeWord', { word }), title: t('editor.selected.removeWordTitle'),
          onclick: () => {
            const patch = E.removeWordPatch(chart().events[index], i, state.library);
            if (!patch) return;
            update(patch);
            status(statusWord('editor.status.event.wordDeleted', { word }), false, { brief: true });
            // The rebuilt panel has no button for this word any more: focus the next word's, else the text box.
            const next = box.querySelector(`[data-focus="word:${Math.min(i, words.length - 2)}"]`) || box.querySelector('[data-focus="text"]');
            if (next) next.focus();
          } }, '×') : null))));
    }
    const origin = E.libraryOrigin(current, state.library);
    if (origin && origin.edited) {
      wordBox.append(h('p', { class: 'meta word-origin' }, t('editor.selected.editedFrom', { name: origin.entry.name }),
        h('button', { type: 'button', dataset: { focus: 'restore' }, onclick: () => { update(E.retextPatch(chart().events[index], origin.entry.text, state.library)); status(statusWord('editor.status.event.textRestored'), false, { brief: true }); } }, t('editor.selected.restoreText'))));
    }
  };
  const retyped = e => {
    update(E.retextPatch(chart().events[index], e.target.value, state.library), { coalescing: `text:${index}`, keepPanel: true });
    if (nameInput && document.activeElement !== nameInput) nameInput.value = chart().events[index].name || '';
    renderWords();
  };
  const textField = event.kind === 'part' ? null : h('label', { class: 'ed-field block' }, h('span', {}, t(event.kind === 'mix' ? 'editor.selected.chantText' : 'editor.selected.text')),
    h('textarea', { class: 'field', rows: '2', dataset: { focus: 'text' }, disabled: event.kind === 'call' && event.echo,
      ...(wordy ? { oninput: e => { if (!e.isComposing) retyped(e); }, oncompositionend: retyped } : typed('text')) }, event.text || ''));
  const echo = event.kind === 'call' ? h('label', { class: 'check' }, h('input', { type: 'checkbox', dataset: { focus: 'echo' }, checked: !!event.echo,
    onchange: e => update(e.target.checked ? { echo: true, text: undefined, steps: undefined, readings: undefined } : { echo: undefined, text: '' }) }), t('editor.selected.echoLine')) : null;
  const name = event.kind === 'mix' || event.kind === 'call' ? h('label', { class: 'ed-field' }, h('span', {}, t('editor.selected.name')),
    nameInput = h('input', { class: 'field', maxlength: '32', dataset: { focus: 'name' }, value: event.name || '', ...typed('name', value => value || undefined) })) : null;
  renderWords();
  const picks = h('div', { class: 'member-picks', role: 'group', 'aria-label': t('editor.members.title') }, chart().members.map(member => h('label', { class: 'ph-pill' },
    h('input', { type: 'checkbox', dataset: { focus: 'member:' + member.id }, checked: (event.members || []).includes(member.id), onchange: e => {
      const set = new Set(chart().events[index].members || []);
      if (e.target.checked) set.add(member.id); else set.delete(member.id);
      const ordered = chart().members.map(m => m.id).filter(id => set.has(id));
      const patch = { members: ordered.length ? ordered : undefined };
      // A name call (lib/namecall.js) handed from the one member it was for to one other member
      // shouts that member's name (`retarget` says when, and leaves any other call alone). Ticking
      // a second member and unticking it again changes nothing. The words keep their times.
      const from = state.nameOwner && state.nameOwner.index === index ? state.nameOwner.member : null;
      // Word times stay only when the new text has as many words (lib/namecall.js retargetChange).
      const renamed = ordered.length === 1 ? N.retargetChange(chart(), index, from, ordered[0]) : null;
      if (renamed) Object.assign(patch, renamed);
      update(patch);
    } }), h('span', { class: 'swatch', 'aria-hidden': 'true', style: { '--member': member.color } }), member.name, phoneCheck())));
  // Times here are playback times, as on the timeline; the file stores them plus the offset. Each
  // edge, or the whole cheer, moves by 0.1 s, or by a beat when the beat is known (Liveglow's
  // "这一条"); a move that would leave it shorter than 0.05 s changes nothing.
  const moves = (label, apply, focusKey) => E.edgeSteps(state.grid).map(step => {
    const nudge = step.beat
      ? (step.seconds < 0 ? 'editor.selected.earlierBeat' : 'editor.selected.laterBeat')
      : (step.seconds < 0 ? 'editor.selected.earlierTenth' : 'editor.selected.laterTenth');
    const name = t(nudge, { label });
    return h('button', { type: 'button', class: 'step', dataset: { focus: `${focusKey}:${step.beat ? 'beat' : 'tenth'}:${step.seconds < 0 ? '-' : '+'}` }, 'aria-label': name, title: name,
      onclick: () => { if (!apply(step.seconds)) { status(statusWord('editor.status.event.cannotMove'), true); return; } changed(); } },
    step.beat ? (step.seconds < 0 ? '«' : '»') : (step.seconds < 0 ? '‹' : '›'));
  });
  const time = (field, label) => {
    const [before, after] = (() => { const all = moves(label, seconds => state.ed.shift(index, { [field]: seconds }), field); const half = all.length / 2; return [all.slice(0, half), all.slice(half)]; })();
    return h('div', { class: 'nudge', role: 'group', 'aria-label': label }, h('span', { class: 'meta' }, label), before,
      h('input', { type: 'number', step: '0.05', min: '0',
        ...(root.dataset.phone ? { inputmode: 'decimal', enterkeyhint: 'done' } : {}), dataset: { focus: field }, value: String(Math.round(playbackTime(event[field]) * 1000) / 1000), 'aria-label': t('editor.selected.timeInSeconds', { label }), class: 'field time-input',
        onchange: e => { const value = Number(e.target.value); if (Number.isFinite(value)) update({ [field]: Math.round((value + (chart().offset || 0)) * 1000) / 1000 }); } }),
      after);
  };
  const whole = h('div', { class: 'nudge', role: 'group', 'aria-label': t('editor.selected.whole') }, h('span', { class: 'meta' }, t('editor.selected.whole')),
    moves(t('editor.selected.whole'), seconds => state.ed.shift(index, { start: seconds, end: seconds }), 'whole'));
  // The arrows are named only on hover and for screen readers; touch screens get this key.
  const legend = h('p', { class: 'meta legend', 'aria-hidden': 'true' }, t(state.grid ? 'editor.selected.nudgeLegendBeat' : 'editor.selected.nudgeLegend'));
  // MIX and calls with words: word tapping and fitting to the lyric gap (Liveglow's "这一条").
  const shouted = (event.kind === 'mix' || event.kind === 'call') && event.echo !== true;
  const tapped = event.tapped === true;
  const lyricSpans = spans();
  const timing = shouted ? h('div', { class: 'timing', role: 'group', 'aria-label': t('editor.selected.timing') },
    E.wordTappable(event) ? h('button', { type: 'button', dataset: { focus: 'word-tap' }, 'aria-keyshortcuts': 'T', onclick: startWordTap,
      title: t(root.dataset.phone ? 'editor.wordTap.markPhoneTitle' : 'editor.wordTap.markDesktopTitle') }, t(root.dataset.phone ? 'editor.wordTap.title' : 'editor.wordTap.titleWithKey')) : null,
    h('button', { type: 'button', dataset: { focus: 'fit' },
      title: !lyricSpans.length ? t('editor.selected.needLyrics') : t(tapped ? 'editor.selected.fitEndTitle' : 'editor.selected.fitGapTitle'),
      onclick: () => {
        if (!lyricSpans.length) { status(statusWord('editor.status.mix.needLyricGap'), true); return; }
        if (!state.ed.fitToLyricGap(index, lyricSpans, state.grid)) { status(statusWord('editor.status.mix.gapUnchanged'), true); return; }
        status(statusWord(tapped ? 'editor.status.mix.endTrimmed' : 'editor.status.mix.gapAligned'), true, { brief: true });
        changed();
      } },
    t(tapped ? 'editor.selected.fitEnd' : 'editor.selected.fitGap')),
    tapped ? h('button', { type: 'button', dataset: { focus: 'fit-start' }, onclick: () => {
      if (!lyricSpans.length) { status(statusWord('editor.status.mix.needLyricGap'), true); return; }
      if (!confirm(t('editor.selected.confirmMoveStart'))) return;
      if (state.ed.fitToLyricGap(index, lyricSpans, state.grid, { movingStart: true })) status(statusWord('editor.status.mix.startMoved'), true, { brief: true });
      else status(statusWord('editor.status.mix.noRoom'), true);
      changed();
    } }, t('editor.selected.moveStart')) : null,
    tapped ? null : h('p', { class: 'meta' }, t(E.wordTappable(event) ? 'editor.selected.wordTapTip' : 'editor.selected.wordTapNeedText'))) : null;
  // Moves the audience makes without shouting are notes; these are the usual ones, one click each.
  const quick = event.kind === 'note' ? h('div', { class: 'quick-notes', role: 'group', 'aria-label': t('editor.selected.quickNotes') }, quickNotes().map((text, i) =>
    h('button', { type: 'button', dataset: { focus: 'quick:' + i }, onclick: () => update({ text: quickNotes()[i] }) }, text))) : null;
  box.append(h('div', { class: 'selected-grid' },
    h('div', { class: 'row2' }, h('label', { class: 'ed-field' }, h('span', {}, t('editor.selected.kind')), kindSelect), name),
    textField, wordBox, quick, echo, chart().members.length ? picks : h('p', { class: 'meta' }, t('editor.selected.noMembers')),
    h('div', { class: 'times' }, time('start', t('editor.selected.start')), time('end', t('editor.selected.end')), whole, legend),
    timing,
    h('div', { class: 'row2' },
      h('button', { type: 'button', dataset: { focus: 'play' }, onclick: () => seek(playbackTime(event.start) - 1) }, t('editor.selected.playBefore')),
      (event.kind === 'mix' || event.kind === 'call') && event.text ? h('button', { type: 'button', dataset: { focus: 'steps' }, onclick: () => commit(S.redistributeSteps(chart(), index, state.grid, spans())) }, t(state.grid ? 'editor.selected.alignWords' : 'editor.selected.spaceWords')) : null,
      h('button', { type: 'button', class: 'danger', onclick: () => { cancelWordTap(null); state.ed.removeEvent(index); state.selected = null; status(statusWord('editor.status.event.deleted'), true, { brief: true }); changed(); } }, t('editor.selected.remove')))));
  if (focused) { const again = box.querySelector(`[data-focus="${CSS.escape(focused)}"]`); if (again) again.focus({ preventScroll: !!root.dataset.phSeg }); }
}

// ---------------------------------------------------------------------------------------------
// Members, MIX library and sticks.

// Built-in member lists (lib/groups.js): the song's own group is chosen first, once per artist.
let groupArtist = null;
function syncGroupPreset() {
  const select = $('group-preset');
  const groups = G.groupList();
  const label = group => t('editor.members.groupCount', { name: group.name, count: group.count });
  if (!select.options.length) for (const group of groups) select.append(h('option', { value: group.id }, label(group)));
  // The same options are named again after a language switch; the choice stays.
  else groups.forEach((group, i) => { if (select.options[i].textContent !== label(group)) select.options[i].textContent = label(group); });
  const artist = chart().song.artist || '';
  if (artist === groupArtist) return;
  groupArtist = artist;
  const match = G.groupForArtist(artist);
  if (match) select.value = match;
}

function addGroup() {
  const plan = G.membersToAdd(chart(), $('group-preset').value, savedCallNameScript());
  if (!plan) return;
  if (!plan.add.length) { status(statusWord('editor.status.member.allListed', { group: plan.group }), true); return; }
  // The format allows 64 members (spec/README.md §3).
  if (chart().members.length + plan.add.length > 64) { status(statusWord('editor.status.member.limit', { group: plan.group, count: plan.add.length }), true); return; }
  cancelWordTap(null);
  state.ed.addMembers(plan.add);
  if (!state.member) state.member = state.ed.currentMember;
  changed();
  // The workbench shows the status on one line: the names come first.
  status(statusWord(plan.skipped ? 'editor.status.member.addedWithSkipped' : 'editor.status.member.added', {
    group: plan.group, count: plan.add.length, skipped: plan.skipped,
  }), true, { kind: 'done' });
}

/** The current member's penlight carries a mark (what P records for). */
function markCurrentStick() {
  for (const button of document.querySelectorAll('.stick[data-stick^="member:"]')) {
    const current = button.dataset.stick === 'member:' + state.member;
    button.ariaCurrent = current ? 'true' : null;
    if (current) button.dataset.current = 'true';
    else delete button.dataset.current;
  }
}

let cancelMemberDrag = null;

function memberControl(id, control) {
  return $('members').querySelector(`[data-member="${CSS.escape(id)}"] [data-control="${control}"]`);
}

function moveMemberTo(id, to, before = positions($('members').children)) {
  if (state.held.size || state.ed.recordings.size) {
    status(statusWord('editor.status.member.releaseFirst'), true);
    return;
  }
  const moved = state.ed.moveMemberTo(id, to);
  if (moved) changed();
  moveFrom(before);
  memberControl(id, 'grip')?.focus();
  status(statusWord('editor.status.member.position', { position: E.memberPosition(chart().members, id) }), false, { brief: true });
}

function openMemberOrder(id) {
  const members = chart().members;
  const from = members.findIndex(member => member.id === id);
  if (from < 0) return;
  const dialog = $('member-order-dialog');
  dialog.dataset.member = id;
  $('member-order-title').textContent = t('editor.memberOrder.namedTitle', { name: members[from].name });
  const select = clear($('member-order-position'));
  members.forEach((member, i) => select.append(h('option', { value: i }, t('editor.memberOrder.option', { position: i + 1, name: member.name }))));
  select.value = String(from);
  dialog.showModal();
}

/** Only the grip captures the pointer. Names, colours and the rest of the row keep native scrolling. */
function wireMemberOrder() {
  const list = $('members');
  let suppressClick = false;
  list.addEventListener('click', event => {
    const grip = event.target.closest('.member-grip');
    if (grip && !(suppressClick && event.detail > 0)) openMemberOrder(grip.closest('li').dataset.member);
    suppressClick = false;
  });
  list.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const grip = event.target.closest('.member-grip');
    if (!grip) return;
    const id = grip.closest('li').dataset.member;
    const index = chart().members.findIndex(member => member.id === id);
    const to = E.memberKeyIndex(index, chart().members.length, event.key);
    if (to === null) return;
    event.preventDefault();
    event.stopPropagation();
    moveMemberTo(id, to);
  });
  $('member-order-form').addEventListener('submit', event => {
    event.preventDefault();
    const dialog = $('member-order-dialog');
    dialog.close();
    moveMemberTo(dialog.dataset.member, Number($('member-order-position').value));
  });

  list.addEventListener('pointerdown', event => {
    const grip = event.target.closest('.member-grip');
    if (!grip || !event.isPrimary || event.button !== 0 || cancelMemberDrag) return;
    suppressClick = false;
    const rows = [...list.children];
    const row = grip.closest('li');
    const from = rows.indexOf(row);
    if (rows.length < 2 || state.held.size || state.ed.recordings.size) return;
    // Layout coordinates drive hit testing, while a re-grab starts at the painted row.
    const rects = rows.map(item => {
      const rect = item.getBoundingClientRect();
      const shift = paintedShift(item);
      return { top: rect.top - shift, bottom: rect.bottom - shift };
    });
    const grabbedShift = row.getBoundingClientRect().top - rects[from].top;
    const initialTop = list.getBoundingClientRect().top;
    // The bench scrolls inside its tab panel; page layout scrolls the document instead.
    const panel = list.closest('.tab-panels');
    const scroller = ['auto', 'scroll'].includes(getComputedStyle(panel).overflowY) && panel.scrollHeight > panel.clientHeight ? panel : document.scrollingElement;
    const startY = event.clientY, pointerId = event.pointerId;
    let y = startY, to = from, dragging = false, frameId = 0, previousTick = 0;
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    grip.setPointerCapture(pointerId);

    function preview() {
      // Scrolling moves the list under a still finger. Measure its origin; transformed siblings
      // must never feed back into hit testing, or the destination oscillates around a divider.
      const dy = clamp(grabbedShift + y - startY + initialTop - list.getBoundingClientRect().top,
        rects[0].top - rects[from].top, rects.at(-1).bottom - rects[from].bottom);
      row.style.setProperty('--member-shift', dy + 'px');
      const next = E.memberDropIndex(rects, from, dy);
      if (next === to) return;
      to = next;
      const before = positions(rows.filter(item => item !== row));
      rows.forEach((item, i) => {
        if (i === from) return;
        let shift = 0;
        if (i > from && i <= to) shift = rects[from].top - rects[from + 1].top;
        if (i < from && i >= to) shift = rects[from].bottom - rects[from - 1].bottom;
        item.style.setProperty('--member-shift', shift + 'px');
      });
      moveFrom(before, 'fast');
    }
    function tick(now) {
      const box = scroller === panel ? panel.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      const top = Math.max(0, box.top), bottom = Math.min(window.innerHeight, box.bottom);
      const edge = Math.min(40, (bottom - top) / 3);
      if (edge > 0) {
        const speed = clamp((y - bottom + edge) / edge, 0, 1) - clamp((top + edge - y) / edge, 0, 1);
        scroller.scrollTop += speed * 0.6 * Math.min(32, now - (previousTick || now));
      }
      previousTick = now;
      preview();
      frameId = requestAnimationFrame(tick);
    }
    function finish(commit) {
      suppressClick = dragging || !commit;
      listeners.abort();
      cancelAnimationFrame(frameId);
      if (grip.hasPointerCapture(pointerId)) grip.releasePointerCapture(pointerId);
      const before = dragging ? positions(rows) : null;
      for (const item of rows) item.style.removeProperty('--member-shift');
      delete row.dataset.lifted;
      // 交互上的“抬起”立即结束，但落位动画期间仍让这一行画在最上层、可被重新抓起。
      if (dragging) row.dataset.settling = 'true';
      cancelMemberDrag = null;
      if (commit && dragging) moveMemberTo(row.dataset.member, to, before);
      else if (before) moveFrom(before);
      const settle = moves.get(row);
      if (settle) settle.finished.catch(() => {}).finally(() => { if (moves.get(row) === settle) delete row.dataset.settling; });
      else delete row.dataset.settling;
    }
    cancelMemberDrag = () => finish(false);
    grip.addEventListener('pointermove', move => {
      if (move.pointerId !== pointerId) return;
      y = move.clientY;
      if (!dragging && Math.abs(y - startY) >= 6) {
        dragging = true;
        moves.get(row)?.cancel();
        delete row.dataset.settling;
        row.dataset.lifted = 'true';
        frameId = requestAnimationFrame(tick);
      }
      if (dragging) preview();
    }, options);
    grip.addEventListener('pointerup', up => {
      if (up.pointerId !== pointerId) return;
      if (dragging) { y = up.clientY; preview(); }
      // 松手一律按画面上的落点提交；取消只来自 Esc、pointercancel 等原有途径。
      finish(true);
    }, options);
    for (const type of ['pointercancel', 'lostpointercapture']) grip.addEventListener(type, end => {
      if (end.pointerId === pointerId) finish(false);
    }, options);
    window.addEventListener('keydown', key => {
      if (key.key !== 'Escape') return;
      key.preventDefault();
      key.stopImmediatePropagation();
      finish(false);
    }, { ...options, capture: true });
    for (const type of ['blur', 'resize', 'pagehide']) window.addEventListener(type, cancelMemberDrag, options);
    document.addEventListener('visibilitychange', () => { if (document.hidden) finish(false); }, options);
  });
}

function removeMember(id) {
  const members = chart().members;
  const index = members.findIndex(member => member.id === id);
  if (index < 0 || !confirm(t('editor.members.confirmRemove', { name: members[index].name }))) return;
  if ($('rename-dialog').open) $('rename-dialog').close();
  cancelWordTap(null);
  state.ed.removeMember(id);
  if (state.member === id) { state.member = null; memberSelectionId = null; }
  changed();
  const next = chart().members[Math.min(index, chart().members.length - 1)];
  (next ? memberControl(next.id, 'name') : $('member-name')).focus();
}

const memberPresentation = new WeakMap();
function renderMembers(list = $('members')) {
  if (list === $('members')) cancelMemberDrag?.();
  syncGroupPreset();
  renderCallNameOffer();
  const focused = document.activeElement;
  const focusedId = list.contains(focused) && focused.closest('li')?.dataset.member;
  const existing = new Map(Array.from(list.children, row => [row.dataset.member, row]));
  markCurrentStick();
  const members = chart().members;
  members.forEach((member, i) => {
    const phone = !!root.dataset.phone;
    const old = existing.get(member.id);
    existing.delete(member.id);
    const signature = JSON.stringify([t.locale, phone, member.name, member.color, state.member === member.id]);
    if (old && memberPresentation.get(old) === signature) {
      const grip = old.querySelector('.member-grip');
      grip.disabled = members.length === 1;
      grip.setAttribute('aria-label', t('editor.members.move', { position: E.memberPosition(members, member.id) }));
      if (!phone) old.querySelector('.key').textContent = E.memberHint(i) || 'P';
      if (old !== list.children[i]) list.insertBefore(old, list.children[i] || null);
      return;
    }
    const grip = h('button', { type: 'button', class: 'member-grip', dataset: { control: 'grip' },
      'aria-label': t('editor.members.move', { position: E.memberPosition(members, member.id) }), 'aria-describedby': 'member-order-help',
      'aria-keyshortcuts': 'ArrowUp ArrowDown Home End', 'aria-haspopup': 'dialog', disabled: members.length === 1,
      title: t(phone ? 'editor.members.movePhoneTitle' : 'editor.members.moveDesktopTitle') }, h('span', { 'aria-hidden': 'true' }));
    const color = h('input', { type: 'color', value: member.color.toLowerCase(), dataset: { control: 'color' },
      'aria-label': t('editor.members.namedColor', { name: member.name }), title: t('editor.members.changeColor'), onchange: e => {
        const value = e.target.value.toUpperCase();
        state.ed.edit(draft => { const target = draft.members.find(m => m.id === member.id); if (target) target.color = value; });
        changed();
      } });
    const fullName = G.fullNameFor(member.name);
    const selectTitle = fullName
      ? (phone ? 'editor.members.selectNamedPhone' : 'editor.members.selectNamedDesktop')
      : (phone ? 'editor.members.selectPhone' : 'editor.members.selectDesktop');
    const name = h('button', { type: 'button', class: 'name', dataset: { control: 'name' }, 'aria-pressed': String(state.member === member.id),
      title: t(selectTitle, { fullName }),
      onclick: () => {
        memberSelectionId = null;
        state.member = state.member === member.id ? null : member.id;
        if (state.member) state.ed.selectMember(state.member);
        saveDraft();
        renderMembers();
      } }, h('span', {}, member.name));
    const edit = h('button', { type: 'button', class: 'member-edit', dataset: { control: 'edit' },
      'aria-label': t(phone ? 'editor.members.namedActions' : 'editor.members.renameMember', { name: member.name }), 'aria-haspopup': 'dialog',
      title: t(phone ? 'editor.members.actions' : 'editor.members.renameTitle'), onclick: () => openRename(member.id) }, phone ? '⋯' : t('editor.members.rename'));
    const row = h('li', { dataset: { member: member.id }, 'aria-current': String(state.member === member.id) });
    if (phone) {
      row.append(grip, h('label', { class: 'member-color', style: { '--member': member.color } }, color), name, edit);
    } else {
      row.append(grip, h('span', { class: 'swatch', style: { '--member': member.color } }), name,
        h('span', { class: 'key' }, E.memberHint(i) || 'P'), edit, color,
        h('button', { type: 'button', dataset: { control: 'remove' }, 'aria-label': t('editor.members.remove', { name: member.name }), onclick: () => removeMember(member.id) }, '×'));
    }
    memberPresentation.set(row, signature);
    if (old) old.remove();
    list.insertBefore(row, list.children[i] || null);
  });
  for (const row of existing.values()) row.remove();
  // A rebuild also follows undo, selection and colour changes. Keep keyboard/VoiceOver on the same member.
  if (focusedId && focused.dataset.control) memberControl(focusedId, focused.dataset.control)?.focus({ preventScroll: true });
}

/** Members still under a full name, or both forms of a call name, that the built-in lists can rename. */
function renderCallNameOffer() {
  const updates = G.callNameUpdates(chart(), savedCallNameScript());
  $('callnames-offer').hidden = !updates.length;
  if (!updates.length) return;
  $('callnames-offer-text').textContent = t('editor.members.callNamesOffer', { count: updates.length });
}

/** Renames member `id` to `typed`, if it is a usable name: true when renamed. One undo step. */
function renameMember(id, typed) {
  const member = chart().members.find(m => m.id === id);
  if (!member) return false;
  const name = cheer.trimmed(typed);
  if (cheer.isBlank(name) || cheer.hasNewline(name)) { $('rename-result').textContent = t('editor.rename.required'); return false; }
  if (cheer.length(name) > 32) { $('rename-result').textContent = t('editor.rename.tooLong'); return false; }
  // Two members with one name would make {name} and the penlights ambiguous.
  if (chart().members.some(m => m.id !== id && m.name === name)) { $('rename-result').textContent = t('editor.rename.duplicate', { name }); return false; }
  $('rename-dialog').close('done');
  if (name === member.name) return false;
  cancelWordTap(null);
  state.ed.edit(draft => { const target = draft.members.find(m => m.id === id); if (target) target.name = name; });
  changed();
  status(statusWord('editor.status.member.renamed', { name }), true, { brief: true });
  memberControl(id, 'edit')?.focus();
  return true;
}

/** 改名: a small dialog; a built-in member's call name (each form) is one press away, any name can be typed. */
function openRename(id) {
  const member = chart().members.find(m => m.id === id);
  if (!member) return;
  const calls = G.callNamesFor(member.name);
  const taken = new Set(chart().members.filter(m => m.id !== id).map(m => m.name));
  const choices = calls ? calls.choices.filter(name => name !== member.name && !taken.has(name)) : [];
  $('rename-title').textContent = t(root.dataset.phone ? 'editor.rename.phoneTitle' : 'editor.rename.desktopTitle', { name: member.name });
  $('member-remove').hidden = !root.dataset.phone;
  $('rename-calls').hidden = !choices.length;
  $('rename-calls-note').textContent = calls && calls.fullName !== member.name
    ? t('editor.rename.namedCalls', { fullName: calls.fullName })
    : t('editor.rename.calls');
  clear($('rename-choices')).append(...choices.map(name => h('button', { type: 'button', onclick: () => renameMember(id, name) }, name)));
  $('rename-label').textContent = t(choices.length ? 'editor.rename.customName' : 'editor.rename.newName');
  $('rename-name').value = member.name;
  $('rename-result').textContent = '';
  $('rename-dialog').dataset.member = id;
  $('rename-dialog').showModal();
  const first = $('rename-choices').querySelector('button');
  if (first) first.focus(); else focusField($('rename-name'), { select: true });
}

/** 换成现场喊法…: every member the built-in lists can rename, in one step; two forms wait for the user's pick. */
// 内置喊法是平假名，MIX 库多用片假名；对话框里选写法（默认片假名），记在本机。
const callNameScript = () => document.querySelector('input[name="callname-script"]:checked')?.value || savedCallNameScript();
function openCallNames() {
  const saved = savedCallNameScript();
  for (const input of document.querySelectorAll('input[name="callname-script"]')) input.checked = input.value === saved;
  const updates = G.callNameUpdates(chart(), saved);
  if (!updates.length) return;
  renderCallNameList(updates, null);
  $('callnames-dialog').showModal();
  focusField($('callnames-list').querySelector('input'));
}

/** The list in the chosen script. `kept` (member id → checked, or the index of the picked form) carries picks over a change of script. */
function renderCallNameList(updates, kept) {
  const script = callNameScript();
  const list = clear($('callnames-list'));
  for (const update of updates) {
    const shown = update.name === update.fullName ? update.name : t('editor.callNames.withFullName', { name: update.name, fullName: update.fullName });
    const choices = update.choices.map(name => G.inScript(name, script));
    const was = kept ? kept.get(update.id) : undefined;
    if (choices.length === 1) {
      list.append(h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: was === undefined ? true : was, dataset: { member: update.id, name: choices[0] } }),
        h('span', {}, shown, h('span', { class: 'arrow', 'aria-hidden': 'true' }, ' → '), h('span', { class: 'visually-hidden' }, t('editor.callNames.changeTo')),
          h('span', { class: 'callname-result' }, choices[0]))));
    } else {
      const group = 'callname-' + update.id;
      list.append(h('fieldset', { class: 'ed-choice' }, h('legend', {}, shown),
        ...choices.map((name, at) => h('label', { class: 'ph-pill' }, h('input', { type: 'radio', name: group, value: name, checked: was === at, dataset: { member: update.id, name, form: String(at) } }), ' ', name, phoneCheck())),
        h('label', { class: 'ph-pill' }, h('input', { type: 'radio', name: group, value: '', checked: !(typeof was === 'number' && was >= 0) }), t('editor.callNames.keep'), phoneCheck())));
    }
  }
  countCallNames();
}

/** A new script keeps what was picked: the same members checked, the same form chosen. */
function changeCallNameScript() {
  storage.set(CALLNAME_SCRIPT_KEY, callNameScript());
  const kept = new Map();
  for (const input of $('callnames-list').querySelectorAll('input[data-member]')) {
    if (input.type === 'checkbox') kept.set(input.dataset.member, input.checked);
    else if (input.checked) kept.set(input.dataset.member, Number(input.dataset.form));
  }
  for (const input of $('callnames-list').querySelectorAll('input[type="radio"]:not([data-member])')) {
    const id = input.name.replace(/^callname-/, '');
    if (input.checked && !kept.has(id)) kept.set(id, -1);
  }
  const focused = document.activeElement;
  renderCallNameList(G.callNameUpdates(chart(), callNameScript()), kept);
  renderCallNameOffer();
  if (focused && focused.name === 'callname-script') focused.focus();
}

// The native input handles labels, Space and radio-group arrow keys. The same decorative
// phone-only slot is reserved in every pill so checking it never displaces the label.
function phoneCheck() {
  return h('span', { class: 'ph-check', 'aria-hidden': 'true' });
}

/** The confirm button says how many will be renamed, and waits while none is picked. */
function countCallNames() {
  const count = $('callnames-list').querySelectorAll('input[data-member]:checked').length;
  $('callnames-apply').textContent = count ? t('editor.callNames.applyCount', { count }) : t('editor.callNames.apply');
  $('callnames-apply').disabled = !count;
}

function applyCallNames() {
  const picks = [...$('callnames-list').querySelectorAll('input[data-member]:checked')].map(input => ({ id: input.dataset.member, name: input.dataset.name }));
  $('callnames-dialog').close('done');
  // Checked again against the chart as it is now: a name another member has is left alone.
  const script = callNameScript();
  const allowed = new Map(G.callNameUpdates(chart(), script).map(update => [update.id, update.choices]));
  const renames = picks.filter(pick => (allowed.get(pick.id) || []).includes(pick.name));
  if (!renames.length) { status(statusWord('editor.status.member.noRenames'), true); return; }
  cancelWordTap(null);
  state.ed.edit(draft => { for (const pick of renames) { const target = draft.members.find(m => m.id === pick.id); if (target) target.name = pick.name; } });
  changed();
  status(statusWord('editor.status.member.callNamesApplied', { count: renames.length }), true, { brief: true });
  const offer = $('callnames-offer');
  (offer.hidden ? $('group-add') : $('callnames-open')).focus();
}

/** The artist MIX for the song being edited (lib/mixes.js), song-specific ones first; remembered per title and artist. */
let artistCache = { key: null, entries: [] };
function artistEntries() {
  const song = chart().song;
  const key = JSON.stringify([song.title || '', song.artist || '', state.artistMixes ? state.artistMixes.length : -1]);
  if (artistCache.key !== key) artistCache = { key, entries: MX.artistEntries(state.artistMixes, song) };
  return artistCache.entries;
}

// Rebuilt only when what it lists changes, so a focused MIX button is not replaced by the edit it
// just made.
let libraryKey = '';
function renderLibrary(list = $('mix-library')) {
  const artist = state.ed ? artistEntries() : [];
  const key = JSON.stringify([state.library ? S.libraryEntries(state.library).length : null, state.artistMixes ? state.artistMixes.length : null, artist.map(entry => entry.path)]);
  const artistName = state.ed ? cheer.trimmed(chart().song.artist || '') : '';
  $('mix-contribute').href = '/editor/mix/?type=artist' + (artistName ? '&artist=' + encodeURIComponent(artistName) : '');
  $('mix-contribute').textContent = artistName ? t('editor.mix.contributeNamedArtist', { artist: artistName }) : t('editor.mix.contributeArtist');
  if (key === libraryKey) return;
  libraryKey = key;
  clear(list);
  if (!state.library) { list.append(h('li', { class: 'meta' }, t('editor.mix.loading'))); return; }
  const entries = S.libraryEntries(state.library);
  if (!entries.length && !artist.length) { list.append(h('li', { class: 'meta' }, t('editor.mix.loadFailed'))); return; }
  const descriptions = {
    general: {
      single: 'editor.mix.generalSingle',
      range: 'editor.mix.generalRange',
      singleNamed: 'editor.mix.generalSingleNamed',
      rangeNamed: 'editor.mix.generalRangeNamed',
    },
    song: {
      single: 'editor.mix.songSingle',
      range: 'editor.mix.songRange',
      singleNamed: 'editor.mix.songSingleNamed',
      rangeNamed: 'editor.mix.songRangeNamed',
    },
    artist: {
      single: 'editor.mix.artistSingle',
      range: 'editor.mix.artistRange',
      singleNamed: 'editor.mix.artistSingleNamed',
      rangeNamed: 'editor.mix.artistRangeNamed',
    },
  };
  const item = entry => {
    const [min, count] = entry.bars;
    const named = entry.text.includes('{name}');
    const variant = min === count ? (named ? 'singleNamed' : 'single') : (named ? 'rangeNamed' : 'range');
    const scope = entry.scope === 'artist' ? (entry.match === 'song' ? 'song' : 'artist') : 'general';
    return h('li', {}, h('button', { type: 'button', class: 'ph-list-action mix-insert', onclick: () => insertMix(entry), title: entry.text },
      h('span', { class: 'mix-name', lang: entry.scope === 'artist' ? undefined : 'ja' }, entry.name),
      h('span', { class: 'mix-meta' }, t(descriptions[scope][variant], { kind: t(entry.kind === 'call' ? 'editor.kind.call' : 'editor.kind.mix'), min, count }))));
  };
  if (artist.length) {
    list.append(h('li', { class: 'mix-group' }, t('editor.mix.artistGroup', { artists: [...new Set(artist.map(entry => entry.artist))].join(t('editor.mix.artistSeparator')) })));
    for (const entry of artist) list.append(item(entry));
    list.append(h('li', { class: 'mix-group' }, t('editor.mix.general')));
  }
  for (const entry of entries) list.append(item(entry));
}

function insertMix(entry) {
  if (!transport.ready) { status(statusWord('editor.status.mix.needDuration'), true); return; }
  const member = state.member || (entry.text.includes('{name}') && chart().members[0] ? chart().members[0].id : null);
  const result = S.insertMix(chart(), entry, position(), state.grid, member, { spans: spans() });
  if (!result || result.index === null || result.index === undefined) { status(statusWord('editor.status.mix.noRoomAtPosition'), true); return; }
  state.ed.apply(result.chart);
  state.selected = result.index;
  state.fresh = result.index;
  const event = chart().events[result.index];
  status(statusWord(state.grid ? 'editor.status.mix.insertedOnBeat' : 'editor.status.mix.inserted', {
    name: entry.name, start: formatTime(playbackTime(event.start)),
  }), true, { brief: true });
  changed();
}

// Rebuilt only when the members change and nothing is held, so a focused or pressed stick is never
// replaced under the finger.
let sticksKey = '';
const wiredSticks = new WeakMap();
const stickSignature = keys => JSON.stringify(keys.map(stick => [stick.id, stick.label, stick.color]));
function refreshStickWords() {
  const keys = stickKeys();
  const wired = new Map([...$('sticks').querySelectorAll('[data-stick]')].map(button => [button.dataset.stick, button]));
  for (const stick of keys) {
    const button = wired.get(stick.id);
    if (!button) continue;
    const original = wiredSticks.get(button);
    if (original) original.label = stick.label;
    button.title = button.firstElementChild.textContent = stick.label;
    button.setAttribute('aria-label', stickAriaLabel(stick));
  }
  if (wired.size === keys.length) sticksKey = stickSignature(keys);
}
const stickAriaLabel = stick => t(!root.dataset.phone && stick.hint ? 'editor.sticks.holdWithKey' : 'editor.sticks.hold',
  { label: stick.label, key: stick.hint });

function renderSticks() {
  const keys = stickKeys();
  const key = stickSignature(keys);
  if (key === sticksKey || state.held.size) return;
  sticksKey = key;
  const members = clear($('member-sticks')), kinds = clear($('kind-sticks'));
  for (const stick of keys) {
    // 成员键保留整块应援色，方便看视频时用余光找人。对白色和黑色的对比度乘积为 21；
    // 在两者交点 √21 切换文字颜色，手机端用对应的纯黑或纯白。
    const ink = stick.color ? (E.contrastOnBlack(stick.color) >= Math.sqrt(21) ? 'dark' : 'light') : undefined;
    const button = h('button', { type: 'button', class: 'stick', dataset: ink ? { stick: stick.id, ink } : { stick: stick.id }, style: stick.color ? { '--member': stick.color } : undefined,
      title: stick.label, 'aria-keyshortcuts': stick.hint || undefined,
      'aria-label': stickAriaLabel(stick) },
    h('span', {}, stick.label), h('span', { class: 'k' }, stick.hint));
    wiredSticks.set(button, stick);
    wireStickPointer(button, stick);
    button.addEventListener('keydown', event => {
      if ((event.code === 'Enter' || event.code === 'NumpadEnter' || event.code === 'Space') && !event.repeat) { event.preventDefault(); event.stopPropagation(); press(stick, { code: event.code }); }
    });
    (stick.id.startsWith('member:') ? members : kinds).append(button);
  }
  markCurrentStick();
}

function wireStickPointer(button, stick) {
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    if (root.dataset.phone) {
      if (root.dataset.mode === 'watch' || state.held.has(stick.id)) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      if (transport.paused) {
        state.held.set(stick.id, { stick, pointerId: event.pointerId, pendingPlace: true, start: position() });
        button.classList.add('down');
      } else press(stick, { pointerId: event.pointerId });
    } else if (event.isPrimary) {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      press(stick);
    }
  });

  const willCancel = (event, held) => V.stickWillCancel(button.getBoundingClientRect(),
    event.clientX, event.clientY, held.pendingPlace, button.classList.contains('cancelling'));
  button.addEventListener('pointermove', event => {
    const held = state.held.get(stick.id);
    if (!held || held.pendingPlace || held.pointerId !== event.pointerId) return;
    button.classList.toggle('cancelling', willCancel(event, held));
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, event => {
    const held = state.held.get(stick.id);
    if (!held) return;
    if (held.pointerId === undefined) {
      if (event.isPrimary && !held.code) release(stick);
      return;
    }
    if (held.pointerId !== event.pointerId) return;
    if (type !== 'pointerup' || willCancel(event, held)) {
      cancelHeld(held, button);
      return;
    }
    if (held.pendingPlace) {
      state.held.delete(stick.id);
      button.classList.remove('down');
      press(stick, { placementPosition: held.start });
    } else {
      button.classList.remove('cancelling');
      release(stick);
    }
  });
}

function cancelHeld(held, button) {
  state.held.delete(held.stick.id); // A later lostpointercapture belongs to the finished gesture.
  button.classList.remove('down', 'cancelling');
  if (!held.pendingPlace) {
    const selection = { member: state.member, currentMember: state.ed.currentMember, id: memberSelectionId };
    const plan = V.resumeSticks(state.held.values(), held, selection);
    if (plan.successor) plan.successor.previousSelection = held.previousSelection;
    state.ed.cancelRecordings();
    for (const { stick, start } of plan.recordings) state.ed.press(stick.key, start);
    if (!state.ed.selectMember(plan.selection.currentMember)) state.ed.selectMember(chart().members[0]?.id);
    if (plan.selection !== selection) {
      memberSelectionId = plan.selection.id;
      state.member = chart().members.some(member => member.id === plan.selection.member) ? plan.selection.member : null;
      saveDraft();
      renderMembers();
    }
    renderHeldTags(position());
  }
  if (!state.held.size) { renderSticks(); markCurrentStick(); }
  status(statusWord('editor.status.recording.tapCancelled'), true, { brief: true });
}

// ---------------------------------------------------------------------------------------------
// Suggestions: dashed ghosts in the timeline; only a click adopts one.

function computeSuggestions() {
  if (!lyricLines().length) { status(statusWord('editor.status.mix.needTimedLyrics'), true); return; }
  if (!duration()) { status(statusWord('editor.status.song.needDuration'), true); return; }
  state.suggestions = S.suggestions(state.lyrics, duration(), state.grid, chart(), state.library, { extra: artistEntries() });
  state.dismissed.clear();
  state.choices.clear();
  const count = state.suggestions.length;
  status(statusWord(count ? (state.grid ? 'editor.status.mix.gaps' : 'editor.status.mix.gapsWithoutBeat') : 'editor.status.mix.noGaps', { count }), true);
  syncSuggestLabel();
  renderTimeline();
}

function syncSuggestLabel() {
  const count = state.suggestions ? state.suggestions.length : 0;
  $('suggest').textContent = count ? t('editor.toolbar.suggestCount', { count }) : t('editor.toolbar.suggest');
}

function suggestionGhosts() {
  if (!state.suggestions) return [];
  return state.suggestions.filter(item => !state.dismissed.has(item.id)).map(item => ({ suggestion: item, at: item.gap.start }));
}

function ghostTag({ suggestion }) {
  const choice = state.choices.get(suggestion.id) || 0;
  const options = suggestion.candidates || [];
  const names = options.length ? options[choice % options.length].map(entry => entry.name).join(' + ') : '';
  const { bars, start, end } = suggestion.gap;
  const title = gapTitle(suggestion.gap.kind);
  const description = bars
    ? (names ? 'editor.mix.suggestBarsNamed' : 'editor.mix.suggestBars')
    : (names ? 'editor.mix.suggestSecondsNamed' : 'editor.mix.suggestSeconds');
  return h('span', { class: 'tag ghost', role: 'group', 'aria-label': t('editor.mix.suggestionLabel', { summary: suggestionSummary(suggestion.gap) }) },
    h('span', { class: 'kind' }, t('editor.mix.suggestion')),
    h('span', {}, t(description, { title, count: bars || Math.round(end - start), names })),
    h('span', { class: 'when' }, Object.hasOwn(CONFIDENCE_WORDS, suggestion.confidence) ? t(CONFIDENCE_WORDS[suggestion.confidence]) : ''),
    options.length ? h('button', { type: 'button', onclick: () => {
      const next = S.acceptSuggestion(chart(), suggestion, choice % options.length, state.grid, state.member, { spans: spans() });
      state.dismissed.add(suggestion.id);
      commit(next);
      status(statusWord('editor.status.mix.adopted', { names }), true, { brief: true });
    } }, t('editor.mix.accept')) : null,
    options.length > 1 ? h('button', { type: 'button', onclick: () => { state.choices.set(suggestion.id, choice + 1); renderTimeline(); } }, t('editor.mix.tryAnother')) : null,
    h('button', { type: 'button', onclick: () => { state.dismissed.add(suggestion.id); renderTimeline(); } }, t('editor.mix.dismiss')));
}

// ---------------------------------------------------------------------------------------------
// Issues panel.

let issuesSummary = '';
// The checks' sentences and places in the page's language (messages.issue.*, messages.place.*).
const issueText = issue => M.issueMessage(issue, t.locale, globalThis.CB_MESSAGES?.messages || null);
function renderIssues(list = $('issues')) {
  clear(list);
  const errors = state.issues.filter(found => found.error).length;
  const summary = errors ? t('editor.issues.errors', { count: errors }) : state.issues.length ? t('editor.issues.warnings', { count: state.issues.length }) : t('editor.issues.ok');
  if (summary !== issuesSummary) { issuesSummary = summary; $('issues-summary').textContent = summary; }
  $('issues-line').textContent = summary;
  $('issues-line').title = summary;
  $('issues-bar').dataset.state = errors ? 'error' : state.issues.length ? 'warning' : 'ok';
  if (!state.issues.length) { list.append(h('li', { class: 'ok' }, t('editor.issues.okLine'))); return; }
  for (const found of state.issues) {
    const { index, where, sentence, detail } = issueParts(found, chart());
    const parts = [
      where ? h('span', { class: 'issue-where' }, where) : null,
      h('span', { class: 'issue-what' }, sentence),
      detail ? h('span', { class: 'issue-detail' }, detail) : null,
    ];
    list.append(h('li', { class: found.error ? 'error' : 'warning' }, index === null ? parts
      : h('button', { type: 'button', class: 'issue-row', onclick: () => openIssue(index) }, ...parts, h('span', { class: 'issue-go', 'aria-hidden': 'true' }, '›'))));
  }
}

// 提示像 IDE 的报错列表那样写明位置与内容——第几条、几分几秒、哪一段、写了什么、撞上哪句歌词，
// 点整行跳过去。
const clip = (text, limit = 40) => ([...text].length > limit ? [...text].slice(0, limit).join('') + '…' : text);
function issueParts(found, source) {
  const catalog = globalThis.CB_MESSAGES?.messages || null;
  const sentence = M.issueSentence(found, t.locale, catalog);
  let index = eventIndexOf(found.path);
  const event = index === null ? undefined : source.events[index];
  if (!event) {
    index = null;
    if (found.code === 'lyricOverlap' && (found.path || '').startsWith('credits.note')) {
      return { index, where: t('editor.issues.creditsNote'), sentence, detail: lyricHit(source.credits.note, { literal: false }) };
    }
    return { index, where: M.issuePlace(found, t.locale, catalog), sentence, detail: '' };
  }
  const where = t('editor.issues.where', { n: index + 1, time: formatTime(playbackTime(event.start)), what: describe(event) });
  const shown = event.echo ? t('editor.issues.echo') : typeof event.text === 'string' && event.text ? t('editor.issues.quoted', { text: clip(event.text) }) : '';
  const hit = found.code === 'lyricOverlap' && /\.text$/.test(found.path) ? lyricHit(event.text, undefined, playbackTime(event.start)) : '';
  return { index, where, sentence, detail: [shown, hit].filter(Boolean).join(' · ') };
}

/** “撞上歌词 2:31.7「…」” for the loaded lyric line a text repeats (the one nearest `near`, a playback time like the lines'), or ''. */
function lyricHit(text, options, near) {
  const lines = state.lyrics ? state.lyrics.lines : [];
  const found = L.overlappingLines(text, lines.map(line => line.text), options);
  if (!found.length) return '';
  const distance = i => (Number.isFinite(near) && Number.isFinite(lines[i].start) ? Math.abs(lines[i].start - near) : Infinity);
  const i = found.reduce((best, next) => (distance(next) < distance(best) ? next : best));
  const line = lines[i];
  return Number.isFinite(line.start) ? t('editor.issues.lyricHit', { time: formatTime(line.start), text: clip(line.text) }) : t('editor.issues.lyricHitUntimed', { text: clip(line.text) });
}

// “查看”除了改选中项，还收起盖着“这一条”的检查列表、把时间轴滚到这一条：只改选中项看起来像没反应。
function openIssue(index) {
  state.selected = index;
  state.fresh = index;
  $('issues-bar').open = false;
  renderTimeline();
  renderSelected();
  revealSelectedTab({ focus: true });
  // Only the lyric list scrolls (scrollIntoView would also move the page away from the focused tab
  // in the one-page layout), and marking it as browsed keeps playback from pulling it back at once.
  const box = lyricsBox(), tag = $('timeline').querySelector(`.tag[data-event="${index}"]`);
  if (box && tag && box.scrollHeight > box.clientHeight) {
    noteManualScroll();
    const outer = box.getBoundingClientRect(), inner = tag.getBoundingClientRect();
    box.scrollTop += inner.top - outer.top - (outer.height - inner.height) / 2;
  }
}

// ---------------------------------------------------------------------------------------------
// Song fields.

function syncSongFields(force = false) {
  const song = chart().song;
  for (const [id, key] of [['song-title', 'title'], ['song-artist', 'artist'], ['song-album', 'album'], ['song-isrc', 'isrc'], ['song-amid', 'appleMusicID']]) {
    if (force || document.activeElement !== $(id)) $(id).value = song[key] || '';
  }
  if (force || document.activeElement !== $('song-duration')) $('song-duration').value = song.duration ? formatClock(song.duration) : '';
  $('offset').value = String(chart().offset || 0);
  $('compensation').value = String(state.ed.compensation);
  syncSongSummary();
}

function syncSongSummary() {
  const song = chart().song;
  // The title first, the artist after it in a lighter voice (a built-in group by its own name); the
  // length is beside the progress bar, so it is named here only while it is missing.
  const artist = G.artistName(song.artist);
  $('song-summary-text').replaceChildren(h('span', { class: 'song-title' }, song.title || t('editor.toolbar.songUntitled')),
    // Read out with a pause between them, as the eye sees them apart.
    artist ? h('span', { class: 'visually-hidden' }, t('editor.toolbar.songPause')) : '', artist ? h('span', { class: 'song-artist' }, artist) : '',
    song.duration ? '' : h('span', { class: 'visually-hidden' }, t('editor.toolbar.songPause')), song.duration ? '' : h('span', { class: 'song-missing' }, t('editor.toolbar.songNoDuration')));

}

function updateSong(patch, coalescing) {
  state.ed.edit(draft => {
    for (const [key, value] of Object.entries(patch)) {
      if (value === '' || value === undefined || value === null) delete draft.song[key];
      else draft.song[key] = value;
    }
  }, coalescing);
  changed();
}

// ---------------------------------------------------------------------------------------------
// Lyrics dialog: paste, import a file, or look up LRCLIB on request.

let lyricsDocument;
function openLyrics() {
  lyricsDocument = state.ed;
  $('lyrics-text').value = state.lyricsText;
  $('lyrics-result').textContent = '';
  state.lyricsDuration = null;
  renderCandidates(null);
  $('lyrics-dialog').returnValue = '';
  $('lyrics-dialog').showModal();
}

/** Lyrics as the page holds them: LRC when any line has a time, else plain lines; null for blank text. */
function parsedLyrics(text) {
  if (!text.trim()) return null;
  const parsed = L.parseLRC(text);
  return parsed.lines.some(line => Number.isFinite(line.start)) ? parsed : L.parsePlain(text);
}

/**
 * Keeps the lyrics now loaded for this chart's song as it is named now, so they come back when that song is
 * opened again. Returns 'kept', or why not: 'unknown' (restored lyrics that may be another song's), 'unnamed'
 * (no title and artist yet), 'refused' (this browser's storage would not take them).
 */
function keepSongLyrics() {
  if (!state.lyricsOwned) return 'unknown';
  const key = L.songLyricsKey(chart().song);
  if (!key) return 'unnamed';
  return storage.set(LYRICS_KEY, L.rememberSongLyrics(storage.get(LYRICS_KEY), key, state.lyricsText, Date.now())) ? 'kept' : 'refused';
}
const LYRICS_NOT_KEPT = {
  unknown: 'editor.lyrics.previousUnknown',
  unnamed: 'editor.lyrics.previousUnnamed',
  refused: 'editor.lyrics.previousStorageFailed',
};

function setLoadedLyrics(text, owned = true) {
  state.lyricsText = text;
  state.lyrics = parsedLyrics(text);
  state.lyricsOwned = owned;
  state.suggestions = null;
}

/**
 * Before a chart replaces this one, keep the lyrics for their song and load the next song's.
 * Another chart for the same song can reuse the current lyrics when their ownership is known.
 * Returns a sentence for the status line.
 */
function lyricsForNextSong(nextSong) {
  const next = L.songLyricsKey(nextSong);
  const had = !!state.lyricsText.trim();
  if (had && state.lyricsOwned && next && next === L.songLyricsKey(chart().song)) return '';
  const kept = had ? keepSongLyrics() : 'kept';
  const text = L.songLyrics(storage.get(LYRICS_KEY), next);
  setLoadedLyrics(text);
  const before = kept === 'kept' ? (had ? t('editor.lyrics.previousSaved') : '') : t(LYRICS_NOT_KEPT[kept]);
  if (!text && !had) return '';
  return t(text ? 'editor.lyrics.nextRestored' : 'editor.lyrics.nextNeedsLyrics', { previous: before });
}

function applyLyrics(text, { restoring = false, owned = true } = {}) {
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
  changed({ save: !restoring });
  if (!restoring && !state.sourcePath && state.lyricsText && !documentDraft.current) saveDraft(true);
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
async function importLyricsFile(input, karaoke) {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  state.lyricsLookup?.abort();
  const request = new AbortController();
  state.lyricsLookup = request;
  const field = $('lyrics-text'), before = field.value;
  const token = openRequest;
  const current = () => token === openRequest && !request.signal.aborted && field.value === before && $('lyrics-dialog').open;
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

async function lookupLyrics() {
  const request = openRequest;
  const song = chart().song;
  if (!song.title || !song.artist) { $('lyrics-result').textContent = t('editor.lyrics.lookupNeedsSong'); return; }
  // As Liveglow does: no album in the exact lookup (catalogues name albums differently). Then
  // searches with the same matching rule as cheer files (spec §8), widened to other spellings of
  // the title and artist (lib/lyrics.js lookupLRCLIB), a few requests one after another.
  const query = { title: song.title, artist: song.artist, duration: duration() || song.duration };
  $('lyrics-result').textContent = t('editor.lyrics.searching');
  if (state.lyricsLookup) state.lyricsLookup.abort();
  const lookup = new AbortController();
  state.lyricsLookup = lookup;
  const before = $('lyrics-text').value;
  const options = { referrerPolicy: 'no-referrer', credentials: 'omit' };
  renderCandidates(null);
  try {
    const result = await L.lookupLRCLIB(query, { fetch: (url, init) => fetch(url, init), sleep: pauseFor, signal: lookup.signal, options });
    if (request !== openRequest || lookup.signal.aborted || result.outcome === 'aborted') return;
    const say = text => { $('lyrics-result').textContent = text; };
    if (result.outcome === 'candidates') {
      renderCandidates(result.candidates);
      // Without a length the maker picks one and its length comes along; with one, nothing matched for sure.
      if (!(query.duration > 0)) say(result.candidates.some(found => found.synced) ? '' : t('editor.lyrics.noTimedMatches'));
      else say(t('editor.lyrics.nearMatches'));
      return;
    }
    if (result.outcome === 'busy') { say(t('editor.lyrics.lookupBusy')); return; }
    if (result.outcome === 'offline') { say(t('editor.lyrics.lookupOffline')); return; }
    if (result.outcome === 'instrumental') { say(t('editor.lyrics.instrumental')); return; }
    const found = result.outcome === 'found' ? L.fromLRCLIB(result.record) : null;
    if (!found || (!found.synced && !found.plain)) {
      say(t(!(query.duration > 0) ? 'editor.lyrics.noMatchWithoutDuration' : 'editor.lyrics.noMatch'));
      return;
    }
    if ($('lyrics-text').value !== before) { say(t('editor.lyrics.preserveEdits')); return; }
    $('lyrics-text').value = found.synced || found.plain;
    say(t(found.synced ? 'editor.lyrics.foundTimed' : 'editor.lyrics.foundPlain'));
  } catch {
    if (request === openRequest && !lookup.signal.aborted) $('lyrics-result').textContent = t('editor.lyrics.lookupOffline');
  } finally {
    if (state.lyricsLookup === lookup) state.lyricsLookup = null;
  }
}

// ---------------------------------------------------------------------------------------------
// Import, export and sharing.

/** Opens a cheer file; `path` is its place in the repository when it came from the community library. */
function importCheer(bytes, source, { path = null, sha256 = null } = {}) {
  const result = cheer.parse(bytes, { sharedFile: false });
  if (!result.valid) { status(statusWord('editor.status.file.invalid', { source, issues: result.errors.slice(0, 2).map(issueText).join(' ') }), true); return false; }
  return openParsed(result, source, { path, sha256 });
}

/** Replaces the draft with an already checked chart (`cheer.parse` result shape: chart and warnings). */
async function openParsed(result, source, { path = null, sha256 = null, grid = null, library = false, related = null, payload = null, deferVideo = false, keepDialog = null } = {}) {
  const prepared = await prepareDocument(null);
  if (!prepared) return false;
  if (prepared.error) { showDraftError(prepared.error); return false; }
  if (payload) acceptHandoff(payload);
  const lyricsNote = lyricsForNextSong(result.chart.song);
  beginDocument(keepDialog);
  savingPayload = payload;
  state.sourcePath = path;
  state.sourceSha256 = sha256;
  state.heard = true;
  state.watched = false;
  useChart(result.chart);
  if (library) {
    original = { result, path, sha256 };
    relatedId = related;
    state.sourceChart = chart();
  }
  if (path && !shareIdsLoading && !(shareIds && shareIds.has(path))) shareIdsWanted = true;
  syncShareLink();
  documentDraft.open(null, draftRecord(), prepared);
  rememberDocument(library ? { original: path } : { blank: true });
  const song = chart().song;
  const playing = { title: song.title, artist: song.artist, duration: audio.duration };
  const mismatch = hasAudio() && audio.duration && !cheer.matchSong({ title: song.title, artist: song.artist, duration: song.duration }, playing);
  const notes = result.warnings.length ? ' ' + result.warnings.map(issueText).join(' ') : '';
  const tempo = grid ? useHandedGrid(grid) : '';
  syncTapButton();
  if (!library) documentDraft.change(draftRecord(), true);
  const saved = saveNow();
  if (path && !library) loadOriginal(path);
  syncDraftSource();
  if (saved) status(statusWord(mismatch ? 'editor.status.file.openedMismatch' : 'editor.status.file.opened', {
    source, count: chart().events.length, lyricsNote, tempo, notes,
  }), true, { kind: mismatch ? 'action' : 'done' });
  if (!deferVideo) openedDocumentAudio();
  return saved;
}
function openedDocumentAudio(explicit, settle = true) {
  if ((hasAudio() || state.audioURL) && preferredVideo()) {
    state.notice = 'audioChoice';
    syncSource();
  } else openChartVideo(explicit);
  if (settle) { cover.settle(state.video); frame(true); }
}

/**
 * A tempo that came with a draft from Liveglow: kept like one typed in here, for the loaded audio
 * when its length fits the chart, else for the silent clock. Returns a sentence for the status line.
 */
function useHandedGrid(grid) {
  const fits = hasAudio() && Math.abs(duration() - chart().song.duration) <= 0.5;
  state.manualGrid = { bpm: grid.bpm, anchor: grid.anchor, audioName: fits ? state.audioName : '', duration: fits ? duration() : chart().song.duration };
  const typed = typedForThisAudio() ? S.gridFromBPM(grid.bpm, grid.anchor, duration()) : null;
  if (typed) setGrid(typed, () => handNote(typed));
  return t(typed ? 'editor.grid.handoffApplied' : 'editor.grid.handoffPending', {
    bpm: Math.round(grid.bpm * 100) / 100, anchor: grid.anchor.toFixed(3),
  });
}

// ---------------------------------------------------------------------------------------------
// Drafts handed over from Liveglow: `#draft=` in the address, or `#paste` and the clipboard.

const HANDOFF_REASONS = {
  payload: 'editor.draft.reason.payload',
  version: 'editor.draft.reason.version',
  tooLarge: 'editor.draft.reason.tooLarge',
  notJSON: 'editor.draft.reason.invalidJson',
  duplicateKey: 'editor.draft.reason.duplicateKey',
  unknownField: 'editor.draft.reason.unknownField',
  grid: 'editor.draft.reason.grid',
  source: 'editor.draft.reason.source',
};
const handoffReason = result => result.reason === 'chart'
  ? t('editor.draft.invalidChart', { issues: result.errors.slice(0, 2).map(issueText).join(' ') })
  : t(HANDOFF_REASONS[result.reason] || HANDOFF_REASONS.payload);

async function receiveDraftPayload(payload, deferVideo = false) {
  const request = openRequest;
  if (typeof DecompressionStream !== 'function') { status(statusWord('editor.status.draft.unsupported'), true); return false; }
  const result = await HO.decode(payload);
  if (request !== openRequest) return false;
  if (!result.ok) { status(statusWord('editor.status.draft.decodeFailed', { reason: handoffReason(result) }), true); return false; }
  if (!await openParsed(result, t('editor.draft.fromLiveglow'),
    { path: result.source?.path, sha256: result.source?.sha256, grid: result.grid, payload, deferVideo })) return false;
  handedOver();
  return true;
}
/** A draft brought over from Liveglow is brought to be made: a phone already watching turns to making. */
function handedOver() {
  showPhoneEmpty(false);
  if (phoneDevice() && root.dataset.mode !== 'edit') setMode(false);
}

/** Text pasted as a cheer file: the same checks as "导入应援…". Returns a message, or '' once it is open. */
async function receivePastedText(text) {
  // Each character is at least one byte, so text this long is over the limit without encoding it.
  const bytes = text.length > cheer.MAX_BYTES ? null : new TextEncoder().encode(text);
  if (!bytes || bytes.length > cheer.MAX_BYTES) return t('editor.paste.tooLarge');
  const result = cheer.parse(bytes, { sharedFile: false });
  if (!result.valid) return t('editor.paste.invalid', { issues: result.errors.slice(0, 2).map(issueText).join(' ') });
  if (failedPaste === text) {
    if (!flushPendingDraft()) return t('editor.drafts.failed');
  } else {
    const before = openRequest;
    if (!await openParsed(result, t('editor.paste.source'), { keepDialog: $('paste-dialog') })) {
      if (openRequest !== before) failedPaste = text;
      return t('editor.drafts.failed');
    }
  }
  failedPaste = null;
  handedOver();
  return '';
}

function openPasteDialog() {
  $('paste-text').value = '';
  $('paste-result').textContent = '';
  $('paste-dialog').showModal();
  focusField($('paste-text'));
}

async function loadPasted(text) {
  if (!text.trim()) { $('paste-result').textContent = t('editor.paste.empty'); return; }
  const message = await receivePastedText(text);
  if (message) {
    $('paste-result').textContent = message;
    return;
  }
  $('paste-dialog').close();
}

/** Whether a draft was brought over (`#draft=` opened) or is being (`#paste`: its dialog is open). */
async function receiveHash(found, deferVideo = false) {
  if (!found) return false;
  if (found.kind === 'draft') return receiveDraftPayload(found.payload, deferVideo);
  if (location.hash === '#paste') history.replaceState(null, '', location.pathname + location.search);
  openPasteDialog();
  return true;
}

/** Insert a timing note in the current language only when its words are available. */
async function fillShareNote(setNote) {
  const key = state.watched ? 'editor.share.watchedNote' : 'editor.share.unheardNote';
  const input = $('share-note');
  const note = fileWord(key);
  if (note === null) return false;
  input.value = note;
  setNote(note);
  input.focus();
  return true;
}

function fileName(song, suffix = '') {
  const base = P.folderName([song.artist, song.title].filter(Boolean).join(' - ') || fileWord('editor.share.defaultFileName') || 'cheer');
  return `${base}${suffix}.cheer.json`;
}

/** A cheer made here without ever being checked against the recording, and not yet saying so in its note. */
const unheard = () => !state.heard && chart().events.length > 0 && !(chart().credits.note || '').trim();

function saveLocal() {
  // A file the reader would refuse to open (over 512 KB) is not written; the draft here stays.
  const saved = E.localSave(chart());
  if (saved.text === null) { status(statusWord('editor.status.file.saveFailed', { issues: saved.errors.map(issueText).join(' ') }), true); return; }
  download(fileName(chart().song), saved.text);
  markExported();
  if (saved.errors.length) { status(statusWord('editor.status.file.savedWithIssues', { issues: saved.errors.slice(0, 2).map(issueText).join(' ') }), true, { kind: 'done' }); return; }
  status(statusWord('editor.status.file.saved'), true, { brief: true });
}

// CheerEditor replaces its immutable chart on edits. A completed copy is usable only while
// that snapshot and its dialog are still current, including when an earlier write finishes late.
let draftSnapshot = null;
let draftAttempt = 0;
let draftCopyPending = false;
function resetDraftLink() {
  draftAttempt++;
  draftSnapshot = null;
  const link = $('draft-launch');
  link.hidden = true;
  link.removeAttribute('href');
  $('draft-result').textContent = '';
  $('draft-copy').disabled = draftCopyPending;
}

/**
 * What goes with a draft to Liveglow besides the file: a tempo tapped or typed in (not one analysed
 * here, nor the stand-in guessed from word tapping) and the community file.
 */
function handoffExtras() {
  // With audio loaded, its tempo is the chart's only when the recording is this chart's length.
  const hand = handMade(state.grid);
  const sameRecording = !hasAudio() || Math.abs(duration() - chart().song.duration) <= 0.5;
  const grid = hand && sameRecording && duration() > 0
    ? { bpm: Math.round(hand.bpm * 1e6) / 1e6, anchor: Math.round(barLineInside(hand) * 1e6) / 1e6 } : null;
  const source = state.sourcePath && state.sourceSha256 ? { path: state.sourcePath, sha256: state.sourceSha256 } : null;
  return { grid, source };
}

async function openDraftInLiveglow() {
  if (draftCopyPending) return;
  resetDraftLink();
  const attempt = draftAttempt, snapshot = chart();
  draftSnapshot = snapshot;
  draftCopyPending = true;
  $('draft-copy').disabled = true;
  const current = () => attempt === draftAttempt && snapshot === chart() && $('draft-dialog').open;
  try {
    const extras = handoffExtras();
    const result = await E.copyLocalDraft(snapshot, text => navigator.clipboard.writeText(text), extras);
    if (!current()) return;
    if (result.errors) {
      $('draft-result').textContent = t('editor.draft.fixChart', { issues: result.errors.slice(0, 2).map(issueText).join(' ') });
      return;
    }
    const link = $('draft-launch');
    link.href = result.url;
    link.hidden = false;
    const dropped = extras.source && !result.url.includes('&path=');
    $('draft-result').textContent = t(dropped ? 'editor.draft.copiedWithoutSource' : 'editor.draft.copied');
    link.click();
  } catch {
    if (current()) $('draft-result').textContent = t('editor.draft.copyFailed');
  } finally {
    draftCopyPending = false;
    $('draft-copy').disabled = false;
  }
}

let shareInitialCredits = null;
let shareEditsPending = false;
const publishedShare = () => !!(chart().submittedBy || state.sourcePath);

function shareChoice() {
  if (!$('share-repost').checked) {
    const referenceLinks = $('share-citations').value.split(/\r?\n/).map(link => link.trim()).filter(Boolean);
    return { kind: 'selfMade', referenceLinks };
  }
  const consent = document.querySelector('input[name="consent"]:checked').value;
  const link = $('share-link').value.trim();
  return { kind: 'referenced', link: link || undefined, consented: consent === 'yes' };
}

/**
 * Where "投稿" goes: the community file this chart was opened from, while its song still belongs
 * in that file's folder and the visitor chose to edit it; otherwise a new file.
 */
function shareTarget(prepared) {
  const path = state.sourcePath;
  const sameFolder = path && P.nameKey(path.split('/').slice(0, 3).join('/')) === P.nameKey(P.expectedFolder(prepared.song));
  $('share-target').hidden = !sameFolder;
  const edit = sameFolder && document.querySelector('input[name="target"]:checked').value === 'edit';
  return edit ? path : null;
}

function renderShare() {
  $('share-unheard').hidden = !unheard();
  $('share-unheard-text').textContent = t(state.watched ? 'editor.share.watchedHint' : 'editor.share.unheardHint');
  const choice = shareChoice();
  $('share-referenced').hidden = choice.kind !== 'referenced';
  $('share-citations-row').hidden = choice.kind === 'referenced';
  const author = $('share-author').value.trim();
  const published = publishedShare();
  const current = chart();
  // Use the original author/source records while editing. A temporary radio selection must
  // not discard a licence, title or co-author before the maker finishes the form.
  const credits = { ...(shareInitialCredits || current.credits), note: current.credits.note };
  if (choice.kind === 'referenced') credits.references = current.credits.references;
  const basis = { ...current, credits };
  const prepared = published ? current : E.prepareForSharing(basis, author, choice);
  const { outcome, issues } = E.reviewForSharing(prepared, lyricTexts());
  renderShareVideos(issues);
  let message = '', mode = null;
  if (outcome.kind === 'blocked') {
    const issues = outcome.issues.slice(0, 3).map(found => {
      const { where, sentence, detail } = issueParts(found, prepared);
      if (where && detail) return t('editor.share.issueAtDetailed', { where, sentence, detail });
      if (where) return t('editor.share.issueAt', { where, sentence });
      return detail ? t('editor.share.issueDetailed', { sentence, detail }) : sentence;
    }).join(' ');
    const count = outcome.issues.length - 3;
    message = count > 0 ? t('editor.share.blockedMore', { issues, count }) : t('editor.share.blocked', { issues });
  } else if (outcome.kind === 'noteOnly') { message = t('editor.share.noteOnly'); mode = 'note'; }
  else if (outcome.kind === 'file' || outcome.kind === 'unchecked') {
    mode = 'file';
    message = published ? t('editor.share.published')
      : choice.kind === 'referenced'
      ? t('editor.share.referenced')
      : prepared.credits.license ? t('editor.share.withLicense', { license: prepared.credits.license }) : t('editor.share.defaultLicense');
  }
  if ($('share-outcome').textContent !== message) $('share-outcome').textContent = message;
  $('share-dialog').classList.toggle('source-note-only', mode === 'note');
  $('share-download').textContent = t(mode === 'note' ? 'editor.share.downloadNote' : 'editor.share.downloadFile');
  $('share-download').disabled = !mode;
  $('share-submit').disabled = mode !== 'file';
  const editing = shareTarget(prepared);
  $('share-github').disabled = mode !== 'file';
  $('share-submit').textContent = t(editing ? 'editor.share.submitEdit' : 'editor.share.submit');
  return { prepared, outcome, mode, author, editing };
}

function storeShareEdits() {
  if (!shareEditsPending || publishedShare()) return true;
  const before = chart();
  const { prepared } = renderShare();
  if (!E.saveShareCredits(state.ed, prepared)) return false;
  shareEditsPending = false;
  if (before !== chart()) changed({ panel: false });
  return true;
}

// The submission service checks lyrics itself. Direct exports have no such check.
function standaloneShareText(prepared, outcome) {
  if (outcome.kind === 'unchecked') return confirm(t('editor.share.confirmExport')) ? E.serialize(prepared) : null;
  return outcome.text;
}

async function submitShareOnGitHub() {
  const token = openRequest;
  const { prepared, outcome, mode, author, editing } = renderShare();
  if (mode !== 'file') return;
  const content = standaloneShareText(prepared, outcome);
  if (content === null) return;
  if (editing) {
    // GitHub's edit page cannot be prefilled, so the new text goes to the clipboard (or a download).
    let copied = false;
    try { await navigator.clipboard.writeText(content); copied = true; } catch { download(fileName(prepared.song, (fileWord('editor.share.fileSuffix') ?? '')), content); }
    if (token !== openRequest) return;
    window.open(`${REPO}/edit/main/${editing.split('/').map(encodeURIComponent).join('/')}`, '_blank', 'noopener');
    markExported();
    status(statusWord(copied ? 'editor.status.share.editCopied' : 'editor.status.share.editDownloaded'), true, { kind: copied ? 'action' : 'done' });
    $('share-dialog').close();
    return;
  }
  const folder = P.expectedFolder(prepared.song);
  const name = `${folder}/${P.folderName(author) || fileWord('editor.share.defaultFileName') || 'cheer'}.cheer.json`;
  const base = `${REPO}/new/main?filename=${encodeURIComponent(name)}`;
  const full = `${base}&value=${encodeURIComponent(content)}`;
  markExported();
  if (full.length <= 7500) {
    window.open(full, '_blank', 'noopener');
    status(statusWord('editor.status.share.newFile'), true, { kind: 'done' });
  } else {
    let copied = false;
    try { await navigator.clipboard.writeText(content); copied = true; } catch { download(fileName(prepared.song, (fileWord('editor.share.fileSuffix') ?? '')), content); }
    if (token !== openRequest) return;
    window.open(base, '_blank', 'noopener');
    status(statusWord(copied ? 'editor.status.share.largeCopied' : 'editor.status.share.largeDownloaded'), true);
  }
  $('share-dialog').close();
}

// ---------------------------------------------------------------------------------------------
// 逐词跟拍 (word-by-word tapping), as in Liveglow's editor: on the selected MIX or call, playback
// starts a beat before the lyric line ahead of it; each Space (or a tap on "记下一个词") is the
// start of the next word; the first press is the new start. The presses are written as one undo
// step (lib/editor.js `applyWordTaps`). T or the button ends it early, Esc cancels.

// Set by a pointer press of "记下这个词", so the click after it is not counted again.
let pointerPressed = false;

const wordTapEvent = () => (state.selected !== null ? chart().events[state.selected] : null);

function startWordTap() {
  if (state.wordTap || root.dataset.mode === 'watch') return;
  const index = state.selected;
  const event = wordTapEvent();
  if (!E.wordTappable(event)) {
    status(statusWord(root.dataset.phone ? 'editor.status.words.selectPhone' : 'editor.status.words.selectDesktop'), true);
    return;
  }
  if (!transport.ready) { status(statusWord('editor.status.words.needDuration'), true); return; }
  // Hand sync follows a player elsewhere: the clock cannot be moved back for the run-up.
  const hand = manual();
  if (hand && hand.phase !== 'running') { status(statusWord('editor.status.words.needPlayback'), true); return; }
  dropHeld(t('editor.status.recording.cancelled'), 'done');
  pointerPressed = false;
  // Tempo taps left unfinished are dropped, so a later T does not finish them by surprise.
  state.taps = null;
  syncTapButton();
  const expectedStart = playbackTime(event.start);
  const lyricSpans = spans();
  // Where focus was (the dock's button, "这一条", or the page for T): it goes back there afterwards.
  const origin = document.activeElement;
  const segment = root.dataset.phSeg;
  if (segment) phoneSeg('sticks');
  state.wordTap = { index, words: cheer.words(event.text).length, presses: [], grid: state.grid, spans: lyricSpans, expectedStart,
    segment, origin: origin && origin !== document.body ? origin : null, originFocus: origin && origin.dataset ? origin.dataset.focus || null : null };
  // 其他应援的起点也算进起播参照，前奏里连续的 MIX 也能先听到上一句。
  const cueStarts = chart().events.filter((other, at) => at !== index).map(other => playbackTime(other.start));
  if (!hand) seek(E.wordTapLeadIn(expectedStart, lyricSpans, state.grid, cueStarts));
  if (transport.paused) transport.play().catch(() => status(statusWord('editor.status.playback.blocked'), true));
  status(statusWord(root.dataset.phone ? 'editor.status.words.tapPhone' : 'editor.status.words.tapDesktop'), true);
  renderWordTap(true);
  revealWordTap();
}

/**
 * The prompt comes to the maker, as Liveglow's overlay does: focus on "记下这个词", and where the page
 * scrolls (a narrow or short window) the page moves just enough to show it whole, clear of the player
 * stuck at the top. Nothing moves when it is already in view.
 */
function revealWordTap() {
  const box = $('word-tap-prompt');
  if (box.hidden) return;
  $('word-tap-next').focus({ preventScroll: true });
  if (root.dataset.phSeg) return;
  const rect = box.getBoundingClientRect();
  const video = $('video-panel');
  const stuck = root.dataset.layout !== 'bench' && !video.hidden ? Math.max(0, video.getBoundingClientRect().bottom) : 0;
  const margin = 12;
  let by = 0;
  if (rect.bottom > window.innerHeight - margin) by = rect.bottom - (window.innerHeight - margin);
  if (rect.top - by < stuck + margin) by = rect.top - (stuck + margin);
  if (Math.abs(by) >= 1) window.scrollBy({ top: by, behavior: reducedMotion() ? 'auto' : 'smooth' });
}

function pressWord() {
  const tap = state.wordTap;
  if (!tap) return;
  tap.presses.push(position());
  if (tap.presses.length >= tap.words) finishWordTap();
  else renderWordTap(true);
}

function finishWordTap() {
  const tap = state.wordTap;
  if (!tap) return;
  state.wordTap = null;
  returnFocus(tap);
  renderWordTap(true);
  if (!tap.presses.length) { status(statusWord(root.dataset.phone ? 'editor.status.words.emptyPhone' : 'editor.status.words.emptyDesktop'), true); return; }
  // Its kind or words changed meanwhile in "这一条": the presses no longer fit it.
  const now = chart().events[tap.index];
  if (!E.wordTappable(now) || cheer.words(now.text).length !== tap.words) { status(statusWord('editor.status.words.eventChanged'), true); return; }
  const result = state.ed.applyWordTaps(tap.index, tap.presses, tap.grid, tap.spans);
  if (!result) { status(statusWord('editor.status.words.failed'), true); return; }
  // Presses on the beat are also a tempo: kept for a song with no beat yet, as Liveglow does.
  if (result.gridFromPresses && !state.grid && result.grid) {
    const guessed = S.makeGrid(result.grid.beat, result.grid.anchor, 'words');
    setGrid(guessed, () => handNote(guessed));
  }
  state.selected = tap.index;
  state.fresh = tap.index;
  // Words left off the beat or filled in are worth a look: that summary stays.
  status(statusWord('editor.status.words.saved', { summary: result.summary }), true, { brief: !(result.unsnapped > 0 || result.filled > 0), kind: 'done' });
  changed();
}

/** Esc, or anything that takes the event away (undo, a new chart, watching): the event stays as it was. */
function cancelWordTap(reason = t('editor.status.words.cancelled'), kind = 'done') {
  const tap = state.wordTap;
  if (!tap) return;
  state.wordTap = null;
  returnFocus(tap);
  renderWordTap(true);
  if (reason) status(reason, true, { kind });
}

/**
 * Focus inside the prompt, which is about to hide, goes back where it was when tapping began: the same
 * control (or the one rebuilt in its place in "这一条"), the page itself after T, else the dock's button.
 */
function returnFocus(tap) {
  const inPrompt = $('word-tap-prompt').contains(document.activeElement);
  if (inPrompt && root.dataset.phSeg) $('word-tap-prompt').hidden = true;
  if (root.dataset.phSeg === 'sticks' && tap.segment && tap.segment !== 'sticks') phoneSeg(tap.segment);
  if (!inPrompt) return;
  const rebuilt = tap.originFocus ? document.querySelector(`#selected-panel [data-focus="${CSS.escape(tap.originFocus)}"]`) : null;
  // A lyric row or cheer tag is rebuilt by the edit that follows and has no key to find it again.
  const kept = tap.origin && tap.origin.isConnected && !tap.origin.closest('#timeline') ? tap.origin : null;
  const back = kept || rebuilt;
  if (back && back.getClientRects().length) back.focus({ preventScroll: true });
  else if (!tap.origin && !tap.originFocus) document.activeElement.blur();
  else $('word-tap').focus({ preventScroll: true });
}

// The prompt over the dock: the whole MIX in large type, the word to press bright, the pressed
// ones dim; before the first word, "准备 2 · 1" over the two beats where it was expected.
let wordTapKey = '';
function renderWordTap(force = false) {
  const box = $('word-tap-prompt');
  const tap = state.wordTap;
  const button = $('word-tap');
  $('open-share').classList.toggle('primary', !tap);
  if (!tap) {
    box.hidden = true;
    wordTapKey = '';
    button.replaceChildren(h('span', {}, t('editor.wordTap.title')), h('span', { class: 'k' }, 'T'));
    button.setAttribute('aria-pressed', 'false');
    syncWordTapButton();
    return;
  }
  const prompt = E.wordTapPrompt(tap.presses.length, tap.words, position(), tap.expectedStart, tap.grid ? tap.grid.beat : 0.6);
  const key = JSON.stringify([prompt, tap.presses.length, state.display, !!root.dataset.phone]);
  if (!force && key === wordTapKey) return;
  wordTapKey = key;
  box.hidden = false;
  button.replaceChildren(h('span', {}, t('editor.wordTap.progress', { count: tap.presses.length, total: tap.words })), h('span', { class: 'k' }, 'T'));
  button.setAttribute('aria-pressed', 'true');
  syncWordTapButton();
  const view = E.wordTapWords(chart(), tap.index, state.library) || { words: [], kana: [], romaji: [] };
  const next = prompt.kind === 'next' ? prompt.index : prompt.kind === 'done' ? tap.words : (tap.presses.length ? tap.words : null);
  let line = t('editor.wordTap.done');
  if (prompt.kind === 'waiting') line = t(root.dataset.phone ? 'editor.wordTap.waitPhone' : 'editor.wordTap.waitDesktop');
  if (prompt.kind === 'countdown') line = t('editor.wordTap.countdown', { count: prompt.value });
  if (prompt.kind === 'next') {
    line = t(root.dataset.phone ? 'editor.wordTap.nextPhone' : 'editor.wordTap.nextDesktop', { count: tap.presses.length, total: tap.words });
  }
  // Screen readers hear the word to press with the count; the large words are for the eyes.
  $('word-tap-line').replaceChildren(line, prompt.kind === 'next' && view.words[prompt.index] ? h('span', { class: 'visually-hidden' }, t('editor.wordTap.spokenWord', { word: view.words[prompt.index] })) : '');
  $('word-tap-line').classList.toggle('count', prompt.kind === 'countdown');
  const show = state.display;
  const words = clear($('word-tap-words'));
  view.words.forEach((word, i) => {
    const column = V.rubyColumn(word, view.kana[i], view.romaji[i], show);
    words.append(h('span', { class: next === null ? 'w' : i === next ? 'w on' : i < next ? 'w past' : 'w' },
      h('span', { class: 'orig', lang: 'ja' }, column.segments.map(segment => (segment.ruby ? h('ruby', {}, segment.base, h('rt', {}, segment.ruby)) : segment.base))),
      column.romaji ? h('span', { class: 'romaji', lang: 'ja-Latn' }, column.romaji) : null));
  });
  if (root.dataset.phSeg && next !== null && words.children[next]) {
    const active = words.children[next].getBoundingClientRect();
    const viewport = words.getBoundingClientRect();
    if (active.bottom > viewport.bottom) words.scrollTop += active.bottom - viewport.bottom;
    else if (active.top < viewport.top) words.scrollTop -= viewport.top - active.top;
  }
}

function syncWordTapButton() {
  const button = $('word-tap');
  const tapping = !!state.wordTap;
  const ready = tapping || (root.dataset.mode !== 'watch' && E.wordTappable(wordTapEvent()));
  button.setAttribute('aria-disabled', String(!ready));
  if (tapping) button.title = t(root.dataset.phone ? 'editor.wordTap.saveEarly' : 'editor.wordTap.saveEarlyWithKey');
  else if (ready) button.title = t(root.dataset.phone ? 'editor.wordTap.markPhoneTitle' : 'editor.wordTap.markWithKeyTitle');
  else button.title = t('editor.wordTap.selectEvent');
}

/** 更多 → every MIX fitted to its lyric gap, earliest first; tapped ones keep their start and words. */
function fitAllMix() {
  $('more-dialog').close();
  const lyricSpans = spans();
  if (!lyricSpans.length) { status(statusWord('editor.status.mix.needLyricGap'), true); return; }
  if (!chart().events.some(event => event.kind === 'mix')) { status(statusWord('editor.status.mix.none'), true); return; }
  cancelWordTap(null);
  const moved = state.ed.fitAllMixToLyricGaps(lyricSpans, state.grid);
  if (!moved) { status(statusWord('editor.status.mix.allUnchanged'), true); return; }
  status(statusWord('editor.status.mix.allAligned'), true, { brief: true });
  changed();
}

// ---------------------------------------------------------------------------------------------
// Tap tempo and reaction calibration.

function syncTapButton() {
  $('tap-tempo').textContent = state.taps && state.taps.length ? t('editor.beat.tapProgress', { count: state.taps.length }) : t('editor.beat.tapTempo');
}

function tapTempo() {
  const playing = transport.ready && !transport.paused;
  // With audio the taps go with the music, so they need it playing; only the silent clock counts taps on their own.
  if (!playing && (hasAudio() || transport.kind === 'video')) {
    state.taps = null;
    syncTapButton();
    status(statusWord(root.dataset.phone ? 'editor.status.beat.playAndTapPhone' : 'editor.status.beat.playAndTapDesktop'), true);
    return;
  }
  if (!playing && !(duration() > 0)) { status(statusWord('editor.status.beat.needDurationToTap'), true); return; }
  // Without playback the taps are timed on the wall clock: they give the tempo, not where a bar starts.
  const now = performance.now() / 1000;
  if (state.taps && (state.wallTaps === playing || (!playing && now - state.taps[state.taps.length - 1] > 3))) state.taps = null;
  state.taps = state.taps || [];
  state.wallTaps = !playing;
  // Taps along with playback land late by the listener's reaction time, as the sticks do.
  state.taps.push(playing ? position() - state.ed.compensation : now);
  state.tapsAt = now;
  if (state.taps.length < 8) {
    syncTapButton();
    if (playing) status(statusWord('editor.status.beat.tapProgress', { count: state.taps.length }), true);
    else status(statusWord(root.dataset.phone ? 'editor.status.beat.silentTapsPhone' : 'editor.status.beat.silentTapsDesktop', { count: state.taps.length }), true);
    return;
  }
  const found = S.gridFromTaps(state.taps);
  state.taps = null;
  syncTapButton();
  if (!found) { status(statusWord('editor.status.beat.unsteady'), true); return; }
  if (playing) {
    // The taps replace a grid typed in for this recording.
    if (typedForThisAudio()) rememberManualGrid(null);
    setGrid(found, () => t('editor.beat.tapped', { bpm: Math.round(found.bpm) }));
    status(statusWord('editor.status.beat.tapsAligned', { bpm: Math.round(found.bpm) }), true, { brief: true });
    return;
  }
  const first = lyricLines()[0];
  const grid = S.gridFromBPM(Math.round(found.bpm * 10) / 10, first ? Math.min(first.start, duration()) : 0, duration());
  if (!grid) { status(statusWord('editor.status.beat.unsteady'), true); return; }
  rememberManualGrid(grid);
  setGrid(grid, () => t('editor.beat.tapped', { bpm: bpmText(grid) }));
  status(statusWord(first ? 'editor.status.beat.tappedFirstLine' : 'editor.status.beat.tappedZero', { bpm: bpmText(grid) }), true, { kind: 'done' });
}

async function calibrate() {
  const token = openRequest;
  const Context = window.AudioContext || window.webkitAudioContext;
  const context = new Context();
  const beat = 0.6, count = 8, startAt = context.currentTime + 0.8;
  const pulses = [];
  for (let i = 0; i < count; i++) {
    const at = startAt + i * beat;
    pulses.push(at);
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.frequency.value = i % 4 === 0 ? 1320 : 880;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.4, at + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.08);
    osc.connect(gain).connect(context.destination);
    osc.start(at);
    osc.stop(at + 0.1);
  }
  const taps = [];
  const button = $('calibrate');
  const note = $('calibrate-result');
  state.calibrating = true;
  const label = button.textContent;
  button.textContent = t('editor.calibrate.press');
  note.textContent = t(root.dataset.phone ? 'editor.calibrate.phoneHint' : 'editor.calibrate.desktopHint', { count });
  const onTap = event => { if (event.type === 'keydown' && event.key !== ' ') return; event.preventDefault(); taps.push(context.currentTime); };
  window.addEventListener('keydown', onTap, true);
  button.addEventListener('pointerdown', onTap);
  await new Promise(resolve => setTimeout(resolve, (0.8 + count * beat + 0.6) * 1000));
  window.removeEventListener('keydown', onTap, true);
  button.removeEventListener('pointerdown', onTap);
  context.close();
  state.calibrating = false;
  button.textContent = label;
  if (token !== openRequest) return;
  const reaction = E.calibrationReaction(taps, pulses);
  if (reaction === null || reaction === undefined) { note.textContent = t('editor.calibrate.retry'); return; }
  state.ed.compensation = E.clampedCompensation(reaction);
  $('compensation').value = String(Math.round(state.ed.compensation * 1000) / 1000);
  note.textContent = t('editor.calibrate.result', { count: Math.round(reaction * 1000) });
  saveDraft();
}

// ---------------------------------------------------------------------------------------------
// Keyboard: only while focus is not in a text field or dialog (shortcuts never steal typing).
// Space and Delete act on the editor only from the page itself, a timeline row or a cheer tag, so
// buttons, checkboxes and other controls keep their own keys.

const editorSurface = target => target === document.body || target === document.documentElement || !!target.closest('.row, .tag, .timeline');

// While word tapping, Space (each word), T (end) and Esc (cancel) are caught before anything
// else, wherever focus is outside a text field, so a focused button is not pressed instead.
window.addEventListener('keydown', event => {
  if (!state.wordTap || typingTarget(event.target) || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.code === 'Space') { event.preventDefault(); event.stopPropagation(); swallowSpaceUp = true; if (!event.repeat) pressWord(); }
  else if (event.code === 'KeyT') { event.preventDefault(); event.stopPropagation(); if (!event.repeat) finishWordTap(); }
  else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelWordTap(); }
}, true);
// The keyup of the press that ended the tapping comes after it ended: it must not press the button it lands on.
let swallowSpaceUp = false;
window.addEventListener('keyup', event => {
  if (event.code === 'Space' && swallowSpaceUp) { swallowSpaceUp = false; event.preventDefault(); event.stopPropagation(); }
}, true);

window.addEventListener('keydown', event => {
  if (!state.ed || typingTarget(event.target) || event.altKey) return;
  const mod = event.metaKey || event.ctrlKey;
  const watching = root.dataset.mode === 'watch';
  if (mod && event.code === 'KeyZ') { if (watching) return; event.preventDefault(); if (event.shiftKey) redo(); else undo(); return; }
  if (mod) return;
  const { key, code } = event;
  if (code === 'Space') { if (editorSurface(event.target)) { event.preventDefault(); togglePlay(); } return; }
  if (key === 'ArrowLeft' || key === 'ArrowRight') { if (event.target.closest('input, select')) return; event.preventDefault(); seek(position() + (key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1 : 5)); return; }
  if (key === 'Escape') {
    if (state.held.size) { dropHeld(t('editor.status.recording.cancelled'), 'done'); return; }
    state.selected = null; renderTimeline(); renderSelected(); return;
  }
  if (watching) return;
  if ((key === 'Delete' || key === 'Backspace') && state.selected !== null && editorSurface(event.target)) {
    event.preventDefault(); cancelWordTap(null); state.ed.removeEvent(state.selected); state.selected = null; status(statusWord('editor.status.event.deleted'), true, { brief: true }); changed(); return;
  }
  if (code === 'KeyT' && !event.repeat) {
    event.preventDefault();
    // Tempo taps count as under way only while they keep coming (the last one under 3 s ago).
    const tempoTapping = !!(state.taps && state.taps.length) && performance.now() / 1000 - (state.tapsAt || 0) <= 3;
    const action = E.tKeyAction({ wordTapping: !!state.wordTap, tempoTapping, selected: wordTapEvent() });
    if (action === 'start') startWordTap(); else if (action === 'finish') finishWordTap(); else tapTempo();
    return;
  }
  // [ and ] choose the current member; P records for them (members past the tenth have no digit).
  if (code === 'BracketLeft' || code === 'BracketRight') { event.preventDefault(); if (!event.repeat) cycleMember(code === 'BracketLeft' ? -1 : 1); return; }
  if (code === 'KeyP') {
    event.preventDefault();
    if (event.repeat) return;
    const current = currentStick();
    if (current) press(current, { code });
    else if (chart().members.length) status(statusWord(root.dataset.phone ? 'editor.status.member.selectPhone' : 'editor.status.member.selectDesktop'), true);
    else status(statusWord('editor.status.member.addFirst'), true);
    return;
  }
  const stick = stickForCode(code);
  if (stick) { event.preventDefault(); if (!event.repeat) press(stick, { code }); }
});

// A hold ends on the keyup of the same physical key, wherever focus has moved meanwhile.
window.addEventListener('keyup', event => {
  if (!state.ed) return;
  for (const held of [...state.held.values()]) {
    if (held.code === event.code) { event.preventDefault(); release(held.stick); }
  }
});
window.addEventListener('blur', () => dropHeld(t('editor.status.recording.windowBlurred')));
document.addEventListener('visibilitychange', () => { if (document.hidden) { dropHeld(t('editor.status.recording.pageHidden')); flushPendingDraft(); } });

function stickForCode(code) {
  return stickKeys().find(stick => stick.codes.includes(code)) || null;
}

/** The current member's penlight, or null when no member is current. */
function currentStick() {
  return state.member ? stickKeys().find(stick => stick.id === 'member:' + state.member) || null : null;
}

/** Makes the next or previous member current and says who, with the key that records for them. */
function cycleMember(step) {
  if (!chart().members.length) { status(statusWord('editor.status.member.addFirst'), true); return; }
  memberSelectionId = null;
  if (state.member) state.ed.selectMember(state.member);
  state.member = state.ed.cycleMember(step);
  saveDraft();
  renderMembers();
  const index = chart().members.findIndex(member => member.id === state.member);
  const hint = E.memberHint(index);
  const key = root.dataset.phone ? 'editor.status.member.currentPhone'
    : hint ? 'editor.status.member.currentShortcut' : 'editor.status.member.currentDesktop';
  status(statusWord(key, { name: chart().members[index].name, hint }), true, { brief: true });
}

function undo() { if (state.ed.canUndo) { cancelWordTap(null); state.ed.undo(); state.selected = null; status(statusWord('editor.status.history.undone'), true, { brief: true }); changed(); } }
function redo() { if (state.ed.canRedo) { cancelWordTap(null); state.ed.redo(); state.selected = null; status(statusWord('editor.status.history.redone'), true, { brief: true }); changed(); } }

// ---------------------------------------------------------------------------------------------
// Rendering everything that depends on the chart.

function renderAll({ panel = true } = {}) {
  if (!state.ed) return;
  syncSongFields();
  renderMembers();
  renderSticks();
  renderTimeline();
  if (panel) renderSelected();
  renderIssues();
  renderLibrary();
  $('undo').disabled = !state.ed.canUndo;
  $('redo').disabled = !state.ed.canRedo;
  renderFileVideoRow();
  renderVideoChoices();
  syncShareLink();
}

// ---------------------------------------------------------------------------------------------
// Recompute language-dependent presentation. The document, player, history and input
// nodes keep their identities. The selected event may have an unfinished IME edit.
document.addEventListener('cb-locale-change', () => {
  syncPhone(true);
  if (!state.ed) return;
  sourceKey = libraryKey = bandKey = wordTapKey = '';
  syncSongSummary();
  refreshStickWords();
  syncPhoneFold();
  $('sticks-toggle').textContent = t(sticksOpen() ? 'editor.sticks.collapse' : 'editor.sticks.expand');
  renderWordTap(true);
  syncTapButton();
  for (const [id, render] of [['selected-editor', renderSelected], ['members', renderMembers],
    ['mix-library', renderLibrary], ['timeline', renderTimeline], ['issues', renderIssues]]) {
    const live = $(id), translated = live.cloneNode(false);
    render(translated);
    refreshLabels(live, translated);
  }
  cover.refreshWords();
  refreshStatus();
  syncDraftSource();
  showDraftError(draftError);
  refreshDraftList();
  renderVideo();
  syncSource();
  // Words that scripts wrote over the page's own are said again in the new language.
  syncSuggestLabel();
  $('grid-status').textContent = state.gridNote();
  syncMetronomeTitle();
  syncGroupPreset();
  syncPlayLabel();
  syncTiming();
  for (const row of shareVideoRows) row.relabel();
  if ($('share-dialog').open) renderShare();
  // Paused, no frame is due: the band is drawn once more.
  frame(true, { reposition: false });
});

// Wiring.

function wire() {
  $('sticks').addEventListener('contextmenu', event => {
    if (root.dataset.phone && event.target.closest('.stick')) event.preventDefault();
  });
  // YouTube's terms: nothing is drawn over its player. While any dialog is open the video is paused
  // and its frame is hidden, so the dialog and its backdrop cover no player.
  const watcher = new MutationObserver(syncModal);
  for (const dialog of document.querySelectorAll('dialog')) watcher.observe(dialog, { attributes: true, attributeFilter: ['open'] });
  $('pick-audio').addEventListener('click', pickAudio);
  $('audio-file').addEventListener('change', e => { loadAudio(e.target.files[0]); e.target.value = ''; });
  $('play').addEventListener('click', togglePlay);
  $('seek').addEventListener('input', e => { seek(Number(e.target.value)); seekFill(); });
  $('rate-menu').addEventListener('click', event => {
    const choice = event.target.closest('button');
    if (!choice) return;
    showRate(choice.value);
    transport.setRate(Number(choice.value));
    click.reset();
    $('rate').focus();
  });
  $('undo').addEventListener('click', undo);
  $('redo').addEventListener('click', redo);
  $('suggest').addEventListener('click', computeSuggestions);
  $('grid-double').addEventListener('click', () => adjustGrid('double'));
  $('grid-half').addEventListener('click', () => adjustGrid('half'));
  $('grid-shift').addEventListener('click', () => adjustGrid('shift'));
  $('grid-set').addEventListener('click', openGridDialog);
  $('grid-here').addEventListener('click', gridAnchorHere);
  $('grid-auto').addEventListener('click', restoreAutoGrid);
  $('grid-dialog').addEventListener('close', () => { if ($('grid-dialog').returnValue === 'apply') applyGridDialog(); });
  $('save-local').addEventListener('click', saveLocal);
  wireModeSwitch();
  $('source-silent').addEventListener('click', () => dropAudio());
  $('notice-audio').addEventListener('click', pickAudio);
  $('notice-video').addEventListener('click', openVideoDialog);
  $('notice-external').addEventListener('click', startExternal);
  $('open-video').addEventListener('click', openVideoDialog);
  $('video-restart').addEventListener('click', changeBilibiliStart);
  $('video-link').addEventListener('input', typedVideoLink);
  $('video-link').addEventListener('change', () => renderVideoDialog());
  $('video-link').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); loadFromDialog(); } });
  $('video-load').addEventListener('click', loadFromDialog);
  $('video-external').addEventListener('click', () => { $('video-dialog').close('external'); startExternal(); });
  $('line-prev').addEventListener('click', () => stepLine(-1));
  $('line-next').addEventListener('click', () => stepLine(1));
  $('line-loop').addEventListener('click', toggleLoop);
  $('phone-edit').addEventListener('click', () => { chosenMode.set('edit'); setMode(false); });
  $('phone-watch').addEventListener('click', () => { chosenMode.set('watch'); setMode(true); });
  $('phone-share').addEventListener('click', () => $('open-share').click());
  $('phone-suggest').addEventListener('click', () => $('suggest').click());
  $('phone-timing').addEventListener('click', () => $('timing-toggle').click());
  $('phone-lyrics-load').addEventListener('click', () => $('open-lyrics').click());
  $('phone-empty-make').addEventListener('click', () => { chosenMode.set('edit'); showPhoneEmpty(false); $('welcome').querySelector('button')?.focus(); });
  $('video-write').addEventListener('click', writeVideo);
  $('share-video-attach').addEventListener('click', () => {
    writeVideo();
    $('share-author').focus();
  });
  $('share-video-skip').addEventListener('click', () => {
    state.skippedShareVideos.add($('share-video-prompt').dataset.key);
    $('share-video-prompt').hidden = true;
    $('share-author').focus();
  });
  $('video-unwrite').addEventListener('click', () => { if (state.video && state.video.link) removeFileVideos(entry => VD.sameVideo(entry, state.video.link)); });
  $('video-close').addEventListener('click', () => closeVideo());
  $('video-unsync').addEventListener('click', () => { const video = state.video; if (video) bilibiliLost(video, 'editor.status.video.bilibiliManual', 'done'); });
  setupBilibiliEgg($);
  $('video-change').addEventListener('click', openVideoDialog);
  $('video-retry').addEventListener('click', () => { const failed = state.video; if (failed && failed.link) cover.again(() => loadVideo(failed.link, failed.again || {})); });
  $('video-to-external').addEventListener('click', startExternal);
  $('video-mark-start').addEventListener('click', markStart);
  $('video-mark-here').addEventListener('click', () => { closeMenu($('video-more')); markStart(); });
  $('video-align').addEventListener('click', alignFirstLine);
  $('video-align-lyrics').addEventListener('click', openLyrics);
  $('video-mark-earlier').addEventListener('click', () => nudgeStart(-0.1));
  $('video-mark-later').addEventListener('click', () => nudgeStart(0.1));
  $('video-zero').addEventListener('click', () => { setStart(0); status(statusWord('editor.status.video.zeroed'), true, { brief: true }); });
  $('video-file-start').addEventListener('click', () => {
    const start = fileStartFor(state.video);
    if (start === null) return;
    setStart(start);
    status(statusWord('editor.status.video.fileStartRestored', { start: startWords(start).trim() }), true, { brief: true });
  });
  $('video-preview').addEventListener('click', previewStart);
  wireStartEdit();
  $('video-mark-end').addEventListener('click', markEnd);
  $('manual-earlier').addEventListener('click', () => manualNudge(0.1));
  $('manual-later').addEventListener('click', () => manualNudge(-0.1));
  $('manual-reset').addEventListener('click', manualReset);
  $('manual-first-line').addEventListener('click', () => manualStart(firstLine()));
  for (const id of ['notice-close', 'notice-keep-audio']) {
    $(id).addEventListener('click', () => {
      state.notice = null;
      syncSource();
      $('more-button').focus();
    });
  }
  $('notice-use-video').addEventListener('click', () => {
    const choice = preferredVideo();
    if (choice) loadVideo(choice.link, choice);
    if ($('notice').hidden) $('more-button').focus();
  });
  $('metronome').addEventListener('change', e => click.enable(e.target.checked));
  for (const node of document.querySelectorAll('[data-start]')) {
    node.addEventListener('click', () => {
      if (node.dataset.start === 'audio') pickAudio();
      else if (node.dataset.start === 'video') openVideoDialog();
      else if (node.dataset.start === 'lyrics') openLyrics();
      else $('song-duration').focus();
    });
  }
  $('song-duration').addEventListener('change', e => {
    if (hasAudio()) return;
    const text = e.target.value.trim();
    const shown = chart().song.duration ? formatClock(chart().song.duration) : '';
    if (text === shown) return;
    const seconds = E.parseDuration(text);
    // "3.45" reads as 3.45 seconds; no song is that short, so it is taken as a slip for 3:45.
    if (seconds === null || seconds < 10) { status(statusWord('editor.status.song.durationFormat'), true); e.target.value = shown; return; }
    const conflict = pastEnd(seconds);
    if (conflict) { status(statusWord('editor.status.song.durationConflict', { conflict }), true); e.target.value = shown; return; }
    updateSong({ duration: seconds }, 'song:duration');
    status(statusWord('editor.status.song.durationSet', { duration: formatClock(seconds) }), true);
  });
  for (const [id, key] of [['song-title', 'title'], ['song-artist', 'artist'], ['song-album', 'album'], ['song-isrc', 'isrc'], ['song-amid', 'appleMusicID']]) {
    const apply = e => {
      const value = e.target.value.trim() ? e.target.value : '';
      if (value !== (chart().song[key] || '')) updateSong({ [key]: value }, 'song:' + key);
    };
    $(id).addEventListener('input', e => { if (!e.isComposing) apply(e); });
    $(id).addEventListener('compositionend', apply);
  }
  // The picker and the code field show the same colour; a code is taken once it reads as one.
  $('member-color').addEventListener('input', event => { $('member-hex').value = event.target.value.toUpperCase(); });
  $('member-hex').addEventListener('input', event => {
    const color = E.normalizedColor(event.target.value);
    event.target.setAttribute('aria-invalid', event.target.value.trim() && !color ? 'true' : 'false');
    if (color) $('member-color').value = color.toLowerCase();
  });
  $('group-add').addEventListener('click', addGroup);
  $('add-member').addEventListener('submit', event => {
    event.preventDefault();
    const name = $('member-name').value.trim();
    if (!name) return;
    // A colour code typed in wins over the picker; one that cannot be read stops the add.
    const typed = $('member-hex').value.trim();
    const color = typed ? E.normalizedColor(typed) : $('member-color').value.toUpperCase();
    if (!color) { status(statusWord('editor.status.member.colorFormat'), true); $('member-hex').focus(); return; }
    state.ed.addMember(name, color);
    $('member-name').value = '';
    $('member-hex').value = '';
    changed();
  });
  // Dialogs: the cancel buttons only close, so Enter in a field never submits "取消".
  for (const button of document.querySelectorAll('dialog button[data-close]')) button.addEventListener('click', () => button.closest('dialog').close('cancel'));
  // A press and a release both on a dialog's backdrop close it, as Esc does; a drag that began inside
  // (selecting text) or a click made from the keyboard does not.
  for (const dialog of document.querySelectorAll('dialog')) {
    let pressedOutside = false;
    const outside = event => {
      if (event.target !== dialog) return false;
      const box = dialog.getBoundingClientRect();
      return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
    };
    dialog.addEventListener('pointerdown', event => { pressedOutside = outside(event); });
    dialog.addEventListener('click', event => { if (pressedOutside && outside(event)) dialog.close('cancel'); pressedOutside = false; });
  }
  // Lyrics.
  $('open-lyrics').addEventListener('click', openLyrics);
  $('lyrics-file-button').addEventListener('click', () => $('lyrics-file').click());
  $('lyrics-file').addEventListener('change', e => importLyricsFile(e.target, false));
  $('karaoke-file-button').addEventListener('click', () => $('karaoke-file').click());
  $('karaoke-file').addEventListener('change', e => importLyricsFile(e.target, true));
  $('lyrics-online').addEventListener('click', lookupLyrics);
  $('lyrics-dialog').addEventListener('close', () => {
    if (state.lyricsLookup) state.lyricsLookup.abort();
    if (lyricsDocument === state.ed && $('lyrics-dialog').returnValue === 'apply') applyLyrics($('lyrics-text').value);
    // Opened from "载入同步歌词…", which synced lyrics hide: focus goes on to "对齐首句" instead of the page.
    const from = $('video-align-lyrics');
    setTimeout(() => {
      const lost = document.activeElement === document.body || document.activeElement === from;
      if (lost && $('video-no-anchor').hidden && !$('video-align').hidden) $('video-align').focus();
    }, 0);
  });
  // Import.
  $('open-import').addEventListener('click', () => $('cheer-file').click());
  // 文字表导入（cb-calltable）：对话框在 calltable-dialog.js；这里只交出当前状态，并把导入记为一步可撤销的修改。
  const calltable = setupCalltableDialog({
    t, lib, host: root, opener: $('open-calltable'), returnFocus: $('more-button'), loadLyrics: () => $('open-lyrics').click(),
    context: () => ({
      chart: chart(), lyrics: lyricLines().length ? { ...state.lyrics, lines: lyricLines() } : null,
      library: state.library, entries: artistEntries(), maxEvents: 2000,
    }),
    onImport: (events, message) => { state.ed.edit(draft => { draft.events.push(...events); }); changed(); status(message, true); },
  });
  // Made after the watcher above started: like every dialog, opening it pauses and hides the video.
  watcher.observe(calltable.dialog, { attributes: true, attributeFilter: ['open'] });
  // 顶栏的常用入口转给“更多”里的同名项，行为只有一处定义。
  for (const quick of document.querySelectorAll('.quick-actions [data-proxy]')) quick.addEventListener('click', () => $(quick.dataset.proxy).click());
  $('cheer-file').addEventListener('change', async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    const request = openRequest;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (request === openRequest) importCheer(bytes, `“${file.name}”`);
    } catch { if (request === openRequest) status(statusWord('editor.status.file.communityReadFailed'), true); }
  });
  // More.
  $('open-more').addEventListener('click', () => { syncSongFields(); $('more-dialog').showModal(); });
  $('compensation').addEventListener('change', e => { state.ed.compensation = E.clampedCompensation(Number(e.target.value)); e.target.value = String(state.ed.compensation); saveDraft(); });
  $('offset').addEventListener('change', e => {
    const value = Math.max(-10, Math.min(10, Number(e.target.value) || 0));
    state.ed.edit(draft => { draft.offset = value; }, 'offset');
    changed();
  });
  $('calibrate').addEventListener('click', () => { if (!state.calibrating) calibrate(); });
  for (const [id, key] of [['show-band', 'band'], ['show-below', 'below']]) {
    $(id).checked = state.cues[key];
    $(id).addEventListener('change', e => {
      const next = { ...state.cues, [key]: e.target.checked };
      if (!next.band && !next.below) { e.target.checked = true; status(statusWord('editor.status.display.cheerRequired'), true); return; }
      state.cues = next;
      storage.set(CUES_KEY, next);
      applyCues();
      bandKey = '';
      renderTimeline();
      requestAnimationFrame(() => { sizeVideo(); frame(true); });
    });
  }
  for (const [id, key] of [['show-original', 'original'], ['show-kana', 'kana'], ['show-romaji', 'romaji']]) {
    $(id).checked = state.display[key];
    $(id).addEventListener('change', e => {
      const next = { ...state.display, [key]: e.target.checked };
      if (!next.original && !next.kana && !next.romaji) { e.target.checked = true; status(statusWord('editor.status.display.mixRequired'), true); return; }
      state.display = next;
      storage.set(DISPLAY_KEY, next);
      frame(true);
    });
  }
  // A manual scroll of the lyric list (wheel, touch, keys, the scroll bar) holds it for a while.
  const box = lyricsBox();
  box.addEventListener('wheel', noteManualScroll, { passive: true });
  // The word tapping prompt sits in this box: touches and keys on its buttons are not scrolling.
  const onPrompt = event => !!(event.target.closest && event.target.closest('#word-tap-prompt'));
  // A touch holds the list only once it moves (8 px): a tap on a line is not scrolling.
  let touchY = null;
  const touchAt = event => (event.touches && event.touches[0] ? event.touches[0].clientY : null);
  box.addEventListener('touchstart', event => { touchY = onPrompt(event) ? null : touchAt(event); }, { passive: true });
  box.addEventListener('touchmove', event => {
    const y = touchAt(event);
    if (touchY === null || y === null || Math.abs(y - touchY) <= 8) return;
    touchY = null;
    noteManualScroll();
  }, { passive: true });
  box.addEventListener('pointerdown', event => { if (event.target === box) noteManualScroll(); });
  box.addEventListener('keydown', event => { if (!onPrompt(event) && ['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(event.key)) noteManualScroll(); });
  // The room above and below the lines (CSS) follows the list's height, set at once and on resize.
  const measureLyrics = () => {
    const height = box.clientHeight + 'px';
    if (box.style.getPropertyValue('--lyrics-h') === height) return;
    box.style.setProperty('--lyrics-h', height);
    if (root.dataset.layout === 'page' && root.dataset.mode === 'watch' && state.ed) syncFocus(position(), { force: true });
  };
  measureLyrics();
  new ResizeObserver(measureLyrics).observe(box);
  window.addEventListener('resize', measureLyrics);
  // Anything above the stage (the toolbar wrapping, a notice) changes the editor's own size too.
  // The player's size follows the work area, the left column and the timing bar.
  // sizeVideo can switch the layout of the observed work area itself. Commit that
  // layout in the next frame, outside the observer's delivery cycle.
  const sizing = new ResizeObserver(() => requestAnimationFrame(() => {
    sizeVideo();
    if (document.querySelector('.menu:popover-open')) syncModal();
  }));
  // The editor itself as well: in the scrolling layout the work area has no box of its own, and a card
  // going away above it (a notice, the file's videos) changes the room only the editor's size shows.
  for (const node of [root, $('workarea'), $('left-column'), $('timing-bar'), document.querySelector('.ed-dock'), document.querySelector('.ed-toolbar')]) sizing.observe(node);
  const timingBar = $('timing-bar'), player = $('video-frame'), watchBar = root.querySelector('.transport');
  const syncPhoneRows = () => syncPhoneWatchRows(timingBar, player, watchBar);
  const watchSizing = new ResizeObserver(syncPhoneRows);
  for (const node of [root, player, watchBar, timingBar]) watchSizing.observe(node, { box: 'border-box' });
  const phoneChanged = () => {
    const wasPhone = !!root.dataset.phone;
    if (!syncPhone()) return;
    syncPhoneMaking({ layoutChanged: true });
    if (!root.dataset.phone) setLoop(null);
    if (wasPhone !== !!root.dataset.phone && state.ed) {
      sticksKey = '';
      renderSticks();
      renderMembers();
      renderSelected();
    }
    syncTiming();
    syncPhoneRows(); // A hidden bar can stay at zero across the phone breakpoint.
    renderTimeline();
    requestAnimationFrame(() => { sizeVideo(); frame(true); });
  };
  window.addEventListener('resize', () => { phoneChanged(); sizeVideo(); });
  if (phoneLayout && phoneLayout.addEventListener) phoneLayout.addEventListener('change', phoneChanged);
  window.screen?.orientation?.addEventListener?.('change', phoneChanged);
  wireLayout();
  $('tap-tempo').addEventListener('click', tapTempo);
  $('grid-open').addEventListener('click', () => { $('more-dialog').close(); openGridDialog(); });
  $('sort-events').addEventListener('click', () => { cancelWordTap(null); state.ed.sortEvents(); state.selected = null; changed(); });
  $('fit-all-mix').addEventListener('click', fitAllMix);
  wireMemberOrder();
  $('member-remove').addEventListener('click', () => removeMember($('rename-dialog').dataset.member));
  $('callnames-open').addEventListener('click', openCallNames);
  $('callnames-list').addEventListener('change', countCallNames);
  $('callnames-script').addEventListener('change', changeCallNameScript);
  $('callnames-form').addEventListener('submit', event => { event.preventDefault(); applyCallNames(); });
  $('rename-form').addEventListener('submit', event => { event.preventDefault(); renameMember($('rename-dialog').dataset.member, $('rename-name').value); });
  $('word-tap').addEventListener('click', () => { if (state.wordTap) finishWordTap(); else startWordTap(); });
  // A pointer press counts on the way down (no click delay); the click that follows it is skipped,
  // and any other click (Enter, assistive technology) counts once.
  $('word-tap-next').addEventListener('pointerdown', event => { if (event.button !== 0 || !event.isPrimary) return; event.preventDefault(); pointerPressed = true; pressWord(); });
  $('word-tap-next').addEventListener('click', () => { if (pointerPressed) { pointerPressed = false; return; } pressWord(); });
  $('word-tap-finish').addEventListener('click', finishWordTap);
  $('word-tap-cancel').addEventListener('click', () => cancelWordTap());
  wireDrafts();
  $('copy-link').addEventListener('click', copyShareLink);
  $('open-draft').addEventListener('click', () => { resetDraftLink(); $('draft-dialog').showModal(); });
  $('draft-dialog').addEventListener('close', resetDraftLink);
  $('draft-copy').addEventListener('click', openDraftInLiveglow);
  // Pasting a cheer file: into the #paste dialog's field, or anywhere on the page outside a text field.
  $('paste-text').addEventListener('paste', event => {
    const text = event.clipboardData ? event.clipboardData.getData('text/plain') : '';
    if (!text) return;
    event.preventDefault();
    $('paste-text').value = text;
    loadPasted(text);
  });
  $('paste-load').addEventListener('click', () => loadPasted($('paste-text').value));
  document.addEventListener('paste', async event => {
    if (!state.ed || typingTarget(event.target) || document.querySelector('dialog[open]') || !event.clipboardData) return;
    const text = event.clipboardData.getData('text/plain');
    // Only a JSON object whose format is the cheer format is taken as a file; anything else pastes as usual.
    if (text.length > cheer.MAX_BYTES || !/^\s*\{/.test(text)) return;
    let format;
    try { format = JSON.parse(text).format; } catch { return; }
    if (format !== cheer.FORMAT) return;
    event.preventDefault();
    const message = await receivePastedText(text);
    if (message) status(message, true);
  });
  window.addEventListener('hashchange', () => {
    const found = HO.fromHash(location.hash);
    if (!found) return;
    receiveHash(found);
  });
  $('draft-launch').addEventListener('click', event => {
    if (!draftSnapshot || draftSnapshot !== chart()) { event.preventDefault(); resetDraftLink(); }
  });
  // Share.
  const editKey = setupEditKey($('submission-panel'), t);
  const submission = setupSubmission($, matchedTarget => {
    const { prepared, mode, outcome, editing } = renderShare();
    if (mode !== 'file') throw new Error(t('editor.share.checkRequired'));
    if (editing && !state.sourceSha256) throw new Error(t('editor.share.missingRevision'));
    const target = editing ? { path: editing, sha256: state.sourceSha256 } : matchedTarget;
    return { chart: outcome.kind === 'unchecked' ? E.serialize(prepared) : outcome.text, ...(target ? { target } : {}), ...editKey.fields(!!target) };
  }, result => editKey.report(result));
  $('open-share').addEventListener('click', () => {
    $('share-video-result').textContent = '';
    const credits = chart().credits;
    shareInitialCredits = credits;
    shareEditsPending = false;
    const source = E.shareOrigin(credits);
    const author = $('share-author');
    author.value = credits.authors.map(entry => entry.name).join(t('editor.share.note.nameJoin'));
    author.readOnly = publishedShare() || credits.authors.length > 0;
    const published = publishedShare();
    for (const field of document.querySelectorAll('#share-repost, #share-citations, #share-dialog input[name="consent"], #share-link')) {
      field.disabled = published;
    }
    $('share-note').readOnly = published;
    $('share-note-fill').disabled = published;
    $('share-repost').checked = source.kind !== 'selfMade';
    $('share-details').open = $('share-repost').checked;
    const citations = [...(credits.references || []), ...(credits.sources || []).filter(s => s.kind !== 'self')];
    $('share-citations').value = [...new Set(citations.map(s => s.url).filter(Boolean))].join('\n');
    $('share-link').value = source.link || '';
    $('share-note').value = credits.note || '';
    document.querySelector(`input[name="consent"][value="${source.consented ? 'yes' : 'unsure'}"]`).checked = true;
    renderShare();
    $('share-dialog').showModal();
  });
  for (const input of document.querySelectorAll('#share-dialog input, #share-citations')) {
    const editsCredits = input.matches('#share-author, #share-repost, #share-citations, #share-link, [name="consent"]');
    input.addEventListener('input', () => {
      if (editsCredits) shareEditsPending = true;
      renderShare();
    });
    if (editsCredits) input.addEventListener('change', storeShareEdits);
  }
  const setNote = text => {
    if (publishedShare()) return;
    state.ed.edit(draft => {
      if (text.trim()) draft.credits.note = text;
      else delete draft.credits.note;
    }, 'credits:note');
    changed({ panel: false });
  };
  $('share-note').addEventListener('input', e => { if (!e.isComposing) setNote(e.target.value); });
  $('share-note').addEventListener('compositionend', e => setNote(e.target.value));
  $('share-note-fill').addEventListener('click', () => fillShareNote(setNote));
  $('share-download').addEventListener('click', () => {
    const { prepared, outcome, mode } = renderShare();
    if (mode === 'file') {
      const text = standaloneShareText(prepared, outcome);
      if (text === null) return;
      download(fileName(prepared.song, (fileWord('editor.share.fileSuffix') ?? '')), text);
      markExported();
      status(statusWord('editor.status.share.downloadedFile'), true, { brief: true });
    }
    else if (mode === 'note') { download(fileName(prepared.song, (fileWord('editor.share.noteSuffix') ?? '')).replace(/\.cheer\.json$/, '.txt'), outcome.note, 'text/plain;charset=utf-8'); status(statusWord('editor.status.share.downloadedNote'), true, { brief: true }); }
  });
  $('share-github').addEventListener('click', submitShareOnGitHub);
  $('share-submit').addEventListener('click', () => {
    const { mode, author } = renderShare();
    if (mode === 'file') submission.open(shareInitialCredits?.authors.length ? '' : author, nickname => {
      const current = chart();
      if (!nickname || shareTarget(current)) return null;
      return P.expectedFolder(current.song) + '/' + P.folderName(nickname) + '.cheer.json';
    });
  });
  $('share-dialog').addEventListener('close', () => {
    if (!storeShareEdits()) status(statusWord('editor.status.share.referenceUnsaved'), true);
    shareInitialCredits = null;
    shareEditsPending = false;
    submission.close();
    editKey.reset();
  });
  document.addEventListener('compositionstart', event => { composing = event.target; });
  document.addEventListener('compositionend', () => { composing = null; });
  root.addEventListener('focusin', ({ target }) => {
    if (target.matches('input:not([type=file]), textarea, select')) fieldValues.set(target, target.value);
  });
  root.addEventListener('change', ({ target }) => { if (fieldValues.has(target)) fieldValues.set(target, target.value); });
  window.addEventListener('pagehide', () => { ++transitionRequest; flushPendingDraft(); documentDraft.release(); });
  window.addEventListener('pageshow', async event => {
    if (!event.persisted) return;
    try {
      const result = await documentDraft.resume();
      if (!result.ok) showDraftError(result.error);
      else if (result.busy) status(statusWord('editor.drafts.busy'));
      if (result.ok && documentDraft.pending) saveNow();
    } catch { showDraftError('writeDenied'); }
  });
  window.addEventListener('beforeunload', event => {
    if (!flushPendingDraft()) { event.preventDefault(); event.returnValue = ''; }
  });
}

function overlaps(a, b) {
  return b.width > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}
// A modal pauses the player. Dismiss a menu if a layout change puts it over the video.
function syncModal() {
  const dialog = !!document.querySelector('dialog[open]');
  const frame = $('video-frame').getBoundingClientRect();
  for (const menu of document.querySelectorAll('.menu:popover-open')) {
    // The protected area is the final menu box, even during a sheet's entrance.
    const box = { left: menu.offsetLeft, top: menu.offsetTop, right: menu.offsetLeft + menu.offsetWidth, bottom: menu.offsetTop + menu.offsetHeight };
    if (overlaps(box, frame)) closeMenu(menu);
  }
  const closed = root.dataset.modal === 'open' && !dialog;
  root.dataset.modal = dialog ? 'open' : 'none';
  // On a phone the player's room comes back with the dialog gone: the list returns to the current line.
  if (closed && root.dataset.phone && state.ed) requestAnimationFrame(() => { follow.manualAt = -Infinity; syncFocus(position(), { force: true }); });
  if (dialog && transport.kind === 'video' && !transport.paused) transport.pause();
  if (dialog) cancelWordTap();
}

// The video's menu opens against its button, like every other menu: below it, or above when that is
// where the room is. It keeps off the video (the choices act on what is playing) but may lie over the
// panels and the transport beneath, and scrolls when the window is too short for all of it.
function videoMenuPosition(anchor, frame, viewport, width, height) {
  const gap = 8, left = clamp(anchor.right - width, gap, Math.max(gap, viewport.width - width - gap));
  const across = frame.width > 0 && left < frame.right && left + width > frame.left;
  let lo = anchor.bottom + gap, hi = viewport.height - gap;
  if (across && frame.top >= anchor.bottom) hi = Math.min(hi, frame.top - gap);
  const below = { left, top: lo, height: Math.max(0, hi - lo) };
  if (below.height >= height) return below;
  hi = anchor.top - gap; lo = gap;
  if (across && frame.bottom <= anchor.top) lo = Math.max(lo, frame.bottom + gap);
  const room = Math.max(0, hi - lo);
  const above = { left, top: hi - Math.min(room, height), height: Math.min(room, height) };
  if (room >= height) return above;
  return below.height >= above.height ? below : above;
}
/**
 * A menu (a popover) by its button, right-aligned to it, closed by any choice in it (except tools used
 * several times in a row), by Esc, a scroll or a resize. Keep all menus clear of the player, including on a single-column page.
 */
function wireMenu(menu, button, { up = false } = {}) {
  button.setAttribute('aria-expanded', 'false');
  // Safari keeps the closing menu in the top layer until its animation finishes.
  // Finish that close before the button's native toggle decides which way to go.
  const finishClosing = () => {
    const closing = menuClosings.get(menu);
    if (!closing) return;
    menuClosings.delete(menu);
    closing.cancel();
    menu.style.removeProperty('pointer-events');
    menu.hidePopover();
  };
  button.addEventListener('click', finishClosing);
  button.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    event.stopPropagation();
    finishClosing();
    menu.showPopover();
  });
  menu.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return;
    const at = button.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    if (menu.dataset.sheet) {
      delete menu.dataset.sheet;
      menu.style.right = '';
    }
    const menuWidth = parseFloat(getComputedStyle(menu).width);
    const setOrigin = (left, edge) => {
      if (menu.animate) menu.style.setProperty('--menu-origin', motionLib.menuOrigin(at, left, menuWidth, edge));
    };
    if (menu.id === 'video-more') {
      // A closed popover has no rendered height. Measure its actual visible items before the first paint.
      menu.style.visibility = 'hidden';
      menu.style.display = 'block';
      menu.style.maxHeight = 'none';
      const wanted = menu.offsetHeight;
      menu.style.display = ''; menu.style.visibility = '';
      const frame = $('video-frame').getBoundingClientRect();
      const fit = videoMenuPosition(at, frame, { width, height: window.innerHeight }, menuWidth, wanted);
      const chrome = px(menu, 'paddingTop') + px(menu, 'paddingBottom') + px(menu, 'borderTopWidth') + px(menu, 'borderBottomWidth');
      if (fit.height <= chrome) { event.preventDefault(); return; }
      setOrigin(fit.left,
        fit.top + Math.min(wanted, fit.height) / 2 < (at.top + at.bottom) / 2 ? 'bottom' : 'top');
      Object.assign(menu.style, { left: fit.left + 'px', top: fit.top + 'px', bottom: 'auto', maxHeight: fit.height + 'px' });
      return;
    }
    // Phone menus rise from the bottom, clear of the player.
    const sheet = root.dataset.phone && ['more-menu', 'phone-language-menu', 'beat-menu', 'rate-menu'].includes(menu.id) ? V.sheetBox({ width, height: window.innerHeight }, $('video-frame').getBoundingClientRect()) : null;
    if (sheet) {
      menu.dataset.sheet = 'on';
      Object.assign(menu.style, { left: sheet.left + 'px', right: sheet.right + 'px', top: 'auto', bottom: '0px', maxHeight: sheet.maxHeight + 'px' });
      return;
    }
    const left = Math.max(8, Math.min(width - menuWidth - 8, at.right - menuWidth));
    menu.style.left = left + 'px';
    const frame = $('video-frame').getBoundingClientRect();
    const alongside = frame.width > 0 && left < frame.right && left + menuWidth > frame.left;
    let ceiling = 8, floor = window.innerHeight - 8;
    if (alongside) {
      const above = frame.top - 8, below = frame.bottom + 8;
      if (above - ceiling > floor - below) floor = Math.min(floor, above);
      else ceiling = Math.max(ceiling, below);
    }
    if (floor - ceiling <= px(menu, 'paddingTop') + px(menu, 'paddingBottom') + px(menu, 'borderTopWidth') + px(menu, 'borderBottomWidth')) {
      event.preventDefault();
      return;
    }
    // Prefer the anchor's edge. Near a viewport edge use the remaining safe strip.
    const minimum = Math.min(120, Math.max(0, floor - ceiling));
    if (up) {
      const bottom = Math.min(floor, Math.max(ceiling + minimum, at.top - 6));
      setOrigin(left, bottom <= at.bottom ? 'bottom' : 'top');
      menu.style.top = 'auto';
      menu.style.bottom = (window.innerHeight - bottom) + 'px';
      menu.style.maxHeight = Math.max(0, bottom - ceiling) + 'px';
    } else {
      const top = Math.max(ceiling, Math.min(floor - minimum, at.bottom + 6));
      setOrigin(left, top >= at.top ? 'top' : 'bottom');
      menu.style.bottom = 'auto';
      menu.style.top = top + 'px';
      menu.style.maxHeight = Math.max(0, floor - top) + 'px';
    }
  });
  const items = () => [...menu.querySelectorAll('button, a[href], input')].filter(node => !node.disabled && node.checkVisibility());
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(menu);
      button.focus();
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const choices = items();
    if (!choices.length) return;
    const index = choices.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
    event.preventDefault();
    event.stopPropagation();
    choices[next].focus();
  });
  menu.addEventListener('toggle', event => {
    const open = event.newState === 'open';
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      const first = items().find(choice => choice.getAttribute('aria-checked') === 'true' || choice.getAttribute('aria-current') === 'true') || items()[0];
      if (first) first.focus();
    }
    syncModal();
  });
  // A choice closes it; tools used several times in a row (data-keep-open: tapping a tempo) leave it open.
  menu.addEventListener('click', event => { const chosen = event.target.closest('button, a'); if (chosen && !chosen.hasAttribute('data-keep-open')) closeMenu(menu); });
}

const TABS = ['selected', 'members', 'mix'];
// Between selections a single paper surface moves beneath the labels. At rest the actual
// button paints its original border radius at the native subpixel position.
const tabList = document.querySelector('.tab-list');
let tabSlider;
function wireTabSlider() {
  tabSlider = document.createElement('span');
  tabSlider.className = 'tab-slider';
  tabSlider.setAttribute('aria-hidden', 'true');
  tabList.prepend(tabSlider);
  // Keep the rounded panel's original clipping layer. A viewport-positioned slider yields
  // to the real button if scrolling or resizing moves its destination during the short trip.
  window.addEventListener('scroll', event => {
    if (tabMove && (event.target === document || event.target.contains?.(tabList))) stopTabMove();
  }, true);
  window.addEventListener('resize', stopTabMove);
  const observer = new ResizeObserver(stopTabMove);
  for (const node of [tabList, ...tabList.querySelectorAll('[role="tab"]')]) observer.observe(node);
}
let tabMove;
function stopTabMove() {
  tabMove?.cancel();
  tabMove = null;
  delete tabList.dataset.sliding;
}
function moveTab(from, selected) {
  stopTabMove();
  const options = motionOptions('fast');
  if (!from || !options.duration || !tabSlider.animate || matchMedia('(forced-colors: active)').matches) return;
  const target = selected.getBoundingClientRect();
  const delta = motionLib.tabTransform(from, target);
  if (!delta) return;
  Object.assign(tabSlider.style, { left: target.left + 'px', top: target.top + 'px',
    width: target.width + 'px', height: target.height + 'px' });
  tabList.dataset.sliding = '';
  tabMove = tabSlider.animate([{ transform: `translate(${delta.x}px, ${delta.y}px) scale(${delta.scaleX}, ${delta.scaleY})` },
    { transform: 'none' }], options);
  const move = tabMove;
  move.onfinish = () => { if (move === tabMove) stopTabMove(); };
}
/** The left column's panel: "这一条", "成员" or "MIX". */
function showTab(name, { focus = false } = {}) {
  const previous = tabSlider && tabList.querySelector('[aria-selected="true"]');
  const next = $('tab-' + name);
  const from = previous && previous !== next && !root.dataset.phone
    ? (tabMove ? tabSlider : previous).getBoundingClientRect() : null;
  for (const tab of TABS) {
    const on = tab === name;
    $(`tab-${tab}`).setAttribute('aria-selected', String(on));
    $(`tab-${tab}`).tabIndex = on ? 0 : -1;
    $(`panel-${tab}`).hidden = !on;
  }
  if (from) moveTab(from, next);
  if (focus) next.focus();
}

function revealSelectedTab(options) {
  if (root.dataset.phone && root.dataset.phSeg) phoneSeg('selected', options);
  else showTab('selected', options);
}

function phoneSeg(name, { expand = true, focus = false } = {}) {
  if (!root.dataset.phone || root.dataset.mode !== 'edit') return;
  if (root.dataset.phSeg !== name) finishPhoneFold();
  root.dataset.phSeg = name;
  syncPhoneFold();
  if (expand && !sticksOpen()) $('sticks-toggle').click();
  for (const tab of $('ph-seg').children) {
    const selected = tab.dataset.seg === name;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (selected && focus) tab.focus();
  }
  if (name !== 'sticks') {
    $('issues-bar').open = false;
    showTab(name);
    $('panel-' + name).parentElement.scrollTop = 0;
  }
}

// Move the live controls (including their event listeners) and put them back in exactly the
// original order when leaving phone making. Rotation changes only the grid, so the
// active segment, controls and their listeners stay in place.
const phoneHomes = new Map();
function syncPhoneMaking({ layoutChanged = false } = {}) {
  const making = !!root.dataset.phone && root.dataset.mode === 'edit' && !root.dataset.empty;
  const moveControls = making !== !!root.dataset.phSeg;
  if ((layoutChanged || moveControls) && state.held.size) dropHeld(t('editor.status.recording.cancelled'), 'done');
  if (layoutChanged || moveControls) finishPhoneFold();
  if (!moveControls) {
    if (making && layoutChanged) syncPhoneFold();
    return;
  }
  if (!making) {
    for (const [node, slot] of phoneHomes) slot.replaceWith(node);
    phoneHomes.clear();
    delete root.dataset.phSeg;
    syncPhoneFold();
    return;
  }
  function moveBefore(node, anchor) {
    const slot = document.createComment(node.id || node.dataset.start);
    node.before(slot);
    phoneHomes.set(node, slot);
    anchor.before(node);
  }
  for (const id of ['song-fields', 'submission-history', 'welcome', 'notice']) {
    moveBefore($(id), $('timeline-title'));
  }
  const steps = $('welcome').querySelector('.steps');
  for (const button of steps.querySelectorAll('[data-start]')) moveBefore(button, steps);
  moveBefore($('word-tap-prompt'), $('sticks'));
  moveBefore($('beat-button'), $('phone-suggest'));
  moveBefore($('video-no-anchor'), $('video-mark-here'));
  phoneSeg('sticks', { expand: false });
}

let foldMove;
const sticksOpen = () => $('sticks-toggle').getAttribute('aria-expanded') !== 'false';
function finishPhoneFold() {
  foldMove?.cancel();
  foldMove = null;
  root.dataset.sticks = sticksOpen() ? 'open' : 'collapsed';
  syncPhoneFold();
}
function syncPhoneFold() {
  const expanded = sticksOpen();
  for (const panel of [$('stick-row'), $('side-tabs')]) panel.inert = !!root.dataset.phSeg && !expanded;
  const rail = root.dataset.sticks !== 'collapsed' && root.dataset.phone === 'wide' && !!root.dataset.phSeg && root.dataset.phSeg !== 'sticks';
  const seg = $('ph-seg'), orientation = rail ? 'vertical' : 'horizontal';
  if (seg.getAttribute('aria-orientation') !== orientation) {
    // 换方向时先关掉滑块过渡，读一次样式让新位置生效，下一帧再恢复同方向内的滑动。
    seg.dataset.segFlip = '';
    seg.setAttribute('aria-orientation', orientation);
    getComputedStyle(seg, '::before').transform;
    requestAnimationFrame(() => delete seg.dataset.segFlip);
  }
  $('ph-fold').setAttribute('aria-expanded', String(expanded));
  $('ph-fold').setAttribute('aria-label', t(expanded ? 'editor.phone.foldClose' : 'editor.phone.foldOpen'));
}

// The phone header is hidden. Lend its actual menu to the editor sheet while it
// is open so locale bindings, available choices and the Auto note stay live.
function wirePhoneLanguage() {
  const menu = document.querySelector('[data-locale-menu]');
  if (!menu || menu.hidden || !globalThis.CBLocale?.choose) return;
  const button = $('phone-language'), sheet = $('phone-language-menu');
  const home = document.createComment('locale-menu');
  menu.before(home);
  button.hidden = false;
  wireMenu(sheet, button);
  // Only the field being edited when the globe is pressed is returned to. Pressing comes before
  // the focus moves, so the field and its selection are read here; arriving from any other
  // control, or by keyboard, leaves nothing to restore.
  let field = null, range = null, held = null;
  const away = () => button.focus({ preventScroll: true });
  button.addEventListener('pointerdown', () => {
    const el = document.activeElement;
    field = el && el.matches('input, textarea, select') ? el : null;
    range = field && typeof field.selectionStart === 'number' ? [field.selectionStart, field.selectionEnd, field.selectionDirection] : null;
  });
  sheet.addEventListener('beforetoggle', event => {
    // Closed any way (a choice, Esc, a tap outside): the next opening starts from nothing.
    // Said here, not on "toggle", which arrives later and merges a quick close and reopen.
    if (event.newState === 'closed') {
      held?.removeEventListener('focus', away);
      field = range = held = null;
    }
    if (event.newState !== 'open' || event.defaultPrevented) return;
    sheet.append(menu);
    menu.open = true;
    // Safari on a phone leaves the field focused when a button is tapped, so its keyboard stays
    // up and covers this sheet. The globe takes the focus while the sheet is open; a keyboard
    // that was mid-word hands the focus back as it commits the word, so that is turned away too.
    if (!field) return;
    held = field;
    held.addEventListener('focus', away);
    // That keyboard commits the word as the field is left, without ending the composition: the
    // field's own "compositionend" handler is what takes its text, so it is told here.
    held.addEventListener('blur', event => event.target.dispatchEvent(new Event('compositionend', { bubbles: true })), { once: true });
    away();
  });
  sheet.addEventListener('toggle', event => {
    if (event.newState === 'closed' && menu.parentElement === sheet) {
      menu.open = false;
      home.after(menu);
    }
  });
  function finish() {
    const to = field, select = range;
    field = range = null;
    sheet.hidePopover();
    const target = to?.isConnected && to.checkVisibility() && !to.disabled ? to : button;
    target.focus({ preventScroll: true });
    if (target === to && select) to.setSelectionRange(...select);
  }
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !sheet.matches(':popover-open')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    finish();
  }, true);
  sheet.addEventListener('click', event => {
    const choice = event.target.closest('[data-locale-choice]');
    if (!choice) return;
    // The public chooser owns persistence and in-place switching. The editor
    // owns dismissal and focus here, including when the pack loads asynchronously.
    event.preventDefault();
    event.stopImmediatePropagation();
    globalThis.CBLocale.choose(choice.dataset.localeChoice);
    finish();
  }, true);
}

/** The song line, the "更多" menu, the panel tabs, the column divider and the timing bar's button. */
function wireLayout() {
  const fields = $('song-fields'), summary = $('song-summary');
  const showFields = open => {
    fields.hidden = !open;
    summary.setAttribute('aria-expanded', String(open));
    if (open) $('song-title').focus(); else summary.focus();
  };
  summary.addEventListener('click', () => showFields(fields.hidden));
  $('song-done').addEventListener('click', () => showFields(false));
  fields.addEventListener('keydown', event => { if (event.key === 'Escape' || (event.key === 'Enter' && event.target.tagName === 'INPUT')) { event.preventDefault(); event.stopPropagation(); showFields(false); } });

  wirePhoneLanguage();
  wireMenu($('more-menu'), $('more-button'));
  wireMenu($('video-more'), $('video-more-button'));
  wireMenu($('beat-menu'), $('beat-button'), { up: true });
  wireMenu($('rate-menu'), $('rate'), { up: true });
  wireTabSlider();
  wireSticksRow();
  if (root.dataset.phone) syncPhoneMaking();
  $('ph-fold').addEventListener('click', () => $('sticks-toggle').click());
  for (const tab of $('ph-seg').children) tab.addEventListener('click', () => phoneSeg(tab.dataset.seg));
  $('ph-seg').addEventListener('keydown', event => {
    const tabs = [...event.currentTarget.children], at = tabs.indexOf(event.target);
    if (at < 0) return;
    const vertical = event.currentTarget.getAttribute('aria-orientation') === 'vertical';
    const next = event.key === 'ArrowRight' || (vertical && event.key === 'ArrowDown');
    const prev = event.key === 'ArrowLeft' || (vertical && event.key === 'ArrowUp');
    const to = next ? (at + 1) % tabs.length : prev ? (at + tabs.length - 1) % tabs.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
    if (to === null) return;
    event.preventDefault();
    event.stopPropagation();
    phoneSeg(tabs[to].dataset.seg, { focus: true });
  });
  wireDivider('x');
  wireDivider('y');

  for (const name of TABS) $(`tab-${name}`).addEventListener('click', () => showTab(name));
  document.querySelector('.tab-list').addEventListener('keydown', event => {
    const at = TABS.findIndex(name => $(`tab-${name}`) === document.activeElement);
    if (at < 0) return;
    const vertical = event.currentTarget.getAttribute('aria-orientation') === 'vertical';
    const next = event.key === 'ArrowRight' || (vertical && event.key === 'ArrowDown');
    const prev = event.key === 'ArrowLeft' || (vertical && event.key === 'ArrowUp');
    const to = next ? (at + 1) % TABS.length : prev ? (at + TABS.length - 1) % TABS.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : null;
    if (to === null) return;
    // Handled here: the editor's own arrow keys (seek) must not also run.
    event.preventDefault();
    event.stopPropagation();
    showTab(TABS[to], { focus: true });
  });

  wireTiming();
  // The menu was placed for the window as it was; a resize closes it rather than leave it anywhere (over the player).
  for (const type of ['resize', 'scroll']) window.addEventListener(type, () => { for (const menu of document.querySelectorAll('.menu:popover-open')) closeMenu(menu); }, { passive: true });
}

// The timing bar is each mode's own: making, it is open until closed for the
// visit; watching, it is folded away so the player can grow, unless the viewer opened it there once
// (remembered in this browser).
const TIMING_WATCH_KEY = 'cheerbook.editor.timing-watch.v1';
let timingEditOpen = true;
let timingWatchOpen = storage.get(TIMING_WATCH_KEY) === true;

function syncTiming() {
  const video = state.video;
  const hasFrame = root.dataset.video === 'frame';
  const watching = root.dataset.mode === 'watch';
  // A phone watching keeps it in "⋯", except while the video loads or a YouTube video has no start yet.
  const settling = watching && !!root.dataset.phone && hasFrame && !!video && video.timingOpen !== false
    && (video.loading === true || (VD.followsByAPI({ platform: video.mode }) && video.marked !== true));
  const open = !hasFrame || settling || (video?.mode === 'bilibili' && !video.synced ? video.timingOpen !== false
    : watching ? timingWatchOpen : timingEditOpen);
  root.dataset.timing = open ? 'open' : 'collapsed';
  $('video-timing').hidden = !open;
  // When the timing bar is folded, its video choices are reachable in the toolbar menu.
  const alternatives = $('video-alternatives');
  const slot = $(open ? 'video-mark-more' : 'source-videos');
  if (alternatives.nextElementSibling !== slot) slot.before(alternatives);
  const toggle = $('timing-toggle');
  const timingBar = $('timing-bar');
  const nextControl = watching ? $('more-button') : $('video-timing');
  if (toggle.nextElementSibling !== nextControl) nextControl.before(toggle);
  timingBar.hidden = watching && !open;
  toggle.hidden = !hasFrame;
  toggle.setAttribute('aria-expanded', String(open));
  const start = songStartOf(video);
  const value = start === null ? '' : formatSignedStart(start);
  const caption = value ? t('editor.timing.captionWithStart', { start: value }) : t('editor.timing.label');
  $('timing-caption').textContent = open && !watching ? t('editor.timing.fold') : caption;
  toggle.title = t(open ? 'editor.timing.collapse' : 'editor.timing.expand');
  toggle.setAttribute('aria-label', value
    ? t(open ? 'editor.timing.expandedFrom' : 'editor.timing.collapsedFrom', { start: value })
    : t(open ? 'editor.timing.expanded' : 'editor.timing.collapsed'));
  $('phone-menu-timing').hidden = !hasFrame;
  $('phone-timing').textContent = open ? t('editor.timing.collapse') : caption;
  $('phone-timing').setAttribute('aria-expanded', String(open));
}

function wireTiming() {
  const toggle = $('timing-toggle');
  toggle.addEventListener('click', () => {
    const open = $('video-timing').hidden;
    if (state.video?.mode === 'bilibili' && !state.video.synced) state.video.timingOpen = open;
    else if (root.dataset.mode === 'watch') {
      // A phone opens it by itself while a YouTube start is unset; folded by hand, it stays folded.
      if (state.video && root.dataset.phone) state.video.timingOpen = open;
      timingWatchOpen = open;
      storage.set(TIMING_WATCH_KEY, open);
    } else timingEditOpen = open;
    syncTiming();
    sizeVideo();
  });
  function foldOnEscape(event) {
    if (event.key !== 'Escape' || toggle.hidden || $('video-timing').hidden) return;
    event.preventDefault();
    event.stopPropagation();
    toggle.click();
    toggle.focus();
  }
  $('timing-bar').addEventListener('keydown', foldOnEscape);
  toggle.addEventListener('keydown', foldOnEscape);
}

function wireModeSwitch() {
  for (const mode of ['edit', 'watch']) {
    const button = $('mode-' + mode);
    button.addEventListener('click', () => {
      chosenMode.set(mode);
      if (root.dataset.mode !== mode) setMode(mode === 'watch');
    });
    button.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation(); // The same arrows seek from the editor surface.
      const next = event.key === 'Home' ? 'edit' : event.key === 'End' ? 'watch' : mode === 'edit' ? 'watch' : 'edit';
      const target = $('mode-' + next);
      target.focus();
      target.click();
    });
  }
}

// Pack natural button widths in DOM order, just as flex-wrap starts a new line.
function sticksFitRows(widths, gap, available, maxRows) {
  let rows = 0, used = 0;
  for (const width of widths) {
    if (width > available) return false;
    if (!rows || used + gap + width > available) {
      if (++rows > maxRows) return false;
      used = width;
    } else used += gap + width;
  }
  return true;
}

// Two even rows of equal columns, when the widest key fits a column; null otherwise (then the keys
// wrap in order, each at least its natural width).
function sticksGridColumns(widths, gap, available) {
  const columns = Math.ceil(widths.length / 2);
  if (columns < 2) return null;
  return columns * Math.max(...widths) + (columns - 1) * gap <= available ? columns : null;
}

function sticksPerPage(widths, gap, available, rem) {
  if (!widths.length) return 0;
  const widest = clamp(Math.max(...widths), 5.5 * rem, 10 * rem);
  return Math.max(1, Math.min(widths.length, Math.floor((available + gap) / (widest + gap))));
}

const stickPageStride = box => box.getBoundingClientRect().width + px(box, 'columnGap');
function scrollStickPage(box, page) {
  // The scrollport clamps the last, possibly overlapping page against its right edge.
  box.scrollTo({ left: page * stickPageStride(box), behavior: 'instant' });
}

// Keep the Tab stops even for clipped keys. A focused key reveals itself synchronously.
function syncStickEdge(box, focused) {
  const bounds = box.getBoundingClientRect();
  if (box.dataset.layout === 'pages') {
    if (focused) {
      const rect = focused.getBoundingClientRect();
      // Some browsers have already scrolled the focused key into view at a partial-page offset.
      const stride = stickPageStride(box);
      const aligned = Math.abs(box.scrollLeft - Math.round(box.scrollLeft / stride) * stride) <= 0.5
        || box.scrollLeft + box.clientWidth >= box.scrollWidth - 1;
      if (!aligned || rect.left < bounds.left - 0.5 || rect.right > bounds.right + 0.5) {
        const index = Array.prototype.indexOf.call(box.children, focused);
        if (index >= 0) scrollStickPage(box, Math.floor(index / Number(box.dataset.pageSize)));
      }
    }
    return;
  }
  if (focused) {
    const rect = focused.getBoundingClientRect();
    if (rect.left < bounds.left || rect.right > bounds.right) box.scrollBy({ left: rect.left - bounds.left, behavior: 'instant' });
  }
  for (const key of box.querySelectorAll('.stick')) {
    const rect = key.getBoundingClientRect();
    key.classList.toggle('clipped', rect.left < bounds.left - 0.5 || rect.right > bounds.right + 0.5);
  }
}
function pageSticks(box, forward) {
  if (box.dataset.layout === 'pages') {
    const page = Math.ceil((box.scrollLeft - 0.5) / stickPageStride(box));
    scrollStickPage(box, page + (forward ? 1 : -1));
    return;
  }
  const keys = [...box.querySelectorAll('.stick')];
  const { left, right } = box.getBoundingClientRect();
  // Start the next page at the first unseen key; end the previous one immediately before this page.
  const rects = keys.map(key => key.getBoundingClientRect());
  const previous = rects.findLast(rect => rect.left < left - 0.5);
  const target = forward ? rects.find(rect => rect.right > right + 0.5)
    : previous && rects.find(rect => rect.left >= previous.right - (right - left) - 0.5);
  if (target) box.scrollBy({ left: target.left - left, behavior: 'instant' });
}
// Measure against the space the row would have with both arrows folded. Otherwise the
// arrows' own width can keep them visible after the last key already fits.
function needsStickPages(portWidth, contentWidth, arrowSpace) {
  return contentWidth > portWidth + arrowSpace + 1;
}
function layoutMemberSticks(members, prev, next, recovered) {
  const gap = px(members, 'columnGap');
  const available = members.getBoundingClientRect().width + recovered;
  const previousPage = members.dataset.layout === 'pages'
    ? Math.ceil((members.scrollLeft - 0.5) / stickPageStride(members)) : 0;
  const firstKey = previousPage * (Number(members.dataset.pageSize) || 0);
  // Measure the original max-content buttons, even after a wrapped or equal-width layout.
  delete members.dataset.layout;
  const keys = [...members.children];
  const widths = keys.map(key => px(key, 'width'));
  const oneRow = sticksFitRows(widths, gap, available, 1);
  const wrap = !oneRow && keys.length <= 12 && sticksFitRows(widths, gap, available, 2);
  prev.hidden = next.hidden = oneRow || wrap;
  const columns = wrap ? sticksGridColumns(widths, gap, available) : null;
  if (columns) {
    members.style.setProperty('--stick-columns', String(columns));
    members.dataset.layout = 'grid';
  } else if (wrap) {
    keys.forEach((key, i) => key.style.setProperty('--stick-natural', widths[i] + 'px'));
    members.dataset.layout = 'wrap';
  } else if (!oneRow) {
    // Arrows are in place now. Size a page to the actual scrollport they leave.
    const port = members.getBoundingClientRect().width;
    const n = sticksPerPage(widths, gap, port, px(document.documentElement, 'fontSize'));
    members.style.setProperty('--stick-width', `calc((100% - ${(n - 1) * gap}px) / ${n})`);
    members.dataset.pageSize = String(n);
    members.dataset.layout = 'pages';
    scrollStickPage(members, Math.floor(firstKey / n));
  }
}

function wireSticksRow() {
  const row = $('stick-row'), all = $('sticks'), members = $('member-sticks'), prev = $('sticks-prev'), next = $('sticks-next'), toggle = $('sticks-toggle');
  // CSS pins the three kind keys in their own column where there is room. On a phone all keys scroll together.
  const scroller = () => getComputedStyle(members).display === 'contents' ? all : members;
  const syncEdges = () => {
    const box = scroller();
    prev.disabled = box.scrollLeft <= 0.5;
    next.disabled = box.scrollLeft + box.clientWidth >= box.scrollWidth - 1;
    syncStickEdge(box);
  };
  const sync = () => {
    const box = scroller();
    if (!box.clientWidth) {
      prev.hidden = true; next.hidden = true;
      if (box === members) for (const key of all.querySelectorAll('.clipped')) key.classList.remove('clipped');
      return;
    }
    const beside = !prev.hidden && getComputedStyle(row).display === 'flex';
    const recovered = beside ? prev.offsetWidth + next.offsetWidth + 2 * px(row, 'columnGap') : 0;
    if (box === members && !root.dataset.phone && root.dataset.mode === 'edit') {
      layoutMemberSticks(members, prev, next, recovered);
      for (const key of all.querySelectorAll('.clipped')) key.classList.remove('clipped');
    } else {
      delete members.dataset.layout;
      const over = needsStickPages(box.clientWidth, box.scrollWidth, recovered);
      prev.hidden = !over; next.hidden = !over;
      if (box === members) {
        for (const key of $('kind-sticks').children) key.classList.remove('clipped');
        $('word-tap').classList.remove('clipped');
      }
    }
    syncEdges();
  };
  prev.addEventListener('click', () => pageSticks(scroller(), false));
  next.addEventListener('click', () => pageSticks(scroller(), true));
  for (const box of [all, members]) box.addEventListener('scroll', syncEdges, { passive: true });
  all.addEventListener('focusin', event => {
    const box = scroller();
    if (box.contains(event.target)) syncStickEdge(box, event.target);
  });
  const observer = new ResizeObserver(() => {
    sync();
    const box = scroller();
    if (box.contains(document.activeElement)) syncStickEdge(box, document.activeElement);
  });
  for (const box of [all, members, row]) observer.observe(box);
  document.fonts?.addEventListener('loadingdone', () => { if (!root.dataset.phone) sync(); });
  new MutationObserver(sync).observe(all, { childList: true, subtree: true });
  const show = (open, save = true) => {
    const phone = !!root.dataset.phone && !!root.dataset.phSeg;
    const panel = root.dataset.phSeg === 'sticks' ? row : $('side-tabs');
    if (phone && !open && panel.contains(document.activeElement)) $('ph-fold').focus();
    toggle.setAttribute('aria-expanded', String(open));
    if (open) root.dataset.sticks = 'open';
    syncPhoneFold();
    const options = phone && save && panel.animate ? motionOptions('enter') : null;
    if (!options?.duration || !panel.clientHeight) finishPhoneFold();
    else {
      if (foldMove) foldMove.reverse();
      else {
        const frames = [{ transform: 'translateY(40%)', opacity: 0 }, { transform: 'none', opacity: 1 }];
        foldMove = panel.animate(open ? frames : frames.reverse(), { ...options, fill: 'both' });
        const move = foldMove;
        move.onfinish = () => { if (move === foldMove) finishPhoneFold(); };
      }
    }
    toggle.textContent = t(open ? 'editor.sticks.collapse' : 'editor.sticks.expand');
    if (save) storage.set(STICKS_KEY, open ? 'open' : 'collapsed');
    requestAnimationFrame(sync);
  };
  show(storage.get(STICKS_KEY) !== 'collapsed', false);
  toggle.addEventListener('click', () => show(!sticksOpen()));
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', event => {
    if (event.matches) { finishPhoneFold(); stopTabMove(); }
  });
}

/** A resize only changes the displayed value. Commit a preference at the end of a user gesture. */
function wireDivider(axis) {
  const horizontal = axis === 'x', pref = splitPrefs[axis];
  const split = $(horizontal ? 'splitter' : 'vsplitter');
  let dirty = false, drag = null;
  const adjust = value => {
    if (!(pref.space > 0)) return;
    pref.ratio = clamp(value, pref.min, pref.max) / pref.space;
    dirty = true;
    sizeVideo();
  };
  const finish = () => {
    if (dirty) storage.set(pref.key, pref.ratio ?? 'auto');
    dirty = false;
  };
  const reset = () => { pref.ratio = pref.initial; dirty = true; sizeVideo(); };
  const coord = event => horizontal ? event.clientX : event.clientY;
  split.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    split.focus();
    drag = { start: coord(event), value: pref.value, ratio: pref.ratio };
    split.setPointerCapture(event.pointerId);
  });
  split.addEventListener('pointermove', event => { if (drag && event.isPrimary) adjust(drag.value + coord(event) - drag.start); });
  split.addEventListener('pointercancel', () => {
    if (drag) { pref.ratio = drag.ratio; dirty = false; drag = null; sizeVideo(); }
  });
  split.addEventListener('lostpointercapture', () => { drag = null; finish(); });
  split.addEventListener('dblclick', () => { reset(); finish(); });
  const before = horizontal ? 'ArrowLeft' : 'ArrowUp', after = horizontal ? 'ArrowRight' : 'ArrowDown';
  const keys = [before, after, 'Home', 'End', 'Enter'];
  split.addEventListener('keydown', event => {
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Enter') { if (!event.repeat) reset(); return; }
    const step = px(document.documentElement, 'fontSize');
    adjust(event.key === 'Home' ? pref.min : event.key === 'End' ? pref.max : pref.value + (event.key === before ? -step : step));
  });
  split.addEventListener('keyup', event => { if (keys.includes(event.key)) finish(); });
  split.addEventListener('blur', finish);
}

async function loadDocument(draft, record = null, options = {}) {
  const prepared = await prepareDocument(record, options.leavingConfirmed);
  if (!prepared) return false;
  try {
    if (prepared.error || draft?.corrupt) throw Error();
    draft = prepared.record || draft;
    applyDocument(draft, prepared.record, options, prepared);
    if (prepared.busy) status(statusWord('editor.drafts.busy'));
    return true;
  } catch {
    documentDraft.discard(prepared);
    const blank = await prepareDocument(null, true);
    if (blank) {
      applyDocument(null, null, { deferVideo: options.deferVideo }, blank);
      rememberDocument({ blank: true });
    }
    status(statusWord('editor.status.draft.unreadable'), true);
    return false;
  }
}
function applyDocument(draft, record, { sameSong = false, deferVideo = false }, prepared) {
  const song = sameSong ? { ...chart().song, duration: duration() } : {};
  beginDocument();
  setLoadedLyrics('');
  state.heard = draft ? draft.heard !== false : hasAudio();
  state.watched = draft?.watched === true;
  useChart(draft ? { ...draft.chart, members: draft.chart.members || [] } : newChart(song),
    { compensation: draft ? E.clampedCompensation(draft.compensation) : undefined, quiet: true });
  state.member = chart().members.some(m => m?.id === draft?.member) ? draft.member : null;
  if (state.member) state.ed.selectMember(state.member);
  state.sourcePath = safeLibraryPath(draft?.sourcePath);
  state.sourceSha256 = /^[a-f0-9]{64}$/.test(draft?.sourceSha256) ? draft.sourceSha256 : null;
  const typed = draft?.grid;
  state.manualGrid = typed && typeof typed.audioName === 'string' && typed.duration > 0 &&
    S.gridFromBPM(typed.bpm, typed.anchor, typed.duration) ? typed : null;
  if (typeof draft?.lyricsText === 'string' && draft.lyricsText.trim()) {
    const meta = parsedLyrics(draft.lyricsText)?.meta;
    setLoadedLyrics(draft.lyricsText, L.restoredLyricsOwned(draft, meta, chart().song));
  } else if (draft) setLoadedLyrics(L.songLyrics(storage.get(LYRICS_KEY), L.songLyricsKey(chart().song)));
  documentDraft.open(record, { ...draftRecord(), ...(draft?.legacyDigest && { legacyDigest: draft.legacyDigest }) }, prepared);
  if (record?.sourcePath) relatedId = record.id;
  if (draft?.legacy) {
    documentDraft.change(draftRecord(), true);
    showDraftError(draft.error);
  }
  syncDraftSource();
  syncSource();
  renderAll();
  check();
  if (!deferVideo) openedDocumentAudio();
}

function safeLibraryPath(path) {
  return HO.validSourcePath(path) ? path : null;
}
async function fetchOriginal(path) {
  const reply = await fetch('/' + path.split('/').map(encodeURIComponent).join('/'), { credentials: 'omit' });
  if (!reply.ok) throw Error();
  const bytes = new Uint8Array(await reply.arrayBuffer());
  const result = cheer.parse(bytes, { sharedFile: false });
  if (!result.valid) throw Error();
  const digest = crypto.subtle ? new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)) : null;
  return { result, path, sha256: digest && [...digest].map(b => b.toString(16).padStart(2, '0')).join('') };
}
async function loadOriginal(path) {
  const token = openRequest;
  try {
    const source = await fetchOriginal(path);
    if (token !== openRequest) return;
    original = source;
    state.sourceChart = source.result.chart;
    shareIdsWanted = true;
    syncDraftSource();
    syncShareLink();
  } catch { /* The local copy remains usable offline. */ }
}
async function switchDraft(id) {
  const legacy = drafts.list().items.find(r => r.id === id && r.legacy);
  if (!await loadDocument(legacy, legacy ? null : { id })) return false;
  rememberDocument(legacy ? { id, legacyDigest: legacy.legacyDigest } : { id });
  if (state.sourcePath) loadOriginal(state.sourcePath);
  showPhoneEmpty(false);
  return true;
}
async function newDocument() {
  if (!await loadDocument(null, null, { sameSong: true })) return;
  if (root.dataset.mode !== 'edit') setMode(false);
  showPhoneEmpty(false);
  rememberDocument({ blank: true });
  for (const dialog of [$('more-dialog'), $('drafts-dialog')]) if (dialog.open) dialog.close();
  status(statusWord('editor.status.draft.created'), true, { brief: true });
}
function refreshDraftList(focus = null) {
  const { ok, items } = drafts.list();
  $('my-drafts').hidden = ok && !items.length;
  if (!$('drafts-dialog').open) return;
  const list = $('draft-list');
  const rows = items.map(d => {
    const selected = documentDraft.viewed?.id === d.id;
    const title = d.corrupt ? t('editor.drafts.corrupt') : d.chart.song.title || t('editor.drafts.untitled');
    const name = [title, d.chart?.song.artist].filter(Boolean).join(' · ');
    const time = Number.isFinite(d.updatedAt) && new Date(d.updatedAt);
    const open = h(d.corrupt ? 'span' : 'button', d.corrupt ? { class: 'draft-unreadable' } : {
      type: 'button', class: 'draft-open', 'aria-current': selected ? 'true' : null,
      onclick: async () => { if (await switchDraft(d.id)) $('drafts-dialog').close(); } },
      selected ? h('span', { 'aria-hidden': 'true' }, '✓ ') : '',
      selected ? h('span', { class: 'visually-hidden' }, t('editor.drafts.current') + ' ') : '', name,
      time && h('time', { datetime: time.toISOString() }, time.toLocaleString(document.documentElement.lang, { dateStyle: 'short', timeStyle: 'short' })));
    if (d.legacy) return h('li', { dataset: { id: d.id } }, open);
    const confirming = deleting?.id === d.id;
    const del = h('button', { type: 'button', class: 'danger', onclick: async () => {
      if (!confirming) { deleting = d; refreshDraftList(d.id); return; }
      const seen = deleting;
      const current = documentDraft.viewed?.id === d.id;
      if (current && !mayLeave()) return;
      const result = await documentDraft.remove(seen);
      deleting = null;
      if (result.ok && documentDraft.viewed?.id === d.id) {
        if (state.audioURL) dropAudio({ quiet: true });
        await loadDocument(null, null, { leavingConfirmed: true });
        rememberDocument({ blank: true });
      } else if (result.error === 'busy') status(statusWord('editor.drafts.deleteBusy'), true);
      else if (!result.ok && result.error === 'writeDenied') showDraftError(result.error);
      refreshDraftList(d.id);
    } }, t(confirming ? 'editor.drafts.confirm' : 'editor.drafts.delete'));
    const cancel = confirming && h('button', { type: 'button', onclick: () => { deleting = null; refreshDraftList(d.id); } }, t('editor.dialog.cancel'));
    return h('li', { dataset: { id: d.id } }, open, del, cancel);
  });
  if (!ok) rows.unshift(h('li', {}, t('editor.drafts.readDenied')));
  list.replaceChildren(...rows);
  if (focus) (rows.find(row => row.dataset.id === focus)?.children[1] || $('draft-new')).focus();
}
function wireDrafts() {
  const dialog = $('drafts-dialog');
  let opener;
  function showList(event) {
    closeMenu($('more-menu'));
    opener = event.currentTarget === $('my-drafts') ? $('more-button') : event.currentTarget;
    deleting = null;
    dialog.showModal();
    refreshDraftList();
    (dialog.querySelector('.draft-open') || $('draft-new')).focus();
  }
  $('my-drafts').addEventListener('click', showList);
  $('draft-manage').addEventListener('click', showList);
  dialog.addEventListener('close', () => { deleting = null; opener?.focus(); });
  dialog.addEventListener('cancel', event => {
    if (deleting) { event.preventDefault(); const id = deleting.id; deleting = null; refreshDraftList(id); }
  });
  $('draft-export').addEventListener('click', saveLocal);
  for (const id of ['new-chart', 'draft-new']) $(id).addEventListener('click', newDocument);
  $('draft-toggle').addEventListener('click', () => {
    closeMenu($('more-menu'));
    if (!documentDraft.viewed) switchDraft(relatedId);
    else if (original) openParsed(original.result, t('editor.draft.fromLibrary'), { ...original, library: true, related: relatedId });
  });
  $('more-menu').addEventListener('beforetoggle', event => { if (event.newState === 'open') refreshDraftList(); });
}

async function start() {
  const { wanted, path: requested } = lib.browse.editorLocation(location.search);
  const path = safeLibraryPath(requested);
  // Opened from a cover on the home page: the file opens to watch (setMode, once it is in), so the video area takes
  // that place now, under the cover, in the first frame (/editor/cover-sync.js holds it for this module).
  if (cover.holding() && !incomingHash && path && !hasAudio()) { root.dataset.mode = 'watch'; sizeVideo(); }
  const fetchJSON = async url => {
    try {
      const reply = await fetch(url);
      return reply.ok ? await reply.json() : null;
    } catch { return null; }
  };
  const [library, artists] = await Promise.all([fetchJSON('/spec/mix-library.json'), fetchJSON('/mix/artists.json')]);
  state.library = library && typeof library === 'object' ? library : { entries: [], sources: {} };
  state.artistMixes = artists && Array.isArray(artists.mixes) ? artists.mixes : [];
  let tab = null;
  try { tab = JSON.parse(sessionValue(D.TAB)); } catch { /* invalid tab history */ }
  let migration;
  try { migration = await navigator.locks?.request('cheerbook.editor.migrate.v2', drafts.migrate); }
  catch { /* Some private contexts prohibit locks. Legacy copies still have separate keys. */ }
  if (!migration) migration = await drafts.migrate();
  wire();
  const listing = drafts.list();
  const choice = D.choose(listing.items, tab?.original && !safeLibraryPath(tab.original) ? null : tab, path);
  let handed = false, chosenVideo = null, communityOpened = false;
  {
    const draft = (!tab && !path && migration.fallback) || choice.draft;
    const loaded = await loadDocument(draft, draft && !draft.legacy ? draft : null, { deferVideo: true });
    if (draft && loaded) {
      rememberDocument(draft.legacy ? { id: draft.id, legacyDigest: draft.legacyDigest } : { id: draft.id });
      if (state.sourcePath) loadOriginal(state.sourcePath);
      if (documentDraft.current && draft.chart.events.length) status(statusWord(draft.audioName ? 'editor.status.draft.restoredAudio' : 'editor.status.draft.restored',
        { count: draft.chart.events.length, name: draft.audioName }), false, { brief: !draft.audioName });
    } else if (loaded) {
      if (!choice.path) rememberDocument({ blank: true });
      status(statusWord('editor.status.draft.start'));
    }
    if (!listing.ok) showDraftError(listing.error);
    if (recoveringPayload && recoveringPayload !== incomingHash?.payload) handed = await receiveDraftPayload(recoveringPayload, true);
    if (incomingHash) handed = await receiveHash(incomingHash, true);
    else if (!recoveringPayload && choice.path) {
      if (draft) communityOpened = loaded;
      else {
        const token = openRequest;
        try {
          const source = await fetchOriginal(choice.path);
          if (token !== openRequest) return;
          communityOpened = await openParsed(source.result, t('editor.draft.fromLibrary'),
            { ...source, library: true, related: choice.related?.id, deferVideo: true });
        } catch {
          if (token !== openRequest) return;
          status(statusWord('editor.status.file.communityReadFailed'), true);
        }
      }
      if (communityOpened && !hasAudio()) {
        state.notice = 'community';
        setMode(true);
      }
      chosenVideo = communityOpened && playIntent && lib.browse.fromHome(document.referrer, location.origin)
        ? lib.browse.acceptIntent(playIntent, wanted, fileVideos(), arrivedAt) : null;
    }
  }
  refreshDraftList();
  const entry = V.entryMode({ phone: phoneDevice(), handoff: handed, community: communityOpened, stored: chosenMode.get(),
    hasContent: chart().events.length > 0 || lyricLines().length > 0 || !!preferredVideo() });
  if (entry === 'watch' && !communityOpened && !hasAudio() && !state.video) state.notice = 'community';
  // (Read from the switch: a cover may have marked the page watching ahead of setMode.)
  if (entry === 'watch' && $('mode-watch').getAttribute('aria-checked') !== 'true') setMode(true);
  else if (entry === 'edit' && root.dataset.mode !== 'edit') setMode(false);
  else if (entry === 'empty') showPhoneEmpty(true);
  check.flush();
  syncSource();
  renderAll();
  if (incomingHash?.kind === 'paste' && $('paste-dialog').open) {
    // On cancel the restored draft wins. A successful paste has already opened the new chart.
    const token = openRequest;
    $('paste-dialog').addEventListener('close', () => { if (token === openRequest) openedDocumentAudio(); }, { once: true });
  } else openedDocumentAudio(chosenVideo?.explicit && fileVideos()[chosenVideo.index], false);
  frame(true);
}

// Settles once start() has restored the draft; null afterwards.
let startup = start().finally(() => {
  startup = null;
  // Watching was taken ahead for a cover (start): a file that never opened goes back to editing.
  if ($('mode-watch').getAttribute('aria-checked') !== String(root.dataset.mode === 'watch')) setMode(false);
  cover.settle(state.video);
});
