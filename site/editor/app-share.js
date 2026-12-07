// Share links, Liveglow handoffs, exports and the share form.
import { state, $, t, HO, cheer, fileWord, P, chart, E, hasAudio, duration, lyricTexts, REPO } from '/editor/app.js';
import { statusWord, status } from '/editor/app-status.js';
import { issueText, issueParts } from '/editor/app-timeline.js';
import { focusField } from '/editor/app-phone.js';
import { download, setText } from '/editor/dom.js';
import { handMade, barLineInside } from '/editor/app-beat.js';
import { renderShareVideos } from '/editor/app-video.js';
import { bring, sourceUnchanged, markExported, changed } from '/editor/app-drafts.js';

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
export const shareLink = () => { const id = sourceUnchanged() && shareIds ? shareIds.get(state.sourcePath) : null; return id ? `${location.origin}/s/${id}/` : null; }; // The short link of the chart on screen, or null: not from the library, changed since, or not in the index.
export function syncShareLink() {
  if (state.sourcePath && shareIdsWanted && !shareIdsLoading && Date.now() >= shareIdsNotBefore) loadShareIds();
  $('copy-link').hidden = !shareLink();
}
export async function copyShareLink() {
  const link = shareLink();
  if (!link) return;
  try {
    await navigator.clipboard.writeText(link);
    status(statusWord('editor.status.share.linkCopied'), true, { kind: 'reply' });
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

function receiveDraftPayload(payload) {
  return bring(async () => {
    if (typeof DecompressionStream !== 'function') { status(statusWord('editor.status.draft.unsupported'), true); return; }
    const result = await HO.decode(payload);
    if (!result.ok) { status(statusWord('editor.status.draft.decodeFailed', { reason: handoffReason(result) }), true); return; }
    return { ...result, payload };
  });
}

/** Text pasted as a cheer file: the same checks as "导入应援…". Returns a message, or '' once it is open. */
export async function receivePastedText(text) {
  // Each character is at least one byte, so text this long is over the limit without encoding it.
  const bytes = text.length > cheer.MAX_BYTES ? null : new TextEncoder().encode(text);
  if (!bytes || bytes.length > cheer.MAX_BYTES) return t('editor.paste.tooLarge');
  const result = cheer.parse(bytes, { sharedFile: false });
  if (!result.valid) return t('editor.paste.invalid', { issues: result.errors.slice(0, 2).map(issueText).join(' ') });
  return await bring(() => ({ ...result, bytes })) ? '' : t('editor.drafts.incomingFailed');
}

function openPasteDialog() {
  $('paste-result').textContent = '';
  $('paste-dialog').showModal();
  focusField($('paste-text'));
}

export async function loadPasted(text) {
  if (!text.trim()) { $('paste-result').textContent = t('editor.paste.empty'); return; }
  const message = await receivePastedText(text);
  if (message) {
    $('paste-result').textContent = message;
    return;
  }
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
  const key = state.watched ? 'editor.share.watchedNote' : 'editor.share.unheardNote';
  const input = $('share-note');
  const note = fileWord(key);
  if (note === null) return false;
  input.value = note;
  setNote(note);
  input.focus();
  return true;
}

export function fileName(song, suffix = '') {
  const base = P.folderName([song.artist, song.title].filter(Boolean).join(' - ') || fileWord('editor.share.defaultFileName') || 'cheer');
  return `${base}${suffix}.cheer.json`;
}

/** A cheer made here without ever being checked against the recording, and not yet saying so in its note. */
const unheard = () => !state.heard && chart().events.length > 0 && !(chart().credits.note || '').trim();

export function saveLocal() {
  // A file the reader would refuse to open (over 512 KB) is not written; the draft here stays.
  const saved = E.localSave(chart());
  if (saved.text === null) { status(statusWord('editor.status.file.saveFailed', { issues: saved.errors.map(issueText).join(' ') }), true); return; }
  download(fileName(chart().song), saved.text);
  markExported();
  // A file that cannot be opened again is a problem with the click just made: it shows at once.
  if (saved.errors.length) { status(statusWord('editor.status.file.savedWithIssues', { issues: saved.errors.slice(0, 2).map(issueText).join(' ') }), true); return; }
  status(statusWord('editor.status.file.saved'), true, { kind: 'reply' });
}

// CheerEditor replaces its immutable chart on edits. A completed copy is usable only while
// that snapshot and its dialog are still current, including when an earlier write finishes late.
export let draftSnapshot = null;
let draftAttempt = 0;
let draftCopyPending = false;
export function resetDraftLink() {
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

export async function openDraftInLiveglow() {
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
    if (!result.url) { $('draft-result').textContent = t('editor.draft.copiedNoLink'); return; }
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

let shareInitialCredits = null, accountless = null;
let citationRows = [], repostRows = [];
export let shareEditsPending = false;
const publishedShare = () => !!(chart().submittedBy || state.sourcePath);

function shareChoice() {
  if (!$('share-repost').checked) {
    citationRows = E.followSourceRows(citationRows, $('share-citations').value.split(/\r?\n/), chart().credits);
    return { kind: 'selfMade', rows: citationRows };
  }
  const consent = document.querySelector('input[name="consent"]:checked').value;
  const link = $('share-link').value.trim();
  repostRows = E.followSourceRows(repostRows, [link], chart().credits, true);
  return { kind: 'referenced', rows: repostRows, link: link || undefined, consented: consent === 'yes' };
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

export function renderShare() {
  $('share-unheard').hidden = !unheard();
  $('share-unheard-text').textContent = t(state.watched ? 'editor.share.watchedHint' : 'editor.share.unheardHint');
  const choice = shareChoice();
  $('share-referenced').hidden = choice.kind !== 'referenced';
  $('share-citations-row').hidden = choice.kind === 'referenced';
  const author = $('share-author').value.trim();
  const published = publishedShare();
  // With the links and sources locked, what this section still offers on a published chart is the note.
  setText($('share-details-summary'), t(published ? 'editor.issues.creditsNote' : 'editor.share.moreDetails'));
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
    // What sharing keeps and under which license is the guide's to say (its link sits by the buttons); here only
    // what the visitor still has to do: a repost names the author's consent.
    if (!published && choice.kind === 'referenced') message = t('editor.share.referenced');
  }
  setText($('share-outcome'), message);
  $('share-dialog').classList.toggle('source-note-only', mode === 'note');
  setText($('share-download'), t(mode === 'note' ? 'editor.share.downloadNote' : 'editor.share.downloadFile'));
  $('share-download').disabled = !mode;
  const editing = shareTarget(prepared);
  $('share-github').disabled = mode !== 'file';
  const source = state.sourcePath ? { path: state.sourcePath, sha256: state.sourceSha256 } : null;
  // Authors already in the file when the dialog opened, on a chart from the community or an imported file, may be
  // anyone's; a name the visitor typed into 作者名 on a draft of their own is theirs.
  const locked = !!shareInitialCredits?.authors.length;
  const authors = locked ? shareInitialCredits.authors.map(entry => entry.name) : author ? [author] : [];
  const foreign = locked && (published || state.authorsFromFile);
  accountless?.refresh(mode === 'file', { authors, foreign }, editing ? source : null, current, source);
  return { prepared, outcome, mode, author, editing, choice };
}

export function storeShareEdits() {
  if (!shareEditsPending || publishedShare()) return true;
  const before = chart();
  const { prepared, choice } = renderShare();
  const complete = E.saveShareCredits(state.ed, prepared, choice.rows);
  if (choice.kind === 'referenced') repostRows = E.savedFormRows(repostRows, chart().credits, true);
  else citationRows = E.savedFormRows(citationRows, chart().credits);
  shareEditsPending = false;
  if (before !== chart()) changed({ panel: false });
  return complete;
}

// The submission service checks lyrics itself. Direct exports have no such check.
function standaloneShareText(prepared, outcome) {
  if (outcome.kind === 'unchecked') return confirm(t('editor.share.confirmExport')) ? E.serialize(prepared) : null;
  return outcome.text;
}

async function submitShareOnGitHub() {
  const { prepared, outcome, mode, author, editing } = renderShare();
  if (mode !== 'file') return;
  const content = standaloneShareText(prepared, outcome);
  if (content === null) return;
  if (editing) {
    // GitHub's edit page cannot be prefilled, so the new text goes to the clipboard (or a download).
    let copied = false;
    try { await navigator.clipboard.writeText(content); copied = true; } catch { download(fileName(prepared.song, (fileWord('editor.share.fileSuffix') ?? '')), content); }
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
    window.open(base, '_blank', 'noopener');
    status(statusWord(copied ? 'editor.status.share.largeCopied' : 'editor.status.share.largeDownloaded'), true);
  }
  $('share-dialog').close();
}

export function wantShareIds() { shareIdsWanted = true; }

export function wireShare(editKey, submission) {
  accountless = submission;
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
    $('share-repost').checked = source.kind !== 'selfMade';
    $('share-details').open = $('share-repost').checked;
    citationRows = E.shareFormRows(credits);
    repostRows = E.shareFormRows(credits, true);
    $('share-citations').value = citationRows.map(row => row.text).join('\n');
    $('share-link').value = source.link || '';
    $('share-note').value = credits.note || '';
    document.querySelector(`input[name="consent"][value="${source.consented ? 'yes' : 'unsure'}"]`).checked = true;
    $('share-dialog').showModal();
    void submission.open(nickname =>
      nickname ? P.expectedFolder(chart().song) + '/' + P.folderName(nickname) + '.cheer.json' : null);
    renderShare();
  });
  for (const input of document.querySelectorAll('#share-dialog input, #share-citations')) {
    const editsCredits = input.matches('#share-author, #share-repost, #share-citations, #share-link, [name="consent"]');
    input.addEventListener('input', () => {
      if (editsCredits) shareEditsPending = true;
      renderShare();
    });
    if (editsCredits) input.addEventListener('change', storeShareEdits);
  }
  // The maker's note stays editable on a published chart, so a note written before the timing was checked
  // against audio can be corrected in the update; who made it and under what terms stay locked above.
  const setNote = text => {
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
  $('share-dialog').addEventListener('close', () => {
    if (!storeShareEdits()) status(statusWord('editor.status.share.referenceUnsaved'), true);
    shareInitialCredits = null;
    shareEditsPending = false;
    submission.close();
    editKey.reset();
  });
}
