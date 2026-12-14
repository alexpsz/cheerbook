// Export the visible chart as ASS, SRT or video timestamps. Return focus to the menu trigger on close.
import { download, focusOnClose } from '/editor/dom.js';
const CREDIT_NOTES = {
  // Explicit keys for catalog checks. No note for originals without a license.
  attribution: 'editor.export.creditNote.attribution',
  free: 'editor.export.creditNote.free',
  consented: 'editor.export.creditNote.consented',
  restricted: 'editor.export.creditNote.restricted',
};
export function setupSubtitleExport({ $, t, lib, chart, songStart, describeStart, shareLink, fileName, returnFocus }) {
  const S = lib.subtitles,
    dialog = $('export-dialog'),
    opener = $('open-export'),
    status = $('export-status');
  const clocks = [...dialog.querySelectorAll('input[name="export-clock"]')];
  const actions = ['export-ass', 'export-srt', 'export-stamps', 'export-stamps-copy'].map($);
  let picked = null; // The clock the maker picked in this visit; until then a loaded video decides.
  /** Where the song's 0 s is in the video the export follows, or null on the song's own clock. */ function followed() {
    const start = songStart();
    if (!Number.isFinite(start)) return null;
    return (picked || 'video') === 'video' ? start : null;
  }
  const options = () => ({
    songStart: followed(),
    parts: !$('export-parts-row').hidden && $('export-parts').checked,
    echoLabel: t('editor.kind.echo'),
  });
  /** Who to credit and the line that says so (lib/subtitles.js); the library's own cheers also give their link. */ function credited() {
    const link = shareLink(),
      credit = S.credit(chart(), { published: link !== null });
    const by = t('editor.export.creditBy', { names: credit.authors.join(t('editor.share.note.nameJoin')) });
    return { credit, line: S.creditLine(credit, { by, link }) };
  }
  function render() {
    const start = songStart(),
      loaded = Number.isFinite(start),
      video = followed() !== null;
    $('export-clock').hidden = !loaded;
    for (const radio of clocks) radio.checked = radio.value === (video ? 'video' : 'song');
    $('export-parts-row').hidden = !chart().events.some(event => event.kind === 'part');
    const { cues, skipped } = S.cues(chart(), options());
    const notes = [
      !loaded
        ? t('editor.export.songOnly')
        : video
          ? t('editor.export.clockVideoNote', { start: describeStart(start) })
          : t('editor.export.clockSongNote'),
    ];
    if (skipped) notes.push(t('editor.export.skipped', { count: skipped }));
    if (!cues.length) notes.push(t('editor.export.empty'));
    $('export-clock-note').textContent = notes.join(' ');
    for (const button of actions) button.disabled = !cues.length;
    const { credit, line } = credited(),
      note = line && CREDIT_NOTES[credit.kind];
    $('export-credit').hidden = !line;
    $('export-credit-text').textContent = line;
    Object.assign($('export-credit-note'), {
      textContent: note ? t(note, { license: lib.paths.licenseName(credit.license ?? '') }) : '',
      hidden: !note,
    });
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
    changed();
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
  for (const radio of clocks)
    radio.addEventListener('change', () => {
      if (radio.checked) picked = radio.value;
      changed();
    });
  $('export-parts').addEventListener('change', changed);
  $('export-ass').addEventListener('click', () =>
    save('.ass', S.toASS(chart(), { ...current(), comment: credited().line }), 'text/x-ssa;charset=utf-8')
  );
  $('export-srt').addEventListener('click', () =>
    save('.srt', S.toSRT(chart(), current()), 'application/x-subrip;charset=utf-8')
  );
  $('export-stamps').addEventListener('click', () =>
    save('.txt', S.toTimestamps(chart(), current()), 'text/plain;charset=utf-8')
  );
  $('export-stamps-copy').addEventListener('click', () =>
    copy(S.toTimestamps(chart(), current()), () => t('editor.export.copyFailedDownload'))
  );
  $('export-credit-copy').addEventListener('click', () =>
    copy($('export-credit-text').textContent, () => {
      getSelection().selectAllChildren($('export-credit-text')); // Clipboard refused. Select the visible line for manual copying.
      return t('editor.export.copyFailedManual');
    })
  );
  focusOnClose(dialog, returnFocus);
  opener.hidden = false;
  return { open, dialog };
}
