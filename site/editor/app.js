// CheerBook web editor: plays a local audio file, shows lyrics as a scroll, records cheers with
// hold-to-record sticks and keys, inserts built-in MIX, analyses the beat in a worker, suggests MIX
// for lyric gaps, and checks the file as it changes. The rules are the shared modules in lib/
// (bundled as /editor/lib.js); this file only wires them to the page. Audio and lyrics never leave
// the browser, except that "在线查找" sends the song's title, artist and length to lrclib.net.
import lib from '/editor/lib.js';
import { setupSubmission } from '/editor/submission.js';
import { setupEditKey } from '/editor/editkey.js';
import { h, refreshLabels, formatTime, formatClock, debounce, storage, typingTarget } from '/editor/dom.js';
import { createTransport } from '/editor/timesource.js';
import { youtubeAPILoading } from '/editor/youtube.js';
import { cover } from '/editor/cover.js';
import { setupBilibiliEgg } from '/editor/bilibili-egg.js';
import { setupCalltableDialog } from '/editor/calltable-dialog.js';
import { setupCueFill } from '/editor/app-cue-fill.js';
import { setupSubtitleExport } from '/editor/subtitle-export.js';
import { setupVideoMemory } from '/editor/video-memory.js';
import { closeMenu } from '/editor/app-motion.js';
import { status, statusWord, refreshStatus, phoneToast } from '/editor/app-status.js';
import { syncTapButton, click, tapTempo, syncMetronomeTitle, adjustGrid, openGridDialog, gridAnchorHere, restoreAutoGrid, applyGridDialog, setCompensation, calibrate } from '/editor/app-beat.js';
import { syncModal } from '/editor/app-menus.js';
import { renderIssues, issueText, renderSelected, renderTimeline, rows, renderHeldTags, syncSuggestLabel, computeSuggestions, showPhoneEmpty } from '/editor/app-timeline.js';
import { syncPhone, phoneDevice, videoChoices, sizeVideo, syncTiming, syncPhoneMaking, syncPhoneFold, sticksOpen, wireModeSwitch, chosenMode, syncPhoneWatchRows, phoneLayout, wireLayout } from '/editor/app-phone.js';
import { keepSongLyrics, follow, renderBand, syncFocus, updateFill, resetBandKey, openLyrics, importLyricsFile, lookupLyrics, lyricsDocument, applyLyrics, lyricsBox, noteManualScroll, setLoadedLyrics, parsedLyrics } from '/editor/app-lyrics.js';
import { cancelWordTap, renderWordTap, pressWord, finishWordTap, wordTapEvent, startWordTap, resetWordTapKey, fitAllMix, wireWordTapNext } from '/editor/app-wordtap.js';
import { shareEditsPending, storeShareEdits, draftSnapshot, resetDraftLink, renderShare, syncShareLink, saveLocal, copyShareLink, shareLink, fileName, openDraftInLiveglow, loadPasted, receivePastedText, wireShare, wantShareIds, receiveHash } from '/editor/app-share.js';
import { memberColor, dropHeld, cycleMember, press, release, stickKeys, renderMembers, renderSticks, renderLibrary, resetLibraryKey, refreshStickWords, syncGroupPreset, addGroup, artistEntries, resetSticksKey, wireMemberOrder, removeMember, openCallNames, countCallNames, changeCallNameScript, applyCallNames, renameMember } from '/editor/app-members.js';
import { loadVideo, renderVideo, rememberVideo, manual, syncSource, manualStart, setStart, markName, fillLengthFromVideo, openChartVideo, renderFileVideoRow, forgetSourceKey, shareVideoRows, pickAudio, loadAudio, dropAudio, openVideoDialog, startExternal, changeBilibiliStart, typedVideoLink, renderVideoDialog, loadFromDialog, setMode, writeVideo, removeFileVideos, closeVideo, bilibiliLost, markStart, alignFirstLine, nudgeStart, fileStartFor, startWords, previewStart, wireStartEdit, markEnd, manualNudge, manualReset, firstLine, pastEnd, describeStart, songStartOf, fileVideos, preferredVideo } from '/editor/app-video.js';

const { drafts: D, cheer, editor: E, suggest: S, lyrics: L, messages: M, paths: P, lyricsview: V, mixes: MX, video: VD, namecall: N, handoff: HO, groups: G, watchview: W } = lib;

