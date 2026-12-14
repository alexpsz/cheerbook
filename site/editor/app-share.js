// Share links, Liveglow handoffs, exports and the share form.
import {
  editText,
  changeFields,
  state,
  $,
  t,
  HO,
  cheer,
  fileWord,
  P,
  chart,
  E,
  hasAudio,
  duration,
  lyricIndex,
} from '/editor/app.js';
import { notify } from '/editor/app-status.js';
import { issueText, issueParts, firstIssues } from '/editor/app-timeline.js';
import { focusField } from '/editor/app-phone.js';
import { download, setText, openOnGitHub } from '/editor/dom.js';
import { handMade, barLineInside } from '/editor/app-beat.js';
import { renderShareVideos } from '/editor/app-video.js';
import { bring, sourceUnchanged, markExported, changed } from '/editor/app-drafts.js';
const SHARE_IDS_RETRY = 3000,
  SHARE_IDS_TRIES = 3; // Only share index.json links. Refresh on deployment and retry failed reads.
let shareIdsFailed = 0,
  shareIds = null,
  shareIdsLoading = false,
  shareIdsWanted = true,
  shareIdsNotBefore = 0;
async function loadShareIds() {
  shareIdsLoading = true;
  shareIdsWanted = false;
  let ids = null;
  try {
    const reply = await fetch('/index.json', { credentials: 'omit', cache: 'no-cache' });
    if (reply.ok) {
      const index = await reply.json();
      ids = new Map();
      for (const item of Array.isArray(index?.cheers) ? index.cheers : [])
        if (typeof item?.path === 'string' && /^[0-9a-f]{8}$/.test(item.share)) ids.set(item.path, item.share);
    }
  } catch {
    /* without the index there is no link to copy; everything else works */
  }
  shareIdsLoading = false;
  if (ids) {
    shareIds = ids;
    shareIdsFailed = 0;
  } else {
    shareIdsWanted = true;
    shareIdsNotBefore = Date.now() + SHARE_IDS_RETRY;
    if (++shareIdsFailed < SHARE_IDS_TRIES) setTimeout(syncShareLink, SHARE_IDS_RETRY);
  }
  syncShareLink();
}
export const shareLink = () => {
  const id = sourceUnchanged() && shareIds ? shareIds.get(state.sourcePath) : null;
  return id ? `${location.origin}/s/${id}/` : null;
}; // The short link of the chart on screen, or null: not from the library, changed since, or not in the index.
export function syncShareLink() {
  if (state.sourcePath && shareIdsWanted && !shareIdsLoading && Date.now() >= shareIdsNotBefore) loadShareIds();
  $('copy-link').hidden = !shareLink();
}
export async function copyShareLink() {
  const link = shareLink();
  if (!link) return;
  try {
    await navigator.clipboard.writeText(link);
    notify.reply('editor.status.share.linkCopied');
  } catch {
    const field = $('link-field');
    field.value = link; // Select for manual copying. Status can clip and phone notices expire.
    $('link-dialog').showModal();
    field.focus();
    field.select();
  }
}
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
const handoffReason = result =>
  result.reason === 'chart'
    ? t('editor.draft.invalidChart', { issues: firstIssues(result) })
    : t(HANDOFF_REASONS[result.reason] || HANDOFF_REASONS.payload);
const receiveDraftPayload = payload =>
  bring(async () => {
    if (typeof DecompressionStream !== 'function') return notify.action('editor.status.draft.unsupported');
    const result = await HO.decode(payload);
    return !result.ok
      ? notify.action('editor.status.draft.decodeFailed', { reason: handoffReason(result) })
      : { ...result, payload };
  });
