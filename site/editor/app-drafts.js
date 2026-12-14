// Drafts, imports and the draft list.
import {
  invalidate,
  cheer,
  HO,
  documentDraft,
  root,
  L,
  state,
  chart,
  drafts,
  LYRICS_KEY,
  pageActive,
  navigating,
  sessionValue,
  OPENED_FILE,
  navigate,
  draftURL,
  frame,
  NEW_SONG,
  duration,
  $,
  t,
  G,
  E,
  setLoop,
  syncSongFields,
  renderAll,
  renderWithSource,
  identify,
  videoMemory,
  hasAudio,
  transport,
  lyricLines,
  lyricIndex,
  M,
  S,
} from '/editor/app.js';
import { notify } from '/editor/app-status.js';
import { firstIssues, renderIssues } from '/editor/app-timeline.js';
import { openChartVideo, manual, syncSource } from '/editor/app-video.js';
import { cover } from '/editor/cover.js';
import {
  wantShareIds,
  syncShareLink,
  saveLocal,
  shareEditsPending,
  storeShareEdits,
  draftSnapshot,
  resetDraftLink,
  renderShare,
} from '/editor/app-share.js';
import { h, debounce, focusInOverlay, uploadBytes } from '/editor/dom.js';
import { closeMenu } from '/editor/app-motion.js';
import lib from '/editor/lib.js';
import { dropHeld, pickMember, syncMemberKeys } from '/editor/app-members.js';
import { cancelWordTap } from '/editor/app-wordtap.js';
import { restoreLyrics } from '/editor/app-lyrics.js';
let failedImport = null,
  deleting = null;
// Import, export and sharing.
export const importCheer = file =>
  bring(async () => {
    const bytes = await uploadBytes(file, cheer.MAX_BYTES),
      parsed = cheer.parse(bytes, { sharedFile: false });
    if (parsed.valid) return { ...parsed, bytes, fileName: file.name };
    notify.action('editor.status.file.invalid', { source: `“${file.name}”`, issues: firstIssues(parsed) });
  });
