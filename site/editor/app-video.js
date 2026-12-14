// Local audio, video players, source controls and video timing.
import {
  needsRender,
  $,
  state,
  t,
  audio,
  transport,
  chart,
  cheer,
  changeFields,
  missingSongFields,
  updateSong,
  renderWithSource,
  layoutTimeline,
  VD,
  videoMemory,
  drafts,
  root,
  hasAudio,
  frame,
  duration,
  seek,
  position,
  playbackTime,
  showRate,
  syncLineButtons,
  syncPlayLabel,
  S,
  setLoop,
  firstLine,
} from '/editor/app.js';
import { cancelWordTap } from '/editor/app-wordtap.js';
import { notify, status, statusWord } from '/editor/app-status.js';
import { formatClock, formatTime, h, clear, setText, optionalAttribute } from '/editor/dom.js';
import { analyseBeat, clearTempoTaps, setGrid, handNote, typedForThisAudio, click } from '/editor/app-beat.js';
import { formatSignedStart, typedStart, startActions } from '/editor/videostart.js';
import lib from '/editor/lib.js';
import { takeKey, px } from '/editor/app-motion.js';
import {
  focusField,
  videoChoices,
  sizeVideo,
  syncTiming,
  watchToolbar,
  syncPhoneMaking,
  chooseOne,
} from '/editor/app-phone.js';
import { bilibiliUnlocked, markBilibiliUnlocked } from '/editor/bilibili-egg.js';
import { watchBilibili } from '/editor/bilibili-bridge.js';
import { createYouTubePlayer } from '/editor/youtube.js';
import { createNiconicoPlayer } from '/editor/niconico.js';
import { dropHeld } from '/editor/app-members.js';
import { cover } from '/editor/cover.js';
import { renderShare } from '/editor/app-share.js';
import { issueText, renderSelected } from '/editor/app-timeline.js';
// Audio: local file only, played through a blob: URL; the beat is analysed in a worker.
export async function loadAudio(file) {
  if (!file) return;
  state.deferredVideo = null;
  cancelWordTap(t('editor.status.words.sourceChanged'), 'action');
  closeVideo({ quiet: true });
  if (state.audioURL) URL.revokeObjectURL(state.audioURL);
  Object.assign(state, { audioURL: URL.createObjectURL(file), audioName: file.name });
  audio.src = state.audioURL;
  notify.info('editor.status.audio.loading', { file: file.name });
  const url = state.audioURL,
    meta = await new Promise(resolve => {
      const done = event => {
        audio.removeEventListener('loadedmetadata', done);
        audio.removeEventListener('error', done);
        resolve(event.type === 'loadedmetadata');
      };
      audio.addEventListener('loadedmetadata', done);
      audio.addEventListener('error', done);
    });
  if (url !== state.audioURL) return;
  if (!meta) {
    notify.action('editor.status.audio.unsupported');
    dropAudio({ quiet: true }); // The element now points at a file it cannot play, whatever it played before.
    return;
  }
  transport.useAudio();
  transport.setRate(playRate());
  const song = chart().song,
    { title, artist } = guessSong(file.name),
    edits = missingSongFields(title, artist);
  let mismatch = '';
  if (!song.duration || !chart().events.length) edits.duration = cheer.roundSeconds(audio.duration);
  else if (!cheer.durationMatches(song, audio))
    mismatch = t('editor.status.audio.durationMismatch', {
      chartDuration: formatClock(song.duration),
      audioDuration: formatClock(audio.duration),
    });
  updateSong(edits);
  if (mismatch) status(mismatch, true);
  renderWithSource();
  analyseBeat(file);
}
/** "Artist - Title.mp3" → both; otherwise the file name is the title. */
function guessSong(name) {
  const base = name
      .replace(/\.[^.]+$/, '')
      .replace(/^\d{1,3}[\s._-]+/, '')
      .trim(),
    parts = base.split(/\s+[-–—]\s+/);
  return parts.length === 2 ? { artist: parts[0].trim(), title: parts[1].trim() } : { title: base };
}
/** Bilibili starts on the manual clock. An optional user script can later supply player time. */
export function manual() {
  const video = state.video;
  return video?.mode === 'external' || (video?.mode === 'bilibili' && !video.synced) ? video : null;
}
const VIDEOS_KEY = lib.browse.HISTORY_KEY;
export const platformName = ({ platform }) =>
  Object.hasOwn(lib.browse.SITE_NAMES, platform) ? lib.browse.SITE_NAMES[platform] : 'Bilibili';
/** The site a video is on, as its name says it: a Bilibili page past the first says which. */
export const siteName = link =>
  link.platform === 'bilibili' && link.page > 1
    ? t('editor.video.platformPage', { platform: platformName(link), page: link.page })
    : platformName(link);
/** The share list includes broken entries so the author can remove them. Players use only valid links. */
const chartVideos = () => (state.ed && Array.isArray(chart().videos) ? chart().videos : []);
const playableVideos = lib.cheer.rowView(['platform', 'id', 'page', 'start', 'kind'], (files, fixed) => {
  const playable = files.filter(VD.linkFromFile);
  return fixed ? Object.freeze(playable) : playable;
});
export const fileVideos = () => playableVideos(chartVideos());
export const videoKinds = () => lib.browse.videoKindNames(t, 'editor');
/** Where the song's 0 s is in the video now loaded: one value for what is shown, remembered and written (lib/video.js). */
export const songStartOf = video => VD.loadedSongStart(video, transport.videoOffset);
// A start in a sentence: "视频 0:12.3", or for a video that begins mid-song "−0:01.2（视频从歌曲 0:01.2 开始）".
export const startWords = start =>
  start < 0
    ? t('editor.timing.signedMidSong', { offset: formatSignedStart(start), start: formatSignedStart(-start) })
    : t('editor.timing.signedStart', { start: formatSignedStart(start) });