const OPENED_FILE = 'cheerbook.editor.opened-file.';
const LYRICS_NOTICE = 'cheerbook.editor.lyrics-not-remembered';
const NEW_SONG = "cheerbook.editor.new-song";
function sessionValue(key, value) {
  try {
    if (value === undefined) return sessionStorage.getItem(key);
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
    return true;
  } catch { return null; }
}

const incomingHash = HO.fromHash(location.hash);
const waitingHashes = incomingHash ? [incomingHash] : [];
let receiveArrival;
let heldSearch = location.search;
let reloading = false;
let navigating = false;
let documentDraft;
function checkDocumentAddress(persisted = false) {
  if (!persisted && location.search === heldSearch) return true;
  if (!reloading) {
    reloading = true;
    if (!persisted && documentDraft && !mayLeave()) {
      // A history traversal has already changed the URL. Staying here must
      // restore the identity of the document whose lock this page still owns.
      heldSearch = documentDraft.current ? draftURL(documentDraft.current) : heldSearch;
      history.replaceState(history.state, '', location.pathname + heldSearch);
      reloading = false;
      return false;
    }
    if (persisted && documentDraft?.viewed && !documentDraft.current) {
      history.replaceState({ detached: documentDraft.viewed.id }, '');
    }
    if (!persisted) navigating = true; // mayLeave already committed the fields and obtained consent.
    location.reload();
  }
  return false;
}
window.addEventListener('pageshow', event => { if (event.persisted) checkDocumentAddress(true); });
window.addEventListener('popstate', () => checkDocumentAddress());
window.addEventListener('hashchange', event => {
  if (!checkDocumentAddress()) return;
  const found = HO.fromHash(new URL(event.newURL).hash);
  if (found) {
    if (receiveArrival) receiveArrival(found);
    else waitingHashes.push(found);
  }
});

const draftURL = d => '?draft=' + encodeURIComponent(d.id) +
  (d.legacyDigest && d.legacy ? '&from=' + encodeURIComponent(d.legacyDigest) : '');

function identify(search, legacyText) {
  if (reloading) return;
  if (location.search !== search || legacyText !== history.state?.legacyText) {
    const url = location.pathname + search + location.hash;
    // For an unconverted v1 slot on HTTP, keep the raw comparison in this
    // history entry only. Neither the URL nor the request contains the chart.
    try { history.replaceState(legacyText ? {legacyText} : null, '', url); }
    catch { history.replaceState(null, '', url); }
  }
  heldSearch = location.search;
}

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
documentDraft = D.documentDraft(drafts, draftLocks);
let relatedId = null;
let relatedDraft = null;
let draftError = null;
let incomingError = null;
let failedImportIdentity = null;
let pageActive = true;
let deleting = null;
const REPO = 'https://github.com/alexpsz/cheerbook';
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
  // A community chart can play on the silent clock.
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


syncPhone();
// Liveglow runs on the Mac only: its link is hidden on a phone itself, not on a narrow computer window.
if (phoneDevice()) root.dataset.device = 'phone';
// ---------------------------------------------------------------------------------------------
// Time: the source plays in playback time; a cheer file is in cheer time (playback + offset).

const position = () => transport.position();
const chart = () => state.ed.chart;
const cheerTime = pos => pos + (chart().offset || 0);
const playbackTime = time => time - (chart().offset || 0);
// Before the song starts in a video (spec §3.6) nothing is under way, whatever the file's offset.
const songBegun = pos => !(pos < 0);
// The cheers in the list fill as they are shouted (app-cue-fill.js), on the time and by the rule the band is drawn with.
const cueFill = setupCueFill({ tint: memberColor, cheerAt: cheerTime, begun: songBegun });
// With a video the song's own length comes first: the video usually runs on past the song.
const duration = () => (transport.kind === 'video' ? chart().song.duration || transport.duration() : transport.duration() || chart().song.duration || 0);
const hasAudio = () => transport.kind === 'audio';
const lyricLines = () => (state.lyrics && state.lyrics.lines.filter(line => Number.isFinite(line.start))) || [];
const lyricTexts = () => (state.lyrics ? state.lyrics.lines.map(line => line.text) : []);
const spans = () => (lyricLines().length ? S.spans(state.lyrics) : []);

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

function showDraftError(error) {
  draftError = error;
  $('draft-failure').hidden = !error && !incomingError;
  $('draft-manage').hidden = error !== 'quota' && incomingError !== 'quota';
  $('draft-export').hidden = !error;
  $('draft-error-text').textContent = incomingError ? t('editor.drafts.incomingFailed') :
    error ? t(error === 'quota' ? 'editor.drafts.quota' : 'editor.drafts.failed') : '';
}