/** Text pasted as a cheer file: the same checks as "导入应援…". Returns a message, or '' once it is open. */
export async function receivePastedText(text) {
  // Each character is at least one byte, so text this long is over the limit without encoding it.
  const bytes = text.length > cheer.MAX_BYTES ? null : new TextEncoder().encode(text);
  if (!bytes || bytes.length > cheer.MAX_BYTES) return t('editor.paste.tooLarge');
  const result = cheer.parse(bytes, { sharedFile: false });
  if (!result.valid) return t('editor.paste.invalid', { issues: firstIssues(result) });
  return (await bring(() => ({ ...result, bytes }))) ? '' : t('editor.drafts.incomingFailed');
}
function openPasteDialog() {
  $('paste-result').textContent = '';
  $('paste-dialog').showModal();
  focusField($('paste-text'));
}
export async function loadPasted(text) {
  if (!text.trim()) {
    $('paste-result').textContent = t('editor.paste.empty');
    return;
  }
  const message = await receivePastedText(text);
  if (message) $('paste-result').textContent = message;
}
/** Whether a draft was brought over (`#draft=` opened) or is being (`#paste`: its dialog is open). */
export async function receiveHash(found) {
  if (!found) return false;
  if (found.kind === 'draft') return receiveDraftPayload(found.payload);
  if (location.hash === '#paste') history.replaceState(null, '', location.pathname + location.search);
  openPasteDialog();
  return true;
}
/** Insert a timing note in the current language only when its words are available. */
async function fillShareNote(setNote) {
  const key = state.watched ? 'editor.share.watchedNote' : 'editor.share.unheardNote',
    input = $('share-note'),
    note = fileWord(key);
  if (note === null) return false;
  input.value = note;
  setNote(note);
  input.focus();
  return true;
}
export function fileName(song, suffix = '') {
  const base = P.folderName(
    [song.artist, song.title].filter(Boolean).join(' - ') || fileWord('editor.share.defaultFileName') || 'cheer'
  );
  return `${base}${suffix}.cheer.json`;
}
/** A cheer made here without ever being checked against the recording, and not yet saying so in its note. */
const unheard = () => !state.heard && chart().events.length > 0 && !(chart().credits.note || '').trim();
export function saveLocal() {
  const saved = E.localSave(chart()); // A file the reader would refuse to open (over 512 KB) is not written; the draft here stays.
  if (saved.text === null)
    return notify.action('editor.status.file.saveFailed', { issues: saved.errors.map(issueText).join(' ') });
  download(fileName(chart().song), saved.text);
  markExported();
  if (saved.errors.length) return notify.action('editor.status.file.savedWithIssues', { issues: firstIssues(saved) }); // Report reopen errors now.
  notify.reply('editor.status.file.saved');
}
export let draftSnapshot = null;
let draftCopyPending = false;
const setCopyPending = pending => {
  draftCopyPending = pending;
  $('draft-copy').disabled = pending;
};
const draftResult = (key, vars) => {
  $('draft-result').textContent = t(key, vars);
};
export function resetDraftLink() {
  draftSnapshot = null;
  const link = $('draft-launch');
  link.hidden = true;
  link.removeAttribute('href');
  $('draft-result').textContent = '';
  $('draft-copy').disabled = draftCopyPending;
}
/** Send the explicit tempo and community source with the draft. Omit analysed and provisional grids. */
function handoffExtras() {
  // With audio loaded, its tempo is the chart's only when the recording is this chart's length.
  const hand = handMade(state.grid),
    sameRecording = !hasAudio() || Math.abs(duration() - chart().song.duration) <= 0.5;
  const grid =
    hand && sameRecording && duration() > 0
      ? { bpm: Math.round(hand.bpm * 1e6) / 1e6, anchor: Math.round(barLineInside(hand) * 1e6) / 1e6 }
      : null;
  return {
    grid,
    source: state.sourcePath && state.sourceSha256 ? { path: state.sourcePath, sha256: state.sourceSha256 } : null,
  };
}
export async function openDraftInLiveglow() {
  if (draftCopyPending) return;
  resetDraftLink();
  const snapshot = chart();
  draftSnapshot = snapshot;
  setCopyPending(true);
  // Copies are serial. Closing or editing clears the snapshot even if undo restores the same chart.
  const current = () => draftSnapshot === snapshot && snapshot === chart() && $('draft-dialog').open;
  try {
    const extras = handoffExtras(),
      result = await E.copyLocalDraft(snapshot, text => navigator.clipboard.writeText(text), extras);
    if (!current()) return;
    if (result.errors) return draftResult('editor.draft.fixChart', { issues: firstIssues(result) });
    if (!result.url) return draftResult('editor.draft.copiedNoLink');
    const link = Object.assign($('draft-launch'), { href: result.url, hidden: false }),
      dropped = extras.source && !result.url.includes('&path=');
    draftResult(dropped ? 'editor.draft.copiedWithoutSource' : 'editor.draft.copied');
    link.click();
  } catch {
    if (current()) draftResult('editor.draft.copyFailed');
  } finally {
    setCopyPending(false);
  }
}
let shareInitialCredits = null,
  accountless = null;
