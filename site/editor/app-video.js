// Local audio, video players, source controls and video timing.
import { $, state, t, audio, transport, chart, cheer, updateSong, renderAll, VD, videoMemory, drafts, root, hasAudio, frame, duration, seek, position, playbackTime, showRate, syncLineButtons, syncPlayLabel, S, setLoop } from '/editor/app.js';
import { cancelWordTap } from '/editor/app-wordtap.js';
import { status, statusWord } from '/editor/app-status.js';
import { formatClock, formatTime, h, clear, setText } from '/editor/dom.js';
import { analyseBeat, syncTapButton, setGrid, handNote, typedForThisAudio, click } from '/editor/app-beat.js';
import { formatSignedStart, typedStart, parseSignedStart, startActions } from '/editor/videostart.js';
import lib from '/editor/lib.js';
import { px } from '/editor/app-motion.js';
import { focusField, videoChoices, sizeVideo, syncTiming, watchToolbar, syncPhoneMaking } from '/editor/app-phone.js';
import { bilibiliUnlocked, markBilibiliUnlocked } from '/editor/bilibili-egg.js';
import { watchBilibili } from '/editor/bilibili-bridge.js';
import { createYouTubePlayer } from '/editor/youtube.js';
import { createNiconicoPlayer } from '/editor/niconico.js';
import { dropHeld } from '/editor/app-members.js';
import { cover } from '/editor/cover.js';
import { renderShare } from '/editor/app-share.js';
import { issueText, renderSelected, renderTimeline } from '/editor/app-timeline.js';
import { changed } from '/editor/app-drafts.js';

// ---------------------------------------------------------------------------------------------
// Audio: local file only, played through a blob: URL; the beat is analysed in a worker.

export function pickAudio() { $('audio-file').click(); }

export async function loadAudio(file) {
  if (!file) return;
  state.deferredVideo = null;
  cancelWordTap(t('editor.status.words.sourceChanged'), 'action');
  closeVideo({ quiet: true });
  if (state.audioURL) URL.revokeObjectURL(state.audioURL);
  state.audioURL = URL.createObjectURL(file);
  state.audioName = file.name;
  audio.src = state.audioURL;
  status(statusWord('editor.status.audio.loading', { file: file.name }));
  const url = state.audioURL;
  const meta = await new Promise(resolve => {
    const done = () => { audio.removeEventListener('loadedmetadata', done); audio.removeEventListener('error', fail); resolve(true); };
    const fail = () => { audio.removeEventListener('loadedmetadata', done); audio.removeEventListener('error', fail); resolve(false); };
    audio.addEventListener('loadedmetadata', done);
    audio.addEventListener('error', fail);
  });
  if (url !== state.audioURL) return;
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

export const manual = () => (state.video && ((state.video.mode === 'bilibili' && !state.video.synced) || state.video.mode === 'external') ? state.video : null);
/** Whether the loaded video is the time: YouTube, or Bilibili while the visitor's script reports from it. */
const follows = video => !!video && !video.loading && (VD.followsByAPI({ platform: video.mode }) || (video.mode === 'bilibili' && video.synced === true));
export const platformName = link => (link.platform === 'youtube' ? 'YouTube' : link.platform === 'niconico' ? 'niconico' : 'Bilibili');

// The videos the cheer file itself carries (spec/README.md §3.6) that this page can play.
// Written into the file only when the maker asks ("附带到这份应援"); pasting and adjusting stay in this browser.
export const fileVideos = () => (Array.isArray(chart().videos) ? chart().videos : []).filter(entry => VD.linkFromFile(entry));
export const videoKinds = () => ({
  mv: t('editor.video.kind.mv'),
  audio: t('editor.video.kind.audio'),
  performance: t('editor.video.kind.performance'),
  live: t('editor.video.kind.live'),
  other: t('editor.video.kind.other'),
});
/** Where the song's 0 s is in the video now loaded: one value for what is shown, remembered and written (lib/video.js). */
export const songStartOf = video => VD.loadedSongStart(video, transport.videoOffset);
// A start in a sentence: "视频 0:12.3", or for a video that begins mid-song "−0:01.2（视频从歌曲 0:01.2 开始）".
export const startWords = start => start < 0
  ? t('editor.timing.signedMidSong', { offset: formatSignedStart(start), start: formatSignedStart(-start) })
  : t('editor.timing.signedStart', { start: formatSignedStart(start) });
export const describeStart = start => start < 0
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
export function fileVideoChoice(entry) {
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
  return lib.browse.recordKey(state.sourcePath, chart().song);
}

export function rememberVideo() {
  if (videoMemory.held()) return;
  const key = chartKey(), video = state.video;
  // Not while it is still loading: the start it will have is not in place yet.
  if (!key || !video || !video.link || video.mode === 'failed' || video.loading) return;
  // `custom`: the listener's own choice (another video, or another start than the file's), which then
  // comes before the file's videos next time; a video used as the file has it is not.
  const songStart = songStartOf(video);
  const entry = {
    link: video.link, offset: VD.followsByAPI(video.link) ? transport.videoOffset : 0, marked: video.marked === true, start: video.start ?? null,
    ...(video.mode === 'bilibili' ? { songStart } : {}), custom: !VD.matchesFile(video.link, songStart ?? 0, fileVideos()), v: VD.RECORD_VERSION, at: Date.now(),
  };
  drafts.updateJSON(VIDEOS_KEY, saved => {
    const all = lib.browse.cleanVideoHistory(saved);
    all[key] = entry;
    return Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 20));
  });
}