function saveNow() {
  if (!documentDraft.pending) return true;
  const result = documentDraft.flush();
  const current = documentDraft.current;
  if (current) {
    identify(draftURL(current));
    if (state.sourcePath) relatedId = current.id;
    syncDraftSource();
    $('my-drafts').hidden = false;
  }
  showDraftError(result.error || null);
  return result.ok;
}

const videoMemory = setupVideoMemory({ fields: () => [$('song-title'), $('song-artist')], write: () => rememberVideo() });
function finishSave() {
  videoMemory.settle();
  return saveNow();
}
const delayedSave = debounce(finishSave, 400);
function saveDraft(force = false) {
  if (!state.ed || navigating) return;
  const changed = documentDraft.change(draftRecord(), force);
  if (!changed && !documentDraft.pending) return;
  videoMemory.hold();
  // A first edit needs a durable ID immediately. Its song name can still be mid-input.
  if (!documentDraft.current) saveNow();
  delayedSave();
}

let composing = null;

function commitPendingFields() {
  const field = document.activeElement;
  if (composing) {
    const target = composing;
    composing = null;
    target.dispatchEvent(new Event('compositionend', { bubbles: true }));
  }
  if (field?.matches('input, textarea, select, [contenteditable]')) field.blur();
}
function flushPendingDraft() {
  if (!state.ed) return true;
  commitPendingFields();
  if (shareEditsPending) storeShareEdits();
  delayedSave.cancel();
  return finishSave();
}

function canLeave(retryIdentity = null) {
  return flushPendingDraft() && (!incomingError || (retryIdentity && retryIdentity === failedImportIdentity));
}

function mayLeave(retryIdentity = null) {
  return canLeave(retryIdentity) || confirm(t('editor.drafts.leave'));
}

function navigate(target, confirmed = false) {
  if (!confirmed && !mayLeave()) return false;
  if (state.ed && state.lyricsText.trim() && state.lyricsOwned && keepSongLyrics() === 'refused') {
    if (!sessionValue(LYRICS_NOTICE, '1')) alert(t('editor.drafts.lyrics'));
  }
  navigating = true;
  root.inert = true;
  location.assign(target);
  return true;
}

