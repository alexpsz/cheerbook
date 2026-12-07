// Drafts, imports and the draft list.
import { cheer, HO, documentDraft, root, L, state, chart, drafts, LYRICS_KEY, pageActive, navigating, sessionValue, OPENED_FILE, navigate, draftURL, frame, NEW_SONG, duration, $, t, G, E, setLoop, syncSongFields, renderAll, identify, videoMemory, hasAudio, transport, lyricLines, lyricTexts, M, S } from '/editor/app.js';
import { status, statusWord } from '/editor/app-status.js';
import { issueText, renderIssues } from '/editor/app-timeline.js';
import { openChartVideo, manual, syncSource, forgetSourceKey } from '/editor/app-video.js';
import { cover } from '/editor/cover.js';
import { wantShareIds, syncShareLink, saveLocal, shareEditsPending, storeShareEdits, draftSnapshot, resetDraftLink, renderShare } from '/editor/app-share.js';
import { h, debounce } from '/editor/dom.js';
import { closeMenu } from '/editor/app-motion.js';
import lib from '/editor/lib.js';
import { dropHeld } from '/editor/app-members.js';
import { cancelWordTap } from '/editor/app-wordtap.js';
import { setLoadedLyrics, parsedLyrics } from '/editor/app-lyrics.js';

export let incomingError = null;
export let failedImportIdentity = null;

let deleting = null;

// ---------------------------------------------------------------------------------------------
// Import, export and sharing.

export function importCheer(file) {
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
export async function bring(read) {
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
          ...(incoming.credits?.authors?.length && { authorsFromFile: true }),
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

export function openedDocumentAudio(explicit, settle = true) {
  openChartVideo(explicit);
  if (settle) { cover.settle(state.video); frame(true); }
}

export function safeLibraryPath(path) {
  return HO.validSourcePath(path) ? path : null;
}
export async function fetchOriginal(path) {
  const reply = await fetch('/' + path.split('/').map(encodeURIComponent).join('/'), { credentials: 'omit' });
  if (!reply.ok) throw Error();
  const bytes = new Uint8Array(await reply.arrayBuffer());
  const result = cheer.parse(bytes, { sharedFile: false });
  if (!result.valid) throw Error();
  return { result, path, sha256: await HO.sha256(bytes) };
}
export async function loadOriginal(path) {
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
export function refreshDraftList(focus = null) {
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

let relatedId = null;
let relatedDraft = null;
export let draftError = null;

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

export function showDraftError(error) {
  draftError = error;
  $('draft-failure').hidden = !error && !incomingError;
  $('draft-manage').hidden = error !== 'quota' && incomingError !== 'quota';
  $('draft-export').hidden = !error;
  $('draft-error-text').textContent = incomingError ? t('editor.drafts.incomingFailed') :
    error ? t(error === 'quota' ? 'editor.drafts.quota' : 'editor.drafts.failed') : '';
}

export function saveNow() {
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

function finishSave() {
  videoMemory.settle();
  return saveNow();
}
export const delayedSave = debounce(finishSave, 400);
export function saveDraft(force = false) {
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
export function flushPendingDraft() {
  if (!state.ed) return true;
  commitPendingFields();
  if (shareEditsPending) storeShareEdits();
  delayedSave.cancel();
  return finishSave();
}

export function canLeave(retryIdentity = null) {
  return flushPendingDraft() && (!incomingError || (retryIdentity && retryIdentity === failedImportIdentity));
}

export function mayLeave(retryIdentity = null) {
  return canLeave(retryIdentity) || confirm(t('editor.drafts.leave'));
}

export function syncDraftSource() {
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
export function sourceUnchanged() {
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
    ...(state.authorsFromFile && { authorsFromFile: true }),
  };
}

/** After any change to the chart: re-check, re-render and remember the draft. */
export function changed({ save = true, panel = true } = {}) {
  if (draftSnapshot && draftSnapshot !== chart()) resetDraftLink();
  if (save && hasAudio()) state.heard = true;
  if (save && (transport.kind === 'video' || manual())) state.watched = true;
  syncSource();
  check();
  renderAll({ panel });
  if ($('share-dialog').open) renderShare();
  if (save) saveDraft();
}

export function markExported() {
  state.ed.markSaved();
}

export function commit(next, coalescing) {
  if (!next) return;
  state.ed.apply(next, coalescing);
  changed();
}

// ---------------------------------------------------------------------------------------------
// Live check: the same reader the community checks use, plus the lyric check (spec §10).

export const check = debounce(() => {
  const result = E.validateChart(chart(), { sharing: false });
  const issues = result.valid ? result.warnings.slice() : result.errors.slice();
  if (state.lyrics && lyricLines().length) {
    for (const found of L.lyricIssues(chart(), lyricTexts())) if (found.code === 'lyricOverlap') issues.push(found);
  }
  state.issues = issues.map(found => ({ ...found, error: !M.isWarning(found) }));
  renderIssues();
}, 120);

export function eventIndexOf(path) {
  const match = /^events\[(\d+)\]/.exec(path || '');
  return match ? Number(match[1]) : null;
}

export function initializeEditor(draft, prepared, song = {}) {
  setLoadedLyrics('', true, false);
  state.heard = draft ? draft.heard !== false : hasAudio();
  state.watched = draft?.watched === true;
  useChart(draft ? { ...draft.chart, members: draft.chart.members || [] } : newChart(song),
    { compensation: drafts.compensation(), quiet: true });
  state.member = chart().members.some(m => m?.id === draft?.member) ? draft.member : null;
  if (state.member) state.ed.selectMember(state.member);
  state.sourcePath = safeLibraryPath(draft?.sourcePath);
  state.sourceSha256 = /^[a-f0-9]{64}$/.test(draft?.sourceSha256) ? draft.sourceSha256 : null;
  state.authorsFromFile = draft?.authorsFromFile === true;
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

export function relateTo(draft) { relatedDraft = draft; relatedId = draft?.id; }

export function watchComposition() {
  document.addEventListener('compositionstart', event => { composing = event.target; });
  document.addEventListener('compositionend', () => { composing = null; });
}
