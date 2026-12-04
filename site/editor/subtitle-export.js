// "导出字幕…": the cheer on screen as an ASS or SRT subtitle file, or as the timestamps a video
// description takes, plus a credit line to paste beside them. What is written is lib/subtitles.js, from
// the cheer's own events; the lyrics a maker may have loaded are never handed to this file. Everything
// is made in the page and saved through the browser's download: nothing is sent anywhere.
// The dialog's markup is in page.html (so it closes and hides the video like every other dialog);
// app.js hands over `chart()`, `songStart()` (where the song's 0 s is in the loaded video, or null with
// none), `describeStart(start)` (that start as a sentence) and `shareLink()` (the cheer's short link, or null).
import { download } from '/editor/dom.js';

// Message keys by kind of credit, written out so the catalog check sees every key in use.
const CREDIT_NOTES = {
  attribution: 'editor.export.creditNote.attribution',
  free: 'editor.export.creditNote.free',
  consented: 'editor.export.creditNote.consented',
  restricted: 'editor.export.creditNote.restricted',
};

export function setupSubtitleExport({ $, t, lib, chart, songStart, describeStart, shareLink }) {
  const S = lib.subtitles;
  const dialog = $('export-dialog'), opener = $('open-export'), status = $('export-status');
  const clocks = [...dialog.querySelectorAll('input[name="export-clock"]')];
  const actions = ['export-ass', 'export-srt', 'export-stamps', 'export-stamps-copy'].map($);
  // The clock the maker picked in this visit; until then a loaded video decides.
  let picked = null;

  /** Where the song's 0 s is in the video the export follows, or null on the song's own clock. */
  function followed() {
    const start = songStart();
    if (!Number.isFinite(start)) return null;
    return (picked || 'video') === 'video' ? start : null;
  }
  const options = () => ({ songStart: followed(), parts: !$('export-parts-row').hidden && $('export-parts').checked, echoLabel: t('editor.kind.echo') });

  /** The line to paste beside the export: who made the cheer, under which licence, and where it is. '' with no author. */
  function creditLine() {
    const { authors, license } = S.credit(chart());
    if (!authors.length) return '';
    const link = shareLink();
    const parts = [t('editor.export.creditBy', { names: authors.join(t('editor.share.note.nameJoin')) })];
    if (license) parts.push(lib.paths.LICENSE_NAMES[license] ?? license);
    parts.push('CheerBook' + (link ? ' ' + link : ''));
    return parts.join(' · ');
  }

  function render() {
    const start = songStart(), loaded = Number.isFinite(start), video = followed() !== null;
    $('export-clock').hidden = !loaded;
    for (const radio of clocks) radio.checked = radio.value === (video ? 'video' : 'song');
    $('export-parts-row').hidden = !chart().events.some(event => event.kind === 'part');
    const { cues, skipped } = S.cues(chart(), options());
    const notes = [!loaded ? t('editor.export.songOnly') : video ? t('editor.export.clockVideoNote', { start: describeStart(start) }) : t('editor.export.clockSongNote')];
    if (skipped) notes.push(t('editor.export.skipped', { count: skipped }));
    if (!cues.length) notes.push(t('editor.export.empty'));
    $('export-clock-note').textContent = notes.join(' ');
    for (const button of actions) button.disabled = !cues.length;
    const credit = S.credit(chart()), line = creditLine();
    $('export-credit').hidden = !line;
    $('export-credit-text').textContent = line;
    $('export-credit-note').textContent = line ? t(CREDIT_NOTES[credit.kind], { license: lib.paths.LICENSE_NAMES[credit.license] ?? credit.license ?? '' }) : '';
  }

  /** "artist - title.ass", with characters no file system takes replaced (lib/paths.js). */
  function fileName(extension) {
    const song = chart().song || {};
    return lib.paths.folderName([song.artist, song.title].filter(Boolean).join(' - ') || 'cheer') + extension;
  }
  function save(extension, text, type) {
    const name = fileName(extension);
    download(name, text, type);
    status.textContent = t('editor.export.downloaded', { name });
  }
  async function copy(text, failed) {
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = t('editor.export.copied');
    } catch {
      status.textContent = failed();
    }
  }

  function open() {
    status.textContent = '';
    render();
    dialog.showModal();
  }

  /** A choice changed: what the dialog says follows it, and the last "saved" or "copied" no longer describes it. */
  function changed() {
    status.textContent = '';
    render();
  }
  /** The options an export is made with, the dialog first brought up to date: a video may have loaded while it was open. */
  function current() {
    render();
    return options();
  }

  opener.addEventListener('click', open);
  for (const radio of clocks) radio.addEventListener('change', () => { if (radio.checked) picked = radio.value; changed(); });
  $('export-parts').addEventListener('change', changed);
  $('export-ass').addEventListener('click', () => save('.ass', S.toASS(chart(), { ...current(), comment: creditLine() }), 'text/x-ssa;charset=utf-8'));
  $('export-srt').addEventListener('click', () => save('.srt', S.toSRT(chart(), current()), 'application/x-subrip;charset=utf-8'));
  $('export-stamps').addEventListener('click', () => save('.txt', S.toTimestamps(chart(), current()), 'text/plain;charset=utf-8'));
  $('export-stamps-copy').addEventListener('click', () => copy(S.toTimestamps(chart(), current()), () => t('editor.export.copyFailedDownload')));
  $('export-credit-copy').addEventListener('click', () => copy($('export-credit-text').textContent, () => {
    // The browser refused the clipboard: the line is there to see, so it is selected for copying by hand.
    getSelection().selectAllChildren($('export-credit-text'));
    return t('editor.export.copyFailedManual');
  }));
  // It was opened from the "更多" menu, which is gone by now: the focus goes back to the menu's button.
  dialog.addEventListener('close', () => { if (!$('more-button').hidden) $('more-button').focus({ preventScroll: true }); });
  opener.hidden = false;
  return { open, dialog };
}
