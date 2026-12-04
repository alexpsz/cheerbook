// "导出字幕…": the cheer on screen as an ASS or SRT subtitle file, or as the timestamps a video
// description takes, plus a credit line to paste beside them. What is written is lib/subtitles.js, from
// the cheer's own events; the lyrics a maker may have loaded are never handed to this file. Everything
// is made in the page and saved through the browser's download: nothing is sent anywhere.
// The dialog's markup is in page.html (so it closes and hides the video like every other dialog);
// app.js hands over `chart()`, `songStart()` (where the song's 0 s is in the loaded video, or null with
// none), `describeStart(start)` (that start as a sentence), `shareLink()` (the cheer's short link, or
// null: it is not the library's, or was changed), `fileName(extension)` (the name the editor saves this
// cheer under, ending as given) and `returnFocus` (the button of the menu the dialog is opened from).
import { download, focusOnClose } from '/editor/dom.js';

// Message keys by kind of credit, written out so the catalog check sees every key in use. A maker's
// own cheer that states no licence ('own') gets no note: there is nothing to say about a licence.
const CREDIT_NOTES = {
  attribution: 'editor.export.creditNote.attribution',
  free: 'editor.export.creditNote.free',
  consented: 'editor.export.creditNote.consented',
  restricted: 'editor.export.creditNote.restricted',
};

export function setupSubtitleExport({ $, t, lib, chart, songStart, describeStart, shareLink, fileName, returnFocus }) {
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

  /** Who to credit and the line that says so (lib/subtitles.js); the library's own cheers also give their link. */
  function credited() {
    const link = shareLink(), credit = S.credit(chart(), { published: link !== null });
    const by = t('editor.export.creditBy', { names: credit.authors.join(t('editor.share.note.nameJoin')) });
    return { credit, line: S.creditLine(credit, { by, link }) };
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
    const { credit, line } = credited(), note = line && CREDIT_NOTES[credit.kind];
    $('export-credit').hidden = !line;
    $('export-credit-text').textContent = line;
    $('export-credit-note').textContent = note ? t(note, { license: lib.paths.licenseName(credit.license ?? '') }) : '';
    $('export-credit-note').hidden = !note;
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
  $('export-ass').addEventListener('click', () => save('.ass', S.toASS(chart(), { ...current(), comment: credited().line }), 'text/x-ssa;charset=utf-8'));
  $('export-srt').addEventListener('click', () => save('.srt', S.toSRT(chart(), current()), 'application/x-subrip;charset=utf-8'));
  $('export-stamps').addEventListener('click', () => save('.txt', S.toTimestamps(chart(), current()), 'text/plain;charset=utf-8'));
  $('export-stamps-copy').addEventListener('click', () => copy(S.toTimestamps(chart(), current()), () => t('editor.export.copyFailedDownload')));
  $('export-credit-copy').addEventListener('click', () => copy($('export-credit-text').textContent, () => {
    // The browser refused the clipboard: the line is there to see, so it is selected for copying by hand.
    getSelection().selectAllChildren($('export-credit-text'));
    return t('editor.export.copyFailedManual');
  }));
  focusOnClose(dialog, returnFocus);
  opener.hidden = false;
  return { open, dialog };
}