function rememberedVideo() {
  return lib.browse.savedRecord(drafts.json(VIDEOS_KEY).value, chartKey(), chart().song);
}

export function preferredVideo(files = fileVideos()) {
  const saved = rememberedVideo();
  if (!files.length) return saved && VD.videoWatchURL(saved.link) ? savedVideoChoice(saved) : null;
  const choice = lib.browse.cardChoice(files, saved);
  return choice.own ? savedVideoChoice(saved) : fileVideoChoice(files[choice.index]);
}

// Only a width-deferred load is retried by resize. Closing a player keeps its alignment for the menu.
export const videoFits = () => root.clientWidth >= px($('video-frame'), 'minWidth');
export function openChartVideo(explicitEntry) {
  if (state.video || hasAudio() || state.audioURL) return;
  const choice = explicitEntry ? fileVideoChoice(explicitEntry) : preferredVideo();
  if (!choice) return;
  if (videoFits()) loadVideo(choice.link, choice);
  else state.deferredVideo = choice;
}

export function openVideoDialog() {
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
export function changeBilibiliStart() {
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
export function typedVideoLink() {
  clearTimeout(videoLinkPause);
  renderVideoDialog({ typing: true });
  videoLinkPause = setTimeout(renderVideoDialog, 900);
}
export function renderVideoDialog({ typing = false } = {}) {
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

export function loadFromDialog() {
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
  const saved = rememberedVideo(), files = fileVideos();
  const choice = VD.pastedVideoChoice({ link, typedStart: start, changing: state.changingStart, saved, fileVideos: files });
  if (choice.kind === 'file') {
    const file = fileVideoChoice(files[choice.index]);
    loadVideo(file.link, { ...file, fromFile: false });
    return;
  }
  if (choice.kind === 'saved') {
    loadVideo(link, savedVideoChoice(saved));
    return;
  }
  loadVideo(link, { start, fromFile: state.changingStart && state.video?.fromFile && VD.sameVideo(state.video.link, link) });
}

/**
 * Loads the video of a link that lib/video.js has read (never a string the visitor typed).
 * `start` is where Bilibili's player should open; `offset` and `marked` restore a YouTube start.
 */
export async function loadVideo(link, { start = null, offset = null, marked = false, songStart = null, fromFile = false } = {}) {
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
    // Its start already in place, the video needs nothing from the maker: nothing is said, and
    // what the line said before it loaded ("选择本地音频…") goes.
    if (video.marked) { status('', false, { kind: 'done' }); return; }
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
    status(() => t(key, { platform: platformName(link), count: Math.round(extra), mark: markName() }), true, { kind: 'done' });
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
export function fillLengthFromVideo(seconds) {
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
export function bilibiliLost(video, messageKey, kind = 'action') {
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
export function startExternal() {
  closeVideo({ quiet: true });
  if (hasAudio()) dropAudio({ quiet: true });
  state.video = { mode: 'external', link: null, phase: 'standby', nudge: 0 };
  state.resumeVideo = state.deferredVideo = null;
  restAtStart();
  syncSource();
  renderVideo();
  status(statusWord(transport.ready ? 'editor.status.video.externalReady' : 'editor.status.video.externalNeedDuration'), true);
}

export function currentVideoChoice(video) {
  if (!video.link) return null;
  const timing = transport.kind === 'video' ? { offset: transport.videoOffset, marked: video.marked } : video.again;
  return { ...timing, link: video.link, fromFile: video.fromFile, start: video.start, songStart: video.synced ? transport.videoOffset : video.songStart };
}

/** Empties the video area, but for the home page's cover while it still holds the place (the same node, so it keeps focus). */
function clearVideoFrame() {
  for (const child of [...$('video-frame').childNodes]) if (!cover.owns(child)) child.remove();
}

export function closeVideo({ quiet = false, keepWordTap = false } = {}) {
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
  fixRate(false);
  syncSource();
  renderVideo();
  frame(true);
  if (!quiet) {
    status(statusWord(video.link ? 'editor.status.video.closed' : 'editor.status.video.manualEnded'), true, { brief: true });
    $('more-button').focus();
  }
}

/** "开始" when the song starts; with `line` (synced lyrics' first sung line), "首句起跑" as that line begins. */
export function manualStart(line = null) {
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
export function manualNudge(delta) {
  const hand = manual();
  if (!hand || hand.phase !== 'running') return;
  hand.nudge = Math.round((hand.nudge + delta) * 10) / 10;
  seek(position() + delta);
  renderVideo();
}

export function manualReset() {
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
export const firstLine = () => VD.firstSungLine(state.lyrics);
/** The main timing action's name, as the status messages refer to it. */
export const markName = () => t(firstLine() ? 'editor.timing.alignFirstLine' : 'editor.timing.markStart');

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
export function markStart() { pressStart(null); }
/** YouTube with synced lyrics: the first sung line begins where the video is now. */
export function alignFirstLine() {
  const line = firstLine();
  if (!line) { status(statusWord('editor.status.video.noFirstLine'), true); return; }
  pressStart(line);
}
/** The song's 0 s in the video (negative: the video begins after it); every change goes through here. */
export function setStart(seconds) {
  const video = state.video;
  if (!video || transport.kind !== 'video') return;
  transport.setVideoOffset(Math.round(seconds * 1000) / 1000);
  video.marked = transport.videoOffset !== 0;
  afterOffset();
}
export function nudgeStart(delta) {
  if (transport.kind !== 'video') return;
  setStart(transport.videoOffset + delta);
}
/** The start the cheer file gives this video, when it gives one. */
export function fileStartFor(video) {
  const entry = video && video.link ? fileVideos().find(item => VD.sameVideo(item, video.link)) : null;
  return entry ? VD.fileStart(entry) : null;
}
/** "从起点前 2 秒试听": plays from just before the song's 0 s, to hear whether the clock passes 0:00 with the first note. */
export function previewStart() {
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

export function wireStartEdit() {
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
export function pastEnd(seconds) {
  const late = chart().events.filter(event => event.end > seconds + 5);
  if (!late.length) return '';
  const last = Math.max(...late.map(event => event.end));
  return t('editor.timing.pastEnd', { count: late.length, end: formatTime(playbackTime(last)) });
}

/** YouTube, while making a cheer: the song ends where the video is now. */
export function markEnd() {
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

export function renderVideo() {
  const video = state.video;
  // The home page's cover keeps the video area open until the player takes over (/editor/cover.js).
  const covered = cover.track(video);
  $('video-panel').hidden = !video && !covered;
  renderFileVideoRow();
  videoChoices?.render();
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
  fixRate(!!hand || oneSpeed);
  syncLineButtons();
  syncTiming();
  syncPlayLabel();
  requestAnimationFrame(sizeVideo);
}

/** The speed stays at 1× for a video the page cannot slow (timed by hand, or niconico's one-speed player). The
    control itself says so, on hover and to a screen reader, and nothing else does. */
function fixRate(fixed) {
  const rate = $('rate'), field = $('rate-field'), why = fixed ? t('editor.transport.rateFixed') : null;
  rate.disabled = fixed;
  if (why) rate.setAttribute('aria-description', why); else rate.removeAttribute('aria-description');
  // A disabled button gets no pointer events in some browsers: the hover text sits on its field.
  if (why) field.setAttribute('title', why); else field.removeAttribute('title');
}

/** Whether the loaded video is written into the cheer file, and the buttons to write or remove it. */
export function renderFileVideoRow() {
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
  setText(attach, t(present ? 'editor.video.attachment.update' : 'editor.video.attachment.attach'));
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
    setText($('share-video-attach'), attach.textContent);
    $('share-video-attach').hidden = attach.disabled;
    setText($('share-video-skip'), t(present ? 'editor.video.attachment.skipUpdate' : 'editor.video.attachment.skipAttach'));
  }
  // Under the buttons only why attaching cannot be done. What attaching publishes is said where the file is
  // shared or submitted (the share dialog's list, the privacy page), not while playing or making.
  const fileState = $('video-file-state');
  fileState.textContent = !written && (!writable || full) ? hint.textContent : '';
  fileState.hidden = !fileState.textContent;
}

/** "附带到这份应援": the loaded video and its start go into the file, as one step that can be undone. */
export function writeVideo() {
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
export function removeFileVideos(matches) {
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
    setText(label, text);
    if (kind && kind.value !== (video.kind || '')) kind.value = video.kind || '';
  }
  return { entry, element: h('li', {}, label, kind, remove), kind, update, relabel };
}

export let shareVideoRows = [];
/** The list keeps the draft's indices and keeps its controls while only their values change. */
export function renderShareVideos(issues) {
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
export function dropAudio({ quiet = false } = {}) {
  cancelWordTap(null);
  if (state.worker) { state.worker.terminate(); state.worker = null; }
  state.analysisRun++;
  // The clock takes over from where the audio was, so it is asked before the file is let go.
  transport.useSilent(chart().song.duration || 0);
  if (state.audioURL) URL.revokeObjectURL(state.audioURL);
  state.audioURL = null;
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
export function syncSource() {
  if (!state.ed) return;
  if (!hasAudio() && transport.kind !== 'video') {
    const length = chart().song.duration || 0;
    if (transport.kind !== 'silent' || transport.duration() !== length) transport.useSilent(length);
  }
  const ready = transport.ready;
  const video = state.video;
  const key = [transport.kind, ready, duration(), state.notice, !!state.lyrics, video && video.mode, video && video.phase, video && video.synced, videoChoices?.key(transport.kind)].join(':');
  if (key === sourceKey) return;
  sourceKey = key;
  for (const id of ['play', 'seek']) $(id).disabled = !ready;
  syncLineButtons();
  $('seek').max = String(duration());
  $('total-time').textContent = formatClock(duration());
  $('grid-set').hidden = !ready;
  $('source').hidden = !ready;
  videoChoices?.label(ready, transport.kind);
  $('source').textContent = hasAudio() ? t('editor.transport.sourceAudio') : transport.kind === 'video' ? platformName(video.link)
    : video && video.mode === 'bilibili' ? t('editor.transport.sourceBilibili') : video && video.mode === 'external' ? t('editor.transport.sourceExternal') : t('editor.transport.sourceSilent');
  $('source-silent').hidden = !hasAudio();
  $('song-duration').readOnly = hasAudio();
  const notice = $('notice');
  notice.hidden = !(state.notice === 'community' && !hasAudio() && !video && ready);
  syncPlayLabel();
  root.dataset.ready = String(ready || !!state.lyrics);
  if (ready && !state.grid && typedForThisAudio()) {
    const typed = S.gridFromBPM(state.manualGrid.bpm, state.manualGrid.anchor, duration());
    if (typed) setGrid(typed, () => handNote(typed));
  }
}

export function setMode(watching) {
  dropHeld(t('editor.status.recording.cancelled'), 'done');
  if (watching) cancelWordTap(null);
  root.dataset.mode = watching ? 'watch' : 'edit';
  watchToolbar?.sync(); // At once: a choice made in the "更多" menu takes the menu away and puts its control back on the line, before the menu's own closing starts.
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

export function forgetSourceKey() { sourceKey = ''; }