const shareRows = { selfMade: [], referenced: [] };
export let shareEditsPending = false;
const publishedShare = () => !!(chart().submittedBy || state.sourcePath);
/** Keep the original authors and licence when switching between a repost and a personal edition. */
function sharePreview() {
  const current = chart(),
    author = $('share-author').value.trim(),
    repost = $('share-repost').checked;
  if (publishedShare()) return { prepared: current, author, repost };
  const kind = repost ? 'referenced' : 'selfMade',
    lines = repost ? [$('share-link').value.trim()] : $('share-citations').value.split(/\r?\n/);
  const entries = E.followSourceRows(shareRows[kind], lines, current.credits, repost);
  shareRows[kind] = entries;
  const origin = { kind, rows: entries },
    credits = { ...(shareInitialCredits || current.credits), note: current.credits.note };
  if (repost) {
    credits.references = current.credits.references;
    Object.assign(origin, {
      link: lines[0],
      consented: document.querySelector('input[name="consent"]:checked').value === 'yes',
    });
  }
  const prepared = { ...current, credits: E.shareCredits(credits, author, origin) };
  return { prepared, author, repost, kind, entries };
}
/** Clearing either field removes it from a draft. Only a named song can have a submission path. */
const shareFolder = song =>
  typeof song.title === 'string' && typeof song.artist === 'string' ? P.expectedFolder(song) : null;