export const describeStart = start =>
  start < 0
    ? t('editor.timing.videoStartsAt', { start: formatTime(-start) })
    : t('editor.timing.songStartsAt', { start: formatTime(start) });
const videoDescription = (link, seconds, kind) =>
  t(kind ? 'editor.video.descriptionWithKind' : 'editor.video.description', {
    site: siteName(link),
    start: describeStart(seconds),
    kind,
  });
export function fileVideoChoice(entry, fromFile = true) {
  const link = VD.linkFromFile(entry),
    start = VD.fileStart(entry);
  return VD.followsByAPI(link)
    ? { link, fromFile, offset: start, marked: start !== 0 }
    : { link, fromFile, start: start > 0 ? Math.floor(start) : null, songStart: start };
}
const savedVideoChoice = (saved, link = saved.link) => ({
  link,
  marked: saved.marked === true,
  offset: Number.isFinite(saved.offset) ? saved.offset : 0,
  start: Number.isInteger(saved.start) && saved.start > 0 ? saved.start : null,
  songStart: Number.isFinite(saved.songStart) ? saved.songStart : null,
});
/** What a remembered video is kept under: the community file, or the song when it has a name. */
const chartKey = () => lib.browse.recordKey(state.sourcePath, chart().song);
export function rememberVideo() {
  if (videoMemory.held()) return;
  const key = chartKey(),
    video = state.video;
  if (!key || !video?.link || video.mode === 'failed' || video.loading) return;
  const songStart = songStartOf(video); // A personal choice takes priority over the file only while its video or start differs.
  const entry = {
    link: video.link,
    offset: VD.followsByAPI(video.link) ? transport.videoOffset : 0,
    marked: video.marked === true,
    start: video.start ?? null,
    ...(video.mode === 'bilibili' ? { songStart } : {}),
    custom: !VD.matchesFile(video.link, songStart ?? 0, fileVideos()),
    v: VD.RECORD_VERSION,
    at: Date.now(),
  };
  drafts.updateJSON(VIDEOS_KEY, saved => {
    const all = lib.browse.cleanVideoHistory(saved);
    all[key] = entry;
    return Object.fromEntries(
      Object.entries(all)
        .sort((a, b) => b[1].at - a[1].at)
        .slice(0, 20)
    );
  });
}
const rememberedVideo = () => lib.browse.savedRecord(drafts.json(VIDEOS_KEY).value, chartKey(), chart().song);
export function preferredVideo(files = fileVideos()) {
  const saved = rememberedVideo();
  if (!files.length) return saved && VD.videoWatchURL(saved.link) ? savedVideoChoice(saved) : null;
  const choice = lib.browse.cardChoice(files, saved);
  return choice.own ? savedVideoChoice(saved) : fileVideoChoice(files[choice.index]);
}
/** Only a width-deferred load is retried by resize. Closing a player keeps its alignment for the menu. */
export const videoFits = () => root.clientWidth >= px($('video-frame'), 'minWidth');
export function openChartVideo(explicitEntry) {
  if (state.video || hasAudio() || state.audioURL) return;
  const choice = explicitEntry ? fileVideoChoice(explicitEntry) : preferredVideo();
  if (!choice) return;
  if (videoFits()) loadVideo(choice.link, choice);
  else state.deferredVideo = choice;
}
/** The video dialog: empty for a link to paste, or on `video` (the loaded one) with its start filled in and selected. */
function showVideoDialog(video = null) {
  state.changingStart = !!video;
  $('video-link').value = video ? VD.videoWatchURL(video.link) || '' : '';
  $('video-start').value = video && video.start ? formatClock(video.start) : '';
  renderVideoDialog();
  $('video-dialog').showModal();
  focusField($(video ? 'video-start' : 'video-link'), { select: !!video });
}
export function openVideoDialog() {
  showVideoDialog();
}
/** Reopen Bilibili with its current start so manual playback can resume at a different point. */
export function changeBilibiliStart() {
  if (state.video?.mode === 'bilibili') showVideoDialog(state.video);
}
let videoLinkPause = 0; // Show recognized links immediately. Delay errors until typing stops or the field loses focus.
export function typedVideoLink() {
  clearTimeout(videoLinkPause);
  renderVideoDialog({ typing: true });
  videoLinkPause = setTimeout(renderVideoDialog, 900);
}
export function renderVideoDialog({ typing = false } = {}) {
  if (typing !== true) clearTimeout(videoLinkPause);
  const text = $('video-link').value.trim(),
    found = text ? VD.parseVideoLink(text) : null,
    ok = !!found && found.ok,
    bilibili = ok && found.platform === 'bilibili';
  $('video-load').disabled = !ok;
  showControls(bilibili, 'video-start-row', 'video-start-note');
  if (!bilibili) $('video-start').value = '';
  else if (!$('video-start').value && found.start) $('video-start').value = formatClock(found.start);
  $('video-recognized').textContent =
    !text || (!ok && typing === true)
      ? ''
      : !ok
        ? t(found.reason === 'shortLink' ? 'editor.video.dialog.shortLink' : 'editor.video.dialog.unknownLink')
        : bilibili
          ? t(bilibiliUnlocked() ? 'editor.video.dialog.bilibiliAuto' : 'editor.video.dialog.bilibiliManual')
          : t(found.platform === 'niconico' ? 'editor.niconico.recognized' : 'editor.video.dialog.youtube');
  return ok ? found : null;
}
export function loadFromDialog() {
  const link = renderVideoDialog();
  if (!link) return;
  let start = null;
  if (link.platform === 'bilibili' && $('video-start').value.trim()) {
    start = lib.editor.parseVideoStart($('video-start').value);
    if (start === null) {
      $('video-recognized').textContent = t(
        state.changingStart ? 'editor.video.dialog.invalidRestart' : 'editor.video.dialog.invalidStart'
      );
      return;
    }
  }
  $('video-dialog').close('load');
  const saved = rememberedVideo(),
    files = fileVideos(),
    changing = state.changingStart; // Reuse local then file time on paste. A cleared restart is 0.
  const choice = VD.pastedVideoChoice({ link, typedStart: start, changing, saved, fileVideos: files });
  const request =
    choice.kind === 'file'
      ? fileVideoChoice(files[choice.index], false)
      : choice.kind === 'saved'
        ? savedVideoChoice(saved, link)
        : { link, start, fromFile: changing && state.video?.fromFile && VD.sameVideo(state.video.link, link) };
  loadVideo(request.link, request);
}
/** Links are already validated. Bilibili opens at a whole second, but songStart can be negative. */
export async function loadVideo(
  link,
  { start = null, offset = null, marked = false, songStart = null, fromFile = false } = {}
) {
  if (!videoFits()) return notify.action('editor.status.video.tooNarrow');
  replaceSource(true);
  if (link.platform === 'bilibili') {
    const src = VD.bilibiliEmbedURL(link, start === null ? {} : { start });
    if (!src) return;
    // The frame may run its player and open Bilibili in a new tab, but can never navigate this page away.
    const player = h('iframe', {
      src,
      title: t('editor.video.bilibiliFrame'),
      allow: 'fullscreen; encrypted-media; picture-in-picture',
      allowfullscreen: true,
      sandbox: 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation',
    });
    clear($('video-frame')).append(player);
    const video = manualVideo({
      mode: 'bilibili',
      link,
      fromFile,
      start,
      songStart: Number.isFinite(songStart) ? songStart : (start ?? 0),
    });
    video.bridge = watchBilibili(player, link, {
      // Hand timing first; the visitor's own script, if any, answers from inside the player.
      notify: name => transport.notify(name),
      onSync: source => bilibiliSynced(video, source),
      onLost: () => bilibiliLost(video, 'editor.status.video.bilibiliDisconnected'),
      onBlocked: () => notify.action('editor.status.video.blocked'),
      onStall: () => {
        const dropped = letGoRecording();
        if (dropped) notify.action('editor.status.video.stalled', { dropped });
      },
    });
    beginManual();
    if (!transport.ready) return notify.done('editor.status.video.bilibiliNeedDuration');
    if (video.songStart < 0)
      return notify.done('editor.status.video.bilibiliMidSong', { lead: formatTime(-video.songStart) });
    return notify.done('editor.status.video.bilibiliReady');
  }
  // `again` is what a retry needs, so a start marked earlier survives a failed load.
  const video = { mode: link.platform, link, fromFile, loading: true, marked: false, again: { offset, marked } };
  state.video = video;
  renderVideo();
  try {
    const from = offset ?? link.start ?? 0;
    const events = {
      notify: name => transport.notify(name),
      current: () => state.video === video,
      onError: kind => videoFailed(video, kind),
    };
    const player =
      video.mode === 'niconico'
        ? await loadNiconico(video, from, events)
        : await createYouTubePlayer($('video-frame'), link.id, { start: from, ...events });
    if (state.video !== video) {
      player.destroy();
      return;
    }
    video.loading = false;
    followPlayer(video, player, from, marked);
    const extra = player.duration() - (chart().song.duration || 0);
    if (video.marked) {
      status('', false, { kind: 'done' });
      return;
    }
    const collapsed = root.dataset.timing === 'collapsed',
      longer = chart().song.duration > 0 && extra >= 2;
    const key = [
      ['editor.status.video.youtubeSongStart', 'editor.status.video.youtubeSongStartCollapsed'],
      ['editor.status.video.youtubeFirstLine', 'editor.status.video.youtubeFirstLineCollapsed'],
      ['editor.status.video.youtubeLongSongStart', 'editor.status.video.youtubeLongSongStartCollapsed'],
      ['editor.status.video.youtubeLongFirstLine', 'editor.status.video.youtubeLongFirstLineCollapsed'],
    ][(longer ? 2 : 0) + (firstLine() ? 1 : 0)][collapsed ? 1 : 0];
    status(() => t(key, { platform: platformName(link), count: Math.round(extra), mark: markName() }), true, {
      kind: 'done',
    });
  } catch (error) {
    videoFailed(video, error?.message);
  }
}
function followPlayer(video, player, from, marked = false) {
  // Set duration before switching clocks. Starts beyond it refer to older uploads.
  video.player = player;
  const length = player.duration(),
    stale = length > 0 && from >= length;
  if (stale && video.mode === 'bilibili') {
    Object.assign(video, { songStart: 0, start: null });
    player.seek(0);
  }
  const offset = stale ? 0 : from;
  video.marked = !stale && (marked || offset !== 0);
  if (length > 0) fillLengthFromVideo(length - offset);
  transport.useVideo(player, offset);
  transport.setRate(playRate());
  saveVideoTiming();
  return stale;
}
let niconicoPlayers = 0;
function loadNiconico(video, from, events) {
  const link = video.link,
    playerId = 'cheerbook-' + ++niconicoPlayers;
  const opensAt = Math.max(0, Math.floor(from)),
    src = VD.niconicoEmbedURL(link, { start: opensAt, playerId });
  if (!src) return Promise.reject(new Error('failed'));
  return createNiconicoPlayer($('video-frame'), src, playerId, {
    ...events,
    start: opensAt,
    videoId: link.id,
    title: t('editor.niconico.frameTitle'),
    onBlocked: () => notify.action('editor.niconico.playBlocked'),
    onCreate: cancel => {
      video.cancelLoad = cancel;
    },
    onSwitched: () => events.onError('switched'),
  });
}
/** A cheer with no length yet takes the rest of the video, until "歌到这里结束" says better. */
export function fillLengthFromVideo(seconds) {
  if (chart().song.duration || !(seconds >= 10)) return;
  updateSong({ duration: Math.min(7200, cheer.roundSeconds(seconds)) }, { autoDuration: true });
}
function videoFailed(video, kind) {
  if (state.video !== video) return;
  const again = currentVideoChoice(video); // Freeze the last alignment before detaching the player's clock.
  stopPlayer(video);
  clearVideoFrame();
  state.video = { mode: 'failed', link: video.link, fromFile: video.fromFile, failure: kind, again };
  refreshVideo();
}
function bilibiliSynced(video, source) {
  if (state.video !== video) {
    source.destroy();
    return;
  }
  const dropped = letGoRecording();
  Object.assign(video, { synced: true, phase: 'standby', nudge: 0, ended: false });
  const stale = followPlayer(video, source, video.songStart),
    first = !bilibiliUnlocked();
  markBilibiliUnlocked();
  if (stale) return notify.action('editor.status.video.staleStartWithRecording', { mark: markName(), dropped });
  const message = first
    ? statusWord('editor.status.video.bilibiliUnlocked', { dropped })
    : video.marked
      ? statusWord('editor.status.video.bilibiliFollowing', { dropped })
      : statusWord(
          firstLine() ? 'editor.status.video.bilibiliMarkFirstLine' : 'editor.status.video.bilibiliMarkSongStart',
          { mark: markName(), dropped }
        );
  status(message, true, { brief: !first && video.marked && !dropped, kind: first ? 'done' : 'action' });
}
/** Keep the last offset when the visitor disconnects the Bilibili script or it stops answering. */
export function bilibiliLost(video, messageKey, kind = 'action') {
  if (state.video !== video || !video.synced) return;
  const dropped = letGoRecording(),
    start = transport.kind === 'video' ? transport.videoOffset : video.songStart;
  if (video.player && video.player.rate !== 1) video.player.setRate(1);
  Object.assign(video, { synced: false, player: null, songStart: start, phase: 'standby', nudge: 0 });
  transport.useSilent(chart().song.duration || 0);
  transport.setRate(1);
  video.bridge?.destroy();
  restAtStart();
  saveVideoTiming();
  status(statusWord(messageKey, { dropped }), true, { kind });
}
/** Cancel unfinished holds and taps before switching clocks. A recording must end on the clock where it began. */
function letGoRecording() {
  const held = state.held.size > 0,
    tapping = !!state.wordTap;
  dropHeld(null);
  cancelWordTap(null);
  if (state.taps) clearTempoTaps();
  return held ? t('editor.status.recording.cancelled') : tapping ? t('editor.status.words.cancelled') : '';
}
function replaceSource(clearNotice = false) {
  closeVideo({ quiet: true });
  state.resumeVideo = state.deferredVideo = null;
  if (clearNotice && state.notice) {
    state.notice = null;
    syncSource();
  }
  if (hasAudio()) dropAudio({ quiet: true });
}
/** Reset only a silent clock. The embedded player must already be attached for its first render. */
function restAtStart() {
  if (transport.kind === 'silent') rewind();
}
function rewind() {
  transport.pause();
  transport.seek(0);
}
function manualVideo(fields) {
  state.video = { ...fields, phase: 'standby', nudge: 0 };
  return state.video;
}
function beginManual() {
  restAtStart();
  if (state.video.link) rememberVideo();
  showVideoSource();
}
export function startExternal() {
  replaceSource();
  manualVideo({ mode: 'external', link: null });
  beginManual();
  notify.action(transport.ready ? 'editor.status.video.externalReady' : 'editor.status.video.externalNeedDuration');
}
export function currentVideoChoice(video) {
  if (!video.link) return null;
  const timing = transport.kind === 'video' ? { offset: transport.videoOffset, marked: video.marked } : video.again;
  return {
    ...timing,
    link: video.link,
    fromFile: video.fromFile,
    start: video.start,
    songStart: video.synced ? transport.videoOffset : video.songStart,
  };
}
/** Preserve the playback position before destroying the source. */
function stopPlayer(video) {
  if (transport.kind === 'video') transport.useSilent(chart().song.duration || 0);
  if (video.player) video.player.destroy();
  else video.cancelLoad?.();
}
/** Keep the focused cover in place through retry. */
function clearVideoFrame() {
  for (const child of [...$('video-frame').childNodes]) if (!cover.owns(child)) child.remove();
}
export function closeVideo({ quiet = false, keepWordTap = false } = {}) {
  const video = state.video;
  if (!video) return;
  if (!quiet) state.resumeVideo = currentVideoChoice(video);
  if (!keepWordTap) cancelWordTap(null);
  stopPlayer(video);
  video.bridge?.destroy();
  clearVideoFrame();
  state.video = null;
  fixRate(false);
  refreshVideo();
  if (quiet) return;
  notify.brief(video.link ? 'editor.status.video.closed' : 'editor.status.video.manualEnded');
  $('more-button').focus();
}
/** "开始" when the song starts; with `line` (synced lyrics' first sung line), "首句起跑" as that line begins. */
export function manualStart(line = null) {
  const hand = manual();
  if (!hand) return;
  if (!transport.ready) return notify.action('editor.status.video.needDuration');
  const lead = hand.mode === 'bilibili' && hand.songStart < 0 ? -hand.songStart : 0; // A late Bilibili first frame means the song already started.
  if (lead >= duration()) return notify.action('editor.status.video.startsAfterSong');
  const from = line ? line.start + state.ed.compensation : lead; // Allow reaction time as in lib/video.js startFromPress.
  if (from >= duration()) return;
  Object.assign(hand, { phase: 'running', nudge: 0 });
  transport.seek(from);
  transport.play();
  showVideoSource();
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
  Object.assign(hand, { phase: 'standby', nudge: 0, ended: false });
  rewind();
  refreshVideo();
}
const playRate = () => Number($('rate').value) || 1;
export const markName = () => t(firstLine() ? 'editor.timing.alignFirstLine' : 'editor.timing.markStart');
/** Subtract reaction time once, at the current playback speed. */
export function markStart(line = null) {
  if (!state.video || transport.kind !== 'video') return;
  const lag = transport.paused ? 0 : state.ed.compensation;
  const start = VD.startFromPress({
    videoPosition: transport.videoPosition(),
    lineStart: line?.start ?? 0,
    lag,
    rate: playRate(),
  });
  if (start === null) return notify.action('editor.status.video.invalidStart');
  setStart(start);
  const value = line ? formatSignedStart(transport.videoOffset) : startWords(transport.videoOffset);
  notify.brief(line ? 'editor.status.video.firstLineAligned' : 'editor.status.video.startSet', { start: value });
}
export function alignFirstLine() {
  const line = firstLine();
  if (line) markStart(line);
  else notify.action('editor.status.video.noFirstLine');
}
/** The song's 0 s in the video (negative: the video begins after it); every change goes through here. */
export function setStart(seconds) {
  const video = state.video;
  if (!video || transport.kind !== 'video') return;
  transport.setVideoOffset(cheer.roundSeconds(seconds));
  video.marked = transport.videoOffset !== 0;
  cancelWordTap(t('editor.status.words.startChanged'), 'action');
  saveVideoTiming();
}
export function nudgeStart(delta) {
  if (transport.kind === 'video') setStart(transport.videoOffset + delta);
}
/** The start the cheer file gives this video, when it gives one. */
export function fileStartFor(video, files = fileVideos()) {
  const entry = video?.link && files.find(item => VD.sameVideo(item, video.link));
  return entry ? VD.fileStart(entry) : null;
}
/** "从起点前 2 秒试听": plays from just before the song's 0 s, to hear whether the clock passes 0:00 with the first note. */
export function previewStart() {
  const video = state.video;
  if (!video?.player || transport.kind !== 'video') return;
  const length = video.player.duration(),
    to = Math.max(0, transport.videoOffset - 2);
  video.player.seek(length > 0 ? Math.min(to, Math.max(0, length - 1)) : to);
  if (transport.paused) transport.play();
}
let startEdit = null; // What the start field opened with, so Enter on it unchanged keeps the start to the millisecond.
function editStart(open) {
  const input = $('video-start-edit');
  startEdit = open ? { shown: formatSignedStart(transport.videoOffset), start: transport.videoOffset } : null;
  input.hidden = !open;
  $('video-mark-at').hidden = open;
  if (open) {
    input.value = startEdit.shown;
    input.focus();
    input.select();
  }
}
function commitStart(focusValue) {
  const input = $('video-start-edit');
  // The exact start only while it is still the one in use (a late video length can reset it meanwhile).
  const kept = startEdit?.start === transport.videoOffset ? startEdit : null,
    seconds = typedStart(input.value, kept?.shown, kept?.start);
  if (seconds === null) return notify.action('editor.status.video.startFormat');
  const length = state.video?.player?.duration() ?? 0;
  if (length > 0 && seconds >= length)
    return notify.action('editor.status.video.startBeyondVideo', { duration: formatTime(length) });
  editStart(false);
  setStart(seconds);
  if (focusValue) $('video-mark-at').focus();
  notify.brief('editor.status.video.songStartSet', { start: startWords(transport.videoOffset) });
}
export function wireStartEdit() {
  $('video-mark-at').addEventListener('click', () => editStart(true));
  $('video-start-edit').addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      takeKey(event);
      editStart(false);
      $('video-mark-at').focus();
      return;
    }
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
/** Both the duration field and a video end mark must leave every cheer within the import allowance. */
export function applyDuration(seconds, fromVideo = false) {
  if (seconds === null || seconds < 10)
    return notify.action(fromVideo ? 'editor.status.video.endTooEarly' : 'editor.status.song.durationFormat');
  if (seconds > 7200) return notify.action('editor.status.song.tooLong');
  const late = chart().events.filter(event => event.end > seconds + 5);
  if (late.length) {
    const last = Math.max(...late.map(event => event.end)),
      conflict = t('editor.timing.pastEnd', { count: late.length, end: formatTime(playbackTime(last)) });
    return notify.action('editor.status.song.durationConflict', { conflict });
  }
  updateSong({ duration: seconds }, { coalescing: 'song:duration' });
  const clock = formatClock(seconds),
    from = transport.videoOffset;
  if (fromVideo)
    notify.brief('editor.status.video.durationSet', {
      duration: clock,
      start: formatTime(from),
      end: formatTime(from + seconds),
    });
  else notify.action('editor.status.song.durationSet', { duration: clock });
  return true;
}
const VIDEO_FAILURES = {
  embedDisabled: 'editor.video.failure.embedDisabled',
  gone: 'editor.video.failure.gone',
  switched: 'editor.niconico.switched',
};
function showVideoSource() {
  syncSource();
  renderVideo();
}
export function refreshVideo() {
  showVideoSource();
  frame(true);
}
function saveVideoTiming() {
  rememberVideo();
  refreshVideo();
}
function showControls(on, ...ids) {
  for (const id of ids) $(id).hidden = !on;
}
export function renderVideo() {
  const video = state.video;
  const covered = cover.track(video); // The home page's cover keeps the video area open until the player takes over (/editor/cover.js).
  $('video-panel').hidden = !video && !covered;
  const files = renderFileVideos();
  root.dataset.video =
    covered || (video && ['youtube', 'bilibili', 'niconico'].includes(video.mode)) ? 'frame' : 'none';
  if (!video) {
    $('timing-toggle').hidden = true;
    requestAnimationFrame(sizeVideo);
    return;
  }
  const { mode, link, failure, loading, ended } = video,
    panel = $('video-panel');
  const following = !loading && VD.followsPlayer(video),
    failed = mode === 'failed',
    hand = manual(),
    bili = mode === 'bilibili';
  panel.dataset.platform = mode;
  if (failed) panel.dataset.failure = String(failure || '');
  else delete panel.dataset.failure;
  panel.dataset.sync = bili && video.synced ? 'on' : 'off';
  showControls(following, 'video-mark', 'video-mark-more');
  showControls(hand, 'video-manual');
  showControls(hand && bili, 'video-manual-note', 'video-restart');
  showControls(following && bili, 'video-unsync');
  showControls(bili, 'bili-egg');
  showControls(failed, 'video-failed-open', 'video-change', 'video-retry', 'video-to-external');
  showControls(link, 'video-open');
  if (link) $('video-open').href = VD.videoWatchURL(link);
  if (failed) $('video-failed-open').href = VD.videoWatchURL(link);
  $('video-close').textContent = t(mode === 'external' ? 'editor.timing.endManual' : 'editor.video.close');
  const message = failed
    ? VIDEO_FAILURES[failure] || 'editor.video.failure.connection'
    : loading
      ? mode === 'niconico'
        ? 'editor.niconico.connecting'
        : 'editor.video.connectingYoutube'
      : following
        ? 'editor.video.following'
        : hand.phase !== 'standby'
          ? transport.paused
            ? 'editor.timing.paused'
            : 'editor.timing.running'
          : bili
            ? ended
              ? 'editor.timing.manual.replayBilibili'
              : 'editor.timing.manual.standbyBilibili'
            : ended
              ? 'editor.timing.manual.replayExternal'
              : 'editor.timing.manual.standbyExternal';
  $('video-status').textContent = t(message, link ? { platform: platformName(link) } : {});
  $('video-status').classList.toggle('visually-hidden', following || (!!hand && hand.phase !== 'standby')); // Announce playback even without visible UI.
  if (following) {
    // The start and its nudges are there as soon as the video is: no marking first.
    const offset = transport.videoOffset,
      actions = startActions(offset, fileStartFor(video, files));
    Object.assign($('video-mark-at'), {
      textContent: formatSignedStart(offset),
      title: t('editor.timing.changeStart', { start: describeStart(offset) }),
    });
    $('video-zero').disabled = !actions.zero;
    $('video-file-start').hidden = !actions.fileStart;
    const line = firstLine(); // Anchor to the first synced lyric. Without one, use song start and offer lyrics.
    showControls(line, 'video-align', 'video-first-line', 'video-mark-here');
    showControls(!line, 'video-mark-start', 'video-no-anchor');
    if (line) {
      Object.assign($('video-first-line'), {
        textContent: t('editor.timing.firstLine', { line: line.text }),
        title: line.text,
      });
      $('video-align').title = t('editor.timing.alignTitle');
    }
  }
  if (hand) {
    const running = hand.phase === 'running';
    for (const id of ['manual-earlier', 'manual-later', 'manual-reset']) $(id).disabled = !running;
    $('manual-first-line').hidden = running || !firstLine();
    $('manual-nudge').textContent =
      hand.nudge > 0.049
        ? t('editor.timing.manual.advanced', { count: hand.nudge.toFixed(1) })
        : hand.nudge < -0.049
          ? t('editor.timing.manual.delayed', { count: (-hand.nudge).toFixed(1) })
          : '';
  }
  const oneSpeed = !!hand || mode === 'niconico';
  if (oneSpeed && $('rate').value !== '1') {
    showRate('1');
    transport.setRate(1);
  }
  fixRate(oneSpeed);
  syncLineButtons();
  syncTiming();
  syncPlayLabel();
  requestAnimationFrame(sizeVideo);
}
/** Hand timing and niconico stay at 1×. Screen readers and hover both explain the disabled field. */
function fixRate(fixed) {
  const rate = $('rate'),
    field = $('rate-field'),
    why = fixed ? t('editor.transport.rateFixed') : null;
  rate.disabled = fixed;
  optionalAttribute(rate, 'aria-description', why || null);
  optionalAttribute(field, 'title', why || null); // Disabled buttons may receive no pointer events.
}
/** Both the transport menu and the share prompt refer to the same file revision. */
export function renderFileVideos() {
  const files = fileVideos();
  videoChoices?.render(files);
  renderFileVideoRow(files);
  return files;
}
export function renderFileVideoRow(files = fileVideos()) {
  const video = state.video,
    start = songStartOf(video),
    prompt = $('share-video-prompt'),
    hint = $('video-local-hint');
  if (start === null) return showControls(false, 'video-file-row', 'video-local-hint', 'share-video-prompt');
  const { link } = video,
    written = VD.matchesFile(link, start, files),
    present = files.some(entry => VD.sameVideo(entry, link));
  const blocked = !VD.fileEntry(link, start)
    ? t(link.aid ? 'editor.video.attachment.needBv' : 'editor.video.attachment.invalidStart')
    : !present && chartVideos().length >= VD.MAX_FILE_VIDEOS
      ? t('editor.video.attachment.limit', { count: VD.MAX_FILE_VIDEOS })
      : '';
  const attach = $('video-write'),
    warning = $('video-file-state');
  $('video-file-row').hidden = false;
  $('video-unwrite').hidden = !present;
  attach.hidden = hint.hidden = prompt.hidden = written;
  attach.disabled = !!blocked;
  setText(attach, t(present ? 'editor.video.attachment.update' : 'editor.video.attachment.attach'));
  setText(warning, written ? '' : blocked);
  warning.hidden = !warning.textContent;
  if (written) return;
  hint.textContent =
    blocked || t(present ? 'editor.video.attachment.localStartHint' : 'editor.video.attachment.localLinkHint');
  prompt.dataset.key = JSON.stringify([VD.videoWatchURL({ ...link, start: null }), Math.round(start * 1000)]);
  prompt.hidden = state.skippedShareVideos.has(prompt.dataset.key);
  $('share-video-question').textContent =
    blocked || t(present ? 'editor.video.attachment.askUpdate' : 'editor.video.attachment.askShare');
  $('share-video-detail').textContent = videoDescription(link, start);
  setText($('share-video-attach'), attach.textContent);
  $('share-video-attach').hidden = attach.disabled;
  setText(
    $('share-video-skip'),
    t(present ? 'editor.video.attachment.skipUpdate' : 'editor.video.attachment.skipAttach')
  );
}
/** Adding, replacing and removing are each one undoable change. changed() refreshes both views. */
function saveVideos(videos, message, confirmation = message) {
  changeFields(draft => draft, { videos: videos.length ? videos : null });
  if (state.video?.link) rememberVideo();
  if ($('share-dialog').open) $('share-video-result').textContent = message;
  status(confirmation, true, { brief: true });
}
export function writeVideo() {
  const video = state.video,
    start = songStartOf(video),
    entry = start === null ? null : VD.fileEntry(video.link, start);
  if (!entry) return;
  const next = VD.withFileVideo(chart().videos, entry);
  if (!next) return notify.action('editor.status.video.attachmentLimit', { count: VD.MAX_FILE_VIDEOS });
  saveVideos(next.videos, t(next.replaced ? 'editor.video.attachment.updated' : 'editor.video.attachment.attached'));
}
export function removeFileVideos(matches) {
  const files = chartVideos(),
    kept = files.filter((entry, index) => !matches(entry, index));
  if (kept.length !== files.length)
    saveVideos(kept, t('editor.video.attachment.removed'), statusWord('editor.status.video.attachmentRemoved'));
}
/** Compare the raw fields: even an entry the player cannot open must be removable. */
const sameShareVideo = (a, b) =>
  a === b ||
  (!!a && !!b && a.platform === b.platform && a.id === b.id && a.page === b.page && (a.start ?? 0) === (b.start ?? 0));
