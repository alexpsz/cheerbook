// Drafts, imports and the draft list.
import { cheer, HO, mayLeave, documentDraft, root, L, state, chart, drafts, LYRICS_KEY, showDraftError, draftError, pageActive, navigating, sessionValue, OPENED_FILE, navigate, draftURL, frame, syncDraftSource, NEW_SONG, duration, $, t, G, relatedDraft, relatedId } from '/editor/app.js';
import { status, statusWord } from '/editor/app-status.js';
import { issueText } from '/editor/app-timeline.js';
import { openChartVideo } from '/editor/app-video.js';
import { cover } from '/editor/cover.js';
import { wantShareIds, syncShareLink, saveLocal } from '/editor/app-share.js';
import { h } from '/editor/dom.js';
import { closeMenu } from '/editor/app-motion.js';
import lib from '/editor/lib.js';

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