const arrivals = []; // Incoming files have their own identity, even while another import is decoding.
export async function bring(read) {
  const completion = new Promise(done => arrivals.push({ read, done }));
  if (arrivals.length !== 1) return completion;
  while (arrivals.length) {
    const next = arrivals[0];
    let opened = false;
    try {
      const input = await next.read();
      if (!input) continue;
      const { chart: incoming, source, grid, payload } = input,
        bytes = input.bytes || new TextEncoder().encode(payload);
      const digest = await HO.sha256(bytes),
        text = payload || new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes),
        identity = digest || text;
      if (!mayLeave(identity)) continue;
      const approved = documentDraft.pendingContent;
      root.inert = true;
      const key = L.songLyricsKey(incoming.song),
        lyricsText =
          key && state.lyricsAssigned && state.lyricsOwned && key === L.songLyricsKey(chart().song)
            ? state.lyricsText
            : L.songLyrics(drafts.json(LYRICS_KEY).value, key);
      const saved = await drafts.importDraft(
        digest,
        {
          chart: incoming,
          ...(input.warnings?.length && { importWarnings: input.warnings }),
          heard: true,
          ...(lyricsText && { lyricsText }),
          lyricsOwned: true,
          ...(incoming.credits?.authors?.length && { authorsFromFile: true }),
          sourcePath: source?.path || null,
          sourceSha256: source?.sha256 || null,
          grid: grid && { ...grid, audioName: '', duration: incoming.song.duration },
        },
        text
      );
      failedImport = saved.error ? { error: saved.error, identity } : null;
      showDraftError(draftError);
      if (!saved.ok) {
        notify.action('editor.drafts.incomingFailed');
        continue;
      }
      opened = true;
      if (
        !pageActive ||
        navigating ||
        arrivals.length !== 1 ||
        (payload && HO.fromHash(location.hash)?.payload !== payload)
      )
        continue;
      if (documentDraft.pending && documentDraft.pendingContent !== approved && !mayLeave(identity)) continue;
      if (payload) history.replaceState(null, '', location.pathname + location.search);
      if (input.fileName) sessionValue(OPENED_FILE + saved.value.id, input.fileName);
      navigate(draftURL(saved.value) + '&edit', true);
    } catch {
      notify.action('editor.status.file.communityReadFailed');
    } finally {
      if (pageActive && !navigating) root.inert = false;
      next.done(opened);
      arrivals.shift();
    }
  }
  return completion;
}
export function openedDocumentAudio(explicit, settle = true) {
  openChartVideo(explicit);
  if (settle) {
    cover.settle(state.video);
    frame(true);
  }
}
export const safeLibraryPath = path => (HO.validSourcePath(path) ? path : null);
export async function fetchOriginal(path) {
  const reply = await fetch('/' + path.split('/').map(encodeURIComponent).join('/'), { credentials: 'omit' });
  if (!reply.ok) throw Error();
  const bytes = new Uint8Array(await reply.arrayBuffer()),
    result = cheer.parse(bytes, { sharedFile: false });
  if (!result.valid) throw Error();
  return { result, path, sha256: await HO.sha256(bytes) };
}
export async function loadOriginal(path) {
  try {
    state.sourceChart = (await fetchOriginal(path)).result.chart;
    wantShareIds();
    syncDraftSource();
    syncShareLink();
  } catch {
    /* The local copy remains usable offline. */
  }
}
function newDocument() {
  if (!mayLeave()) return;
  const { title, artist } = chart().song;
  sessionValue(NEW_SONG, JSON.stringify({ title, artist, duration: duration() }));
  navigate('?new&edit', true);
}
export function refreshDraftList(focus = null) {
  if (!$('drafts-dialog').open) {
    $('my-drafts').hidden = !drafts.hasDrafts();
    return;
  }
  const { ok, items } = drafts.list(),
    list = $('draft-list');
  $('my-drafts').hidden = ok && !items.length;
  const dates = new Intl.DateTimeFormat(document.documentElement.lang || undefined, {
    dateStyle: 'short',
    timeStyle: 'short',
  });
  const rows = items.map(d => {
    const selected = documentDraft.viewed?.id === d.id,
      title = d.corrupt ? t('editor.drafts.corrupt') : d.chart.song.title || t('editor.drafts.untitled');
    const name = [title, d.chart?.song.artist && G.artistName(d.chart.song.artist)].filter(Boolean).join(' · '); // Use display names, never slugs.
    const time = Number.isFinite(d.updatedAt) && new Date(d.updatedAt),
      href = !d.corrupt && draftURL(d);
    const open = h(
      d.corrupt ? 'span' : 'a',
      d.corrupt
        ? { class: 'draft-unreadable' }
        : {
            href,
            class: 'draft-open',
            'aria-current': selected ? 'true' : null,
            onclick: event => {
              if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button > 0) return;
              event.preventDefault();
              navigate(href);
            },
          },
      selected ? h('span', { 'aria-hidden': 'true' }, '✓ ') : '',
      selected ? h('span', { class: 'visually-hidden' }, t('editor.drafts.current') + ' ') : '',
      name,
      time && h('time', { datetime: time.toISOString() }, dates.format(time))
    );
    const item = (...actions) => h('li', { dataset: { id: d.id } }, open, ...actions);
    if (d.legacy) return item();
    const confirming = deleting?.id === d.id,
      del = h(
        'button',
        {
          class: 'danger',
          onclick: async () => {
            if (!confirming) {
              deleting = d;
              refreshDraftList(d.id);
              return;
            }
            const seen = deleting;
            if (documentDraft.viewed?.id === d.id && !mayLeave()) return;
            const result = await documentDraft.remove(seen);
            deleting = null;
            if (result.ok && documentDraft.viewed?.id === d.id) {
              sessionValue(NEW_SONG, null);
              navigate('?new', true);
            } else if (result.error === 'busy') notify.action('editor.drafts.deleteBusy');
            else if (!result.ok && result.error === 'writeDenied') showDraftError(result.error);
            refreshDraftList(d.id);
          },
        },
        t(confirming ? 'editor.drafts.confirm' : 'editor.drafts.delete')
      );
    return item(del, confirming && h('button', { onclick: () => cancelDelete(d.id) }, t('editor.dialog.cancel')));
  });
  if (!ok) rows.unshift(h('li', {}, t('editor.drafts.readDenied')));
  list.replaceChildren(...rows);
  if (focus) (rows.find(row => row.dataset.id === focus)?.children[1] || $('draft-new')).focus();
}
function cancelDelete(id) {
  deleting = null;
  refreshDraftList(id);
}
export function wireDrafts() {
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
  for (const id of ['my-drafts', 'draft-manage']) $(id).addEventListener('click', showList);
  dialog.addEventListener('close', () => {
    deleting = null;
    if (!focusInOverlay()) opener?.focus();
  });
  dialog.addEventListener('cancel', event => {
    if (deleting) {
      event.preventDefault();
      cancelDelete(deleting.id);
    }
  });
  $('draft-export').addEventListener('click', saveLocal);
  for (const id of ['new-chart', 'draft-new']) $(id).addEventListener('click', newDocument);
  $('draft-toggle').addEventListener('click', () => {
    closeMenu($('more-menu'));
    if (documentDraft.viewed) navigate(lib.browse.originalSearch(state.sourcePath, documentDraft.viewed.id));
    else if (relatedDraft) navigate(draftURL(relatedDraft));
  });
  $('more-menu').addEventListener('beforetoggle', event => {
    if (event.newState === 'open') refreshDraftList();
  });
}
let relatedDraft = null;
export let draftError = null;
export function showDraftError(error) {
  draftError = error;
  $('draft-failure').hidden = !error && !failedImport;
  $('draft-manage').hidden = error !== 'quota' && failedImport?.error !== 'quota';
  $('draft-export').hidden = !error;
  $('draft-error-text').textContent = failedImport
    ? t('editor.drafts.incomingFailed')
    : error
      ? t(error === 'quota' ? 'editor.drafts.quota' : 'editor.drafts.failed')
      : '';
}
export function saveNow() {
  if (!documentDraft.pending) return true;
  const result = documentDraft.flush(),
    current = documentDraft.current;
  if (current) {
    identify(draftURL(current));
    syncDraftSource();
    $('my-drafts').hidden = false;
  }
  showDraftError(result.error || null);
  return result.ok;
}
function finishSave() {
  videoMemory.settle();
  return saveNow();
}
export const delayedSave = debounce(finishSave, 400);
export function saveDraft(force = false) {
  if (!state.ed || navigating) return;
  if (!documentDraft.change(draftRecord(), force) && !documentDraft.pending) return;
  videoMemory.hold();
  if (!documentDraft.current) saveNow(); // A first edit needs a durable ID immediately. Its song name can still be mid-input.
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
export function flushPendingDraft() {
  if (!state.ed) return true;
  commitPendingFields();
  if (shareEditsPending) storeShareEdits();
  delayedSave.cancel();
  return finishSave();
}
export const canLeave = (retryIdentity = null) =>
  flushPendingDraft() && (!failedImport || (retryIdentity && retryIdentity === failedImport.identity));
export function mayLeave(retryIdentity = null) {
  return canLeave(retryIdentity) || confirm(t('editor.drafts.leave'));
}
export function syncDraftSource() {
  const local = !!documentDraft.viewed;
  $('draft-toggle').hidden = !(documentDraft.viewed?.id || relatedDraft?.id) || !state.sourcePath;
  $('draft-toggle').textContent = t(local ? 'editor.drafts.see' : 'editor.drafts.back');
  $('draft-toggle').disabled = local && !state.sourceChart;
}
let sourceDiffers = null; // Undo can restore the same object. Typing the original text back needs a content check, cached per chart.
export function sourceUnchanged() {
  if (!state.ed || !state.sourcePath || !state.sourceChart) return false;
  const now = chart();
  if (now === state.sourceChart) return true;
  if (sourceDiffers && sourceDiffers.chart === now && sourceDiffers.from === state.sourceChart) return false;
  if (E.same(state.sourceChart, now)) {
    state.sourceChart = now;
    return true;
  }
  sourceDiffers = { chart: now, from: state.sourceChart };
  return false;
}
/** The draft as this browser keeps it, from the editor as it is now. */
function draftRecord() {
  return {
    chart: chart(),
    ...(state.lyricsAssigned && { lyricsText: state.lyricsText }),
    lyricsOwned: state.lyricsOwned,
    audioName: state.audioName,
    heard: state.heard,
    watched: state.watched,
    member: state.member,
    sourcePath: state.sourcePath,
    sourceSha256: state.sourceSha256,
    grid: state.manualGrid,
    ...(state.authorsFromFile && { authorsFromFile: true }),
  };
}
/** After any change to the chart: re-check, re-render and remember the draft. */
export function changed({ save = true, autoDuration = false, ...view } = {}) {
  syncMemberKeys();
  if (draftSnapshot && draftSnapshot !== chart()) resetDraftLink();
  if (save && hasAudio()) state.heard = true;
  if (save && !autoDuration && (transport.kind === 'video' || manual())) state.watched = true;
  syncSource();
  check();
  renderAll(view);
  if ($('share-dialog').open) renderShare();
  if (save) saveDraft();
}
export function markExported() {
  state.ed.markSaved();
}
// Live check: the same reader the community checks use, plus the lyric check (spec §10).
export const check = debounce(() => {
  const result = E.validateChart(chart(), { sharing: false }),
    issues = result.valid ? result.warnings.slice() : result.errors.slice();
  if (state.lyrics && lyricLines().length) {
    for (const found of L.lyricIssues(chart(), lyricIndex())) if (found.code === 'lyricOverlap') issues.push(found);
  }
  state.issues = issues.map(found => ({ ...found, error: !M.isWarning(found) }));
  renderIssues();
}, 120);
export function initializeEditor(draft, prepared, song = {}) {
  if (state.ed) {
    // A failed opening can be retried in this page. Release gestures belonging to its old chart.
    if (root.dataset.phone || [...state.held.values()].some(held => held.pointerId !== undefined)) dropHeld(null);
    cancelWordTap(null);
    setLoop(null);
    state.selected = null;
    for (const choices of [state.choices, state.dismissed, state.skippedShareVideos]) choices.clear();
  }
  Object.assign(state, { heard: draft ? draft.heard !== false : hasAudio(), watched: draft?.watched === true });
  const next = draft
    ? { ...draft.chart, members: draft.chart.members || [] }
    : E.newChart({ title: song.title || '', artist: song.artist || '', duration: song.duration || 0 }, '');
  state.ed = new lib['editor-model'].CheerEditor(next, { compensation: drafts.compensation() });
  pickMember(draft?.member);
  state.sourcePath = safeLibraryPath(draft?.sourcePath);
  state.sourceSha256 = /^[a-f0-9]{64}$/.test(draft?.sourceSha256) ? draft.sourceSha256 : null;
  state.authorsFromFile = draft?.authorsFromFile === true;
  invalidate(syncSource);
  const typed = draft?.grid;
  state.manualGrid =
    typed &&
    typeof typed.audioName === 'string' &&
    typed.duration > 0 &&
    S.gridFromBPM(typed.bpm, typed.anchor, typed.duration)
      ? typed
      : null;
  restoreLyrics(draft);
  documentDraft.open(prepared.record, draftRecord(), prepared);
  if (draft?.legacy) {
    documentDraft.change(draftRecord(), true);
    showDraftError(draft.error);
  }
  syncSongFields(true);
  syncDraftSource();
  renderWithSource();
  check();
}
export function relateTo(draft) {
  relatedDraft = draft;
}
export function watchComposition() {
  document.addEventListener('compositionstart', event => {
    composing = event.target;
  });
  document.addEventListener('compositionend', () => {
    composing = null;
  });
}