function shareVideoRow(entry, index) {
  const identity = [entry?.platform, entry?.id].filter(value => typeof value === 'string').join(' '),
    name = { n: index + 1, video: identity };
  const current = () => {
    const files = chartVideos();
    if (index < files.length && sameShareVideo(entry, files[index])) return true;
    renderShare();
    return false;
  };
  const label = h('span'),
    playable = VD.linkFromFile(entry);
  const remove = h(
    'button',
    {
      'aria-label': t('editor.video.attachment.removeNamed', name),
      onclick: () => {
        if (current()) removeFileVideos((_, at) => at === index);
      },
    },
    t('editor.video.attachment.remove')
  );
  const kind =
    playable &&
    h(
      'select',
      { class: 'field', 'aria-label': t('editor.video.kind.labelNamed', name) },
      h('option', { value: '' }, t('editor.video.kind.unspecified')),
      ...Object.entries(videoKinds()).map(([value, title]) => h('option', { value }, title))
    );
  kind?.addEventListener('change', () => {
    if (current()) changeFields(draft => draft.videos?.[index], { kind: kind.value });
  });
  function update(video, problem) {
    const description = playable ? videoDescription(playable, VD.fileStart(video), videoKinds()[video.kind]) : identity;
    setText(label, [description, problem && issueText(problem)].filter(Boolean).join(' · '));
    if (kind && kind.value !== (video.kind || '')) kind.value = video.kind || '';
  }
  return { entry, element: h('li', {}, label, kind, remove), kind, update };
}
let shareVideoRows = [];
export function renderVideoList(list) {
  list.append(...shareVideoRows.map(({ entry }, at) => shareVideoRow(entry, at).element));
}
/** The list keeps the draft's indices and keeps its controls while only their values change. */
export function renderShareVideos(issues) {
  const files = chartVideos();
  renderFileVideoRow();
  $('share-videos').hidden = !files.length;
  let restoreFocus;
  if (
    files.length !== shareVideoRows.length ||
    files.some((entry, i) => !sameShareVideo(entry, shareVideoRows[i].entry))
  ) {
    const focused = shareVideoRows.findIndex(row => row.kind && row.kind === document.activeElement);
    shareVideoRows = files.map(shareVideoRow);
    clear($('share-videos-list')).append(...shareVideoRows.map(row => row.element));
    restoreFocus = shareVideoRows[focused]?.kind;
  }
  files.forEach((entry, index) => {
    const path = `videos[${index}]`;
    shareVideoRows[index].update(
      entry,
      issues.find(issue => issue.path === path || issue.path?.startsWith(path + '.'))
    );
  });
  restoreFocus?.focus();
}
/** Leaves the audio file for the silent clock ("切回无声"), or clears a file that would not load. */
export function dropAudio({ quiet = false } = {}) {
  cancelWordTap(null);
  if (state.worker) {
    state.worker.terminate();
    state.worker = null;
  }
  state.analysisRun++;
  transport.useSilent(chart().song.duration || 0); // The clock takes over from where the audio was, so it is asked before the file is let go.
  if (state.audioURL) URL.revokeObjectURL(state.audioURL);
  Object.assign(state, { audioURL: null, audioName: '', autoGrid: null });
  audio.removeAttribute('src');
  audio.load();
  const kept = state.grid; // A beat already found stays (it is this song's); an analysis cut short is no longer "正在分析…".
  setGrid(kept, () =>
    !kept ? '' : kept.source === 'beatMap' ? t('editor.beat.automatic', { bpm: Math.round(kept.bpm) }) : handNote(kept)
  );
  clearTempoTaps();
  syncSource();
  frame(true);
  if (!quiet) notify.brief('editor.status.audio.silent');
}
export function syncSource() {
  // The silent clock needs only a duration. Follow the active clock.
  if (!state.ed) return;
  if (!hasAudio() && transport.kind !== 'video') {
    const length = chart().song.duration || 0;
    if (transport.kind !== 'silent' || transport.duration() !== length) transport.useSilent(length);
  }
  const ready = transport.ready,
    video = state.video;
  if (
    !needsRender(
      syncSource,
      transport.kind,
      ready,
      duration(),
      state.notice,
      !!state.lyrics,
      video?.mode,
      video?.phase,
      video?.synced,
      videoChoices?.key(transport.kind)
    )
  )
    return;
  for (const id of ['play', 'seek']) $(id).disabled = !ready;
  syncLineButtons();
  $('seek').max = String(duration());
  $('total-time').textContent = formatClock(duration());
  showControls(ready, 'grid-set', 'source');
  videoChoices?.label(ready, transport.kind);
  $('source').textContent = hasAudio()
    ? t('editor.transport.sourceAudio')
    : transport.kind === 'video'
      ? platformName(video.link)
      : video?.mode === 'bilibili'
        ? t('editor.transport.sourceBilibili')
        : video?.mode === 'external'
          ? t('editor.transport.sourceExternal')
          : t('editor.transport.sourceSilent');
  $('source-silent').hidden = !hasAudio();
  $('song-duration').readOnly = hasAudio();
  $('notice').hidden = !(state.notice === 'community' && !hasAudio() && !video && ready);
  syncPlayLabel();
  root.dataset.ready = String(ready || !!state.lyrics);
  if (!ready || state.grid || !typedForThisAudio()) return;
  const typed = S.gridFromBPM(state.manualGrid.bpm, state.manualGrid.anchor, duration());
  if (typed) setGrid(typed, () => handNote(typed));
}
export function setMode(watching) {
  dropHeld(t('editor.status.recording.cancelled'), 'done');
  if (watching) cancelWordTap(null);
  root.dataset.mode = watching ? 'watch' : 'edit';
  watchToolbar?.sync(); // At once: a choice made in the "更多" menu takes the menu away and puts its control back on the line, before the menu's own closing starts.
  if (!watching) setLoop(null);
  if (root.dataset.phone) syncPhoneMaking();
  syncTiming(); // Only with a player does the bar fold; without one (manual timing, a failure) it is all there is.
  chooseOne([$('mode-edit'), $('mode-watch')], $('mode-' + root.dataset.mode), 'aria-checked');
  state.adding = null;
  if (watching && state.selected !== null) {
    state.selected = null;
    renderSelected();
  }
  if (watching && click.on) {
    click.enable(false);
    $('metronome').checked = false;
  } // Stop ticking while watch mode hides the switch.
  layoutTimeline();
}