function syncDraftSource() {
  const local = !!documentDraft.viewed;
  $('draft-toggle').hidden = !relatedId || !state.sourcePath;
  $('draft-toggle').textContent = t(local ? 'editor.drafts.see' : 'editor.drafts.back');
  $('draft-toggle').disabled = local && !state.sourceChart;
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
/** The draft as this browser keeps it, from the editor as it is now. */
function draftRecord() {
  return {
    chart: chart(), ...(state.lyricsAssigned && { lyricsText: state.lyricsText }), lyricsOwned: state.lyricsOwned,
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

// 按歌记住的歌词（lib/lyrics.js songLyricsKey），只在这个浏览器里。
const LYRICS_KEY = 'cheerbook.editor.lyrics.v1';
// ---------------------------------------------------------------------------------------------
// Playback controls and the frame loop.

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
  const song = transport.kind === 'video' ? transport.shownSongTime() : pos;
  renderBand(song);
  renderBeatDot(pos);
  click.tick(pos);
  syncFocus(pos, { force, reposition });
  updateFill(pos);
  cueFill.update(song);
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

const SPRING = (() => {
  const spring = V.springEasing();
  const supported = typeof CSS !== 'undefined' && CSS.supports && CSS.supports('transition-timing-function', 'linear(0, 1)');
  return supported ? spring : { easing: 'cubic-bezier(0.22, 1, 0.36, 1)', duration: spring.duration };
})();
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
// Import, export and sharing.

function importCheer(file) {
  return bring(async () => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const parsed = cheer.parse(bytes, { sharedFile: false });
    if (parsed.valid) return { ...parsed, bytes, fileName: file.name };
    status(statusWord('editor.status.file.invalid', {
      source: `“${file.name}”`, issues: parsed.errors.slice(0, 2).map(issueText).join(' '),
    }), true);
  });
}

// Incoming files have their own identity, even while another import is decoding.
const arrivals = [];
async function bring(read) {
  const entry = { read };
  const completion = new Promise(resolve => { entry.done = resolve; });
  arrivals.push(entry);
  if (arrivals.length !== 1) return completion;
  while (arrivals.length) {
    const next = arrivals[0];
    let opened = false;
    try {
      const input = await next.read();
      if (input) {
        const { chart: incoming, source, grid, payload } = input;
        const bytes = input.bytes || new TextEncoder().encode(payload);
        const digest = await HO.sha256(bytes);
        const text = payload || new TextDecoder('utf-8', {ignoreBOM: true}).decode(bytes);
        const identity = digest || text;
        if (!mayLeave(identity)) continue;
        const approved = documentDraft.pendingContent;
        root.inert = true;
        const key = L.songLyricsKey(incoming.song);
        const lyricsText = key && state.lyricsAssigned && state.lyricsOwned && key === L.songLyricsKey(chart().song)
          ? state.lyricsText : L.songLyrics(drafts.json(LYRICS_KEY).value, key);
        const saved = await drafts.importDraft(digest, { chart: incoming,
          ...(input.warnings?.length && { importWarnings: input.warnings }), heard: true, ...(lyricsText && { lyricsText }), lyricsOwned: true,
          sourcePath: source?.path || null, sourceSha256: source?.sha256 || null,
          grid: grid && { ...grid, audioName: '', duration: incoming.song.duration } }, text);
        incomingError = saved.error || null;
        failedImportIdentity = incomingError ? identity : null;
        showDraftError(draftError);
        if (saved.ok) {
          opened = true;
          if (pageActive && !navigating && arrivals.length === 1 && (!payload || HO.fromHash(location.hash)?.payload === payload) && (!documentDraft.pending || documentDraft.pendingContent === approved || mayLeave(identity))) {
            if (payload) history.replaceState(null, '', location.pathname + location.search);
            if (input.fileName) sessionValue(OPENED_FILE + saved.value.id, input.fileName);
            navigate(draftURL(saved.value) + '&edit', true);
          }
        } else status(statusWord('editor.drafts.incomingFailed'), true);
      }
    } catch {
      status(statusWord('editor.status.file.communityReadFailed'), true);
    } finally {
      if (pageActive && !navigating) root.inert = false;
      next.done(opened);
      arrivals.shift();
    }
  }
  return completion;
}

function openedDocumentAudio(explicit, settle = true) {
  openChartVideo(explicit);
  if (settle) { cover.settle(state.video); frame(true); }
}

// ---------------------------------------------------------------------------------------------
// Keyboard: only while focus is not in a text field or dialog (shortcuts never steal typing).
// Space and Delete act on the editor only from the page itself, a timeline row or a cheer tag, so
// buttons, checkboxes and other controls keep their own keys.

const editorSurface = target => target === document.body || target === document.documentElement || !!target.closest('.row, .tag, .timeline');

function onEditorKey(type, handler, capture = false) {
  window.addEventListener(type, event => {
    if (!root.inert) handler(event);
  }, capture);
}

// While word tapping, Space (each word), T (end) and Esc (cancel) are caught before anything
// else, wherever focus is outside a text field, so a focused button is not pressed instead.
onEditorKey('keydown', event => {
  if (!state.wordTap || typingTarget(event.target) || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.code === 'Space') { event.preventDefault(); event.stopPropagation(); swallowSpaceUp = true; if (!event.repeat) pressWord(); }
  else if (event.code === 'KeyT') { event.preventDefault(); event.stopPropagation(); if (!event.repeat) finishWordTap(); }
  else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelWordTap(); }
}, true);
// The keyup of the press that ended the tapping comes after it ended: it must not press the button it lands on.
let swallowSpaceUp = false;
onEditorKey('keyup', event => {
  if (event.code === 'Space' && swallowSpaceUp) { swallowSpaceUp = false; event.preventDefault(); event.stopPropagation(); }
}, true);

onEditorKey('keydown', event => {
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
onEditorKey('keyup', event => {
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
  videoChoices?.render();
  syncShareLink();
}

// ---------------------------------------------------------------------------------------------
// Recompute language-dependent presentation. The document, player, history and input
// nodes keep their identities. The selected event may have an unfinished IME edit.
document.addEventListener('cb-locale-change', () => {
  syncPhone(true);
  if (!state.ed) return;
  resetWordTapKey();
  resetBandKey();
  resetLibraryKey();
  forgetSourceKey();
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
  $('notice-close').addEventListener('click', () => {
    state.notice = null;
    syncSource();
    $('more-button').focus();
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
    // Leaving the field: a video write held back while the name was typed is settled by the next save (video-memory.js).
    $(id).addEventListener('blur', () => delayedSave());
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
  $('cheer-file').addEventListener('change', event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (file) importCheer(file);
  });
  // More.
  $('open-more').addEventListener('click', () => { syncSongFields(); $('more-dialog').showModal(); });
  $('compensation').addEventListener('change', e => setCompensation(Number(e.target.value)));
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
      resetBandKey();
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
      resetSticksKey();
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
  wireWordTapNext();
  $('word-tap-finish').addEventListener('click', finishWordTap);
  $('word-tap-cancel').addEventListener('click', () => cancelWordTap());
  wireDrafts();
  $('copy-link').addEventListener('click', copyShareLink);
  setupSubtitleExport({ $, t, lib, chart, shareLink, describeStart, returnFocus: $('more-button'), songStart: () => (state.video ? songStartOf(state.video) : null), fileName: extension => fileName(chart().song).replace(/\.cheer\.json$/, extension) });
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
  wireShare(editKey, submission);
  document.addEventListener('compositionstart', event => { composing = event.target; });
  document.addEventListener('compositionend', () => { composing = null; });

}

function initializeEditor(draft, prepared, song = {}) {
  setLoadedLyrics('', true, false);
  state.heard = draft ? draft.heard !== false : hasAudio();
  state.watched = draft?.watched === true;
  useChart(draft ? { ...draft.chart, members: draft.chart.members || [] } : newChart(song),
    { compensation: drafts.compensation(), quiet: true });
  state.member = chart().members.some(m => m?.id === draft?.member) ? draft.member : null;
  if (state.member) state.ed.selectMember(state.member);
  state.sourcePath = safeLibraryPath(draft?.sourcePath);
  state.sourceSha256 = /^[a-f0-9]{64}$/.test(draft?.sourceSha256) ? draft.sourceSha256 : null;
  forgetSourceKey();
  const typed = draft?.grid;
  state.manualGrid = typed && typeof typed.audioName === 'string' && typed.duration > 0 &&
    S.gridFromBPM(typed.bpm, typed.anchor, typed.duration) ? typed : null;
  if (typeof draft?.lyricsText === 'string') {
    const meta = parsedLyrics(draft.lyricsText)?.meta;
    setLoadedLyrics(draft.lyricsText, L.restoredLyricsOwned(draft, meta, chart().song));
  } else {
    const text = L.songLyrics(drafts.json(LYRICS_KEY).value, L.songLyricsKey(chart().song));
    setLoadedLyrics(text, true, !!text);
  }
  documentDraft.open(prepared.record, draftRecord(), prepared);
  if (prepared.record?.sourcePath) relatedId = prepared.record.id;
  if (draft?.legacy) {
    documentDraft.change(draftRecord(), true);
    showDraftError(draft.error);
  }
  syncDraftSource();
  syncSource();
  renderAll();
  check();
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
  return { result, path, sha256: await HO.sha256(bytes) };
}
async function loadOriginal(path) {
  try {
    const source = await fetchOriginal(path);
    state.sourceChart = source.result.chart;
    wantShareIds();
    syncDraftSource();
    syncShareLink();
  } catch { /* The local copy remains usable offline. */ }
}
function newDocument() {
  if (!mayLeave()) return;
  const { title, artist } = chart().song;
  sessionValue(NEW_SONG, JSON.stringify({ title, artist, duration: duration() }));
  navigate('?new&edit', true);
}
function refreshDraftList(focus = null) {
  const { ok, items } = drafts.list();
  $('my-drafts').hidden = ok && !items.length;
  if (!$('drafts-dialog').open) return;
  const list = $('draft-list');
  const rows = items.map(d => {
    const selected = documentDraft.viewed?.id === d.id;
    const title = d.corrupt ? t('editor.drafts.corrupt') : d.chart.song.title || t('editor.drafts.untitled');
    // One display name for an artist everywhere (lib/groups.js): the list never shows the directory slug.
    const name = [title, d.chart?.song.artist && G.artistName(d.chart.song.artist)].filter(Boolean).join(' · ');
    const time = Number.isFinite(d.updatedAt) && new Date(d.updatedAt);
    const open = h(d.corrupt ? 'span' : 'a', d.corrupt ? { class: 'draft-unreadable' } : {
      href: draftURL(d), class: 'draft-open', 'aria-current': selected ? 'true' : null,
      onclick: event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button > 0) return;
        event.preventDefault();
        navigate(draftURL(d));
      } },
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
        sessionValue(NEW_SONG, null);
        navigate('?new', true);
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
    opener = event.currentTarget;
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
    navigate(documentDraft.viewed ? lib.browse.originalSearch(state.sourcePath, documentDraft.viewed.id) : draftURL(relatedDraft?.id === relatedId ? relatedDraft : { id: relatedId }));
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
  try {
    if (draftLocks) await draftLocks.request('cheerbook.editor.migrate.v2', drafts.migrate);
    else await drafts.migrate();
  } catch { await drafts.migrate(); }
  if (!pageActive) return;
  const params = new URLSearchParams(location.search);
  const listing = drafts.list();
  const proof = D.LEGACY.includes(params.get('draft')) && !params.has('from')
    ? await drafts.legacyProof(params.get('draft'), history.state?.legacyText) : null;
  // a published version named by its address does not depend on the local list (decided here only).
  const unlisted = !listing.ok && !params.has('original');
  const choice = unlisted && !params.has('new') && !params.has('draft') ? { error: 'readDenied' } : D.choose(listing.items, params, path, proof);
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
  let communityOpened = !!(choice.path && draft);
  let source;
  if (choice.path && !draft && !problem) {
    try {
      source = await fetchOriginal(choice.path);
      draft = { chart: source.result.chart, sourcePath: source.path, sourceSha256: source.sha256 };
      communityOpened = true;
    } catch { problem = 'link'; }
  }
  if (!pageActive) return;
  let song = {};
  if (params.has('new')) {
    try { song = JSON.parse(sessionValue(NEW_SONG)) || {}; } catch { /* invalid seed */ }
    sessionValue(NEW_SONG, null);
  }
  wire();
  try { initializeEditor(draft, prepared, song); }
  catch {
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
    relatedDraft = choice.related;
    relatedId = choice.related?.id;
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
  // warnings taken from the draft are shown once here or never, so they ride along with the error.
  if (problem || unlisted) {
    const word = statusWord(unlisted ? 'editor.drafts.readDenied' :
      problem === 'link' ? 'editor.drafts.badLink' : 'editor.status.draft.unreadable');
    status(() => [word(), ...notices].join(' '), true);
  }
  else if (prepared.busy) status(statusWord('editor.drafts.busy'));
  else if (fileName) status(statusWord('editor.status.file.opened', {
    source: fileName, count: chart().events.length, lyricsNote: '', tempo: '', notes: notices.join(' '),
  }), true, { kind: notices.length ? 'action' : 'done' });
  else if (notices.length) status(notices.join(' '), true);
  else if (draft && !source) status(statusWord(draft.audioName ? 'editor.status.draft.restoredAudio' : 'editor.status.draft.restored',
    { count: chart().events.length, name: draft.audioName }));
  else status(statusWord('editor.status.draft.start'));
  const chosenVideo = communityOpened && playIntent && lib.browse.fromHome(document.referrer, location.origin)
    ? lib.browse.acceptIntent(playIntent, wanted, fileVideos(), arrivedAt) : null;
  if (communityOpened) { state.notice = 'community'; setMode(true); }
  root.inert = false;
  receiveArrival = receiveHash;
  if (waitingHashes.length) {
    await Promise.all(waitingHashes.splice(0).map(receiveHash));
    if (navigating) return;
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
    $('paste-dialog').addEventListener('close', () => { if (!navigating) openedDocumentAudio(); }, { once: true });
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
  if (!navigating && !canLeave()) { event.preventDefault(); event.returnValue = ''; }
});

// Settles once start() has restored the draft; null afterwards.
let startup = start().finally(() => {
  startup = null;
  if (!state.ed) return;
  // Watching was taken ahead for a cover (start): a file that never opened goes back to editing.
  if ($('mode-watch').getAttribute('aria-checked') !== String(root.dataset.mode === 'watch')) setMode(false);
  cover.settle(state.video);
});

export { $, root, t, state, transport, S, duration, lyricLines, hasAudio, saveDraft, position, E, documentDraft, saveNow, V, W, chart, playbackTime, cueFill, seek, frame, changed, cheer, N, spans, commit, M, eventIndexOf, L, VD, SPRING, cheerTime, songBegun, drafts, LYRICS_KEY, updateSong, sourceUnchanged, bring, HO, fileWord, P, markExported, lyricTexts, REPO, G, MX, audio, renderAll, videoMemory, showRate, syncLineButtons, syncPlayLabel, setLoop };