/** Update only on request and while the song still belongs to the original folder. Otherwise submit a new file. */
function shareTarget(prepared) {
  const path = state.sourcePath,
    folder = path && shareFolder(prepared.song);
  const sameFolder = folder && P.nameKey(path.split('/').slice(0, 3).join('/')) === P.nameKey(folder);
  $('share-target').hidden = !sameFolder;
  return sameFolder && document.querySelector('input[name="target"]:checked').value === 'edit' ? path : null;
}
export function renderShare() {
  $('share-unheard').hidden = !unheard();
  $('share-unheard-text').textContent = t(state.watched ? 'editor.share.watchedHint' : 'editor.share.unheardHint');
  const { prepared, author, repost } = sharePreview();
  $('share-referenced').hidden = !repost;
  $('share-citations-row').hidden = repost;
  const published = publishedShare();
  setText($('share-details-summary'), t(published ? 'editor.issues.creditsNote' : 'editor.share.moreDetails'));
  const { outcome, issues } = E.reviewForSharing(prepared, lyricIndex());
  renderShareVideos(issues);
  let message = '',
    mode = null;
  if (outcome.kind === 'blocked') {
    const issues = outcome.issues
      .slice(0, 3)
      .map(found => {
        const { where, sentence, detail } = issueParts(found, prepared);
        if (where && detail) return t('editor.share.issueAtDetailed', { where, sentence, detail });
        return where
          ? t('editor.share.issueAt', { where, sentence })
          : detail
            ? t('editor.share.issueDetailed', { sentence, detail })
            : sentence;
      })
      .join(' ');
    const count = outcome.issues.length - 3;
    message = count > 0 ? t('editor.share.blockedMore', { issues, count }) : t('editor.share.blocked', { issues });
  } else if (outcome.kind === 'noteOnly') {
    message = t('editor.share.noteOnly');
    mode = 'note';
  } else if (outcome.kind === 'file' || outcome.kind === 'unchecked') {
    mode = 'file';
    if (!published && repost) message = t('editor.share.referenced'); // The guide covers sharing and licensing. A repost still needs consent.
  }
  setText($('share-outcome'), message);
  $('share-dialog').classList.toggle('source-note-only', mode === 'note');
  setText($('share-download'), t(mode === 'note' ? 'editor.share.downloadNote' : 'editor.share.downloadFile'));
  $('share-download').disabled = !mode;
  const editing = shareTarget(prepared);
  $('share-github').disabled = mode !== 'file';
  const source = state.sourcePath ? { path: state.sourcePath, sha256: state.sourceSha256 } : null;
  const locked = !!shareInitialCredits?.authors.length; // Only the visitor's own draft identifies them. Imported credits can name anyone.
  const authors = locked ? shareInitialCredits.authors.map(entry => entry.name) : author ? [author] : [],
    foreign = locked && (published || state.authorsFromFile);
  accountless?.refresh(mode === 'file', { authors, foreign }, editing ? source : null, chart(), source);
  return { prepared, outcome, mode, author, editing };
}
export function storeShareEdits() {
  if (!shareEditsPending || publishedShare()) return true;
  const before = chart(),
    { prepared, entries, kind, repost } = sharePreview(),
    complete = E.saveShareCredits(state.ed, prepared, entries);
  shareRows[kind] = E.savedFormRows(entries, chart().credits, repost);
  shareEditsPending = false;
  if (before !== chart()) changed({ panel: false, timeline: false });
  return complete;
}
/** Direct exports need confirmation without lyrics. The submission service checks lyrics itself. */
async function exportShare(github) {
  const { prepared, outcome, mode, author, editing } = renderShare();
  const name = fileName(
    prepared.song,
    fileWord(mode === 'note' ? 'editor.share.noteSuffix' : 'editor.share.fileSuffix') ?? ''
  );
  if (!github && mode === 'note') {
    download(name.replace(/\.cheer\.json$/, '.txt'), outcome.note, 'text/plain;charset=utf-8');
    return notify.brief('editor.status.share.downloadedNote');
  }
  if (mode !== 'file' || (outcome.kind === 'unchecked' && !confirm(t('editor.share.confirmExport')))) return;
  const content = outcome.kind === 'unchecked' ? E.serialize(prepared) : outcome.text;
  if (!github) {
    download(name, content);
    markExported();
    return notify.brief('editor.status.share.downloadedFile');
  }
  const path =
    editing ||
    `${P.expectedFolder(prepared.song)}/${P.folderName(author) || fileWord('editor.share.defaultFileName') || 'cheer'}.cheer.json`;
  if (!editing) markExported();
  const how = await openOnGitHub({ path, editing: !!editing, text: content, name });
  if (editing) {
    markExported();
    if (how === 'copied') notify.action('editor.status.share.editCopied');
    else notify.done('editor.status.share.editDownloaded');
  } else if (how === 'opened') notify.done('editor.status.share.newFile');
  else notify.action(how === 'copied' ? 'editor.status.share.largeCopied' : 'editor.status.share.largeDownloaded');
  $('share-dialog').close();
}
export function wantShareIds() {
  shareIdsWanted = true;
}
export function wireShare(editKey, submission) {
  accountless = submission;
  const sources = document.querySelectorAll(
      '#share-repost, #share-citations, #share-dialog input[name="consent"], #share-link'
    ),
    author = $('share-author');
  $('open-share').addEventListener('click', () => {
    $('share-video-result').textContent = '';
    const credits = chart().credits;
    shareInitialCredits = credits;
    shareEditsPending = false;
    const source = E.shareOrigin(credits),
      published = publishedShare();
    author.value = credits.authors.map(entry => entry.name).join(t('editor.share.note.nameJoin'));
    author.readOnly = published || credits.authors.length > 0;
    for (const field of sources) field.disabled = published;
    $('share-repost').checked = source.kind !== 'selfMade';
    $('share-details').open = $('share-repost').checked;
    Object.assign(shareRows, { selfMade: E.shareFormRows(credits), referenced: E.shareFormRows(credits, true) });
    $('share-citations').value = shareRows.selfMade.map(row => row.text).join('\n');
    $('share-link').value = source.link || '';
    $('share-note').value = credits.note || '';
    document.querySelector(`input[name="consent"][value="${source.consented ? 'yes' : 'unsure'}"]`).checked = true;
    $('share-dialog').showModal();
    void submission.open(nickname => {
      const folder = nickname && shareFolder(chart().song);
      return folder ? folder + '/' + P.folderName(nickname) + '.cheer.json' : null;
    });
    renderShare();
  });
  for (const field of [author, ...sources]) {
    field.addEventListener('input', () => {
      shareEditsPending = true;
      renderShare();
    });
    field.addEventListener('change', storeShareEdits);
  }
  $('share-target').addEventListener('input', renderShare);
  // Published notes remain editable for timing corrections. Authorship and terms stay locked.
  const setNote = text =>
    changeFields(draft => draft.credits, { note: text.trim() ? text : '' }, 'credits:note', {
      panel: false,
      timeline: false,
    });
  editText($('share-note'), setNote);
  $('share-note-fill').addEventListener('click', () => fillShareNote(setNote));
  $('share-download').addEventListener('click', () => exportShare(false));
  $('share-github').addEventListener('click', () => exportShare(true));
  $('share-dialog').addEventListener('close', () => {
    if (!storeShareEdits()) notify.action('editor.status.share.referenceUnsaved');
    shareInitialCredits = null;
    shareEditsPending = false;
    submission.close();
    editKey.reset();
  });
}
