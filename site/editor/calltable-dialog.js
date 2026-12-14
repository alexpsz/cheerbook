// Preview pasted calls locally. The pasted table is neither saved nor sent. Only cues enter the chart.
import { h, clear, debounce, formatTime, focusOnClose } from '/editor/dom.js';
const PREVIEW_LIMIT = 300,
  LINES_LISTED = 8,
  PROBLEMS_LISTED = 50;
/** Each catalog key ends with the code from the reader. Keep full keys visible to the catalog check. */
const byCode = keys => Object.fromEntries(keys.map(key => [key.split('.').at(-1), key]));
const ISSUE_KEYS = byCode([
  'editor.calltable.issue.unclosedBracket',
  'editor.calltable.issue.unmatchedClose',
  'editor.calltable.issue.emptyCue',
  'editor.calltable.issue.echoWithoutLyric',
  'editor.calltable.issue.badTime',
  'editor.calltable.issue.lineTooLong',
  'editor.calltable.issue.repeatCapped',
]);
const NOTE_KEYS = byCode([
  'editor.calltable.note.standardMix',
  'editor.calltable.note.unknownMix',
  'editor.calltable.note.namePlaceholder',
  'editor.calltable.note.note',
  'editor.calltable.note.needsMember',
  'editor.calltable.note.tooLong',
  'editor.calltable.note.pastEnd',
  'editor.calltable.note.noRoom',
]);
// Mount inside the phone editor. Preview applied playback times. Restore focus to the menu trigger as the opener disappears.
export function setupCalltableDialog({ t, lib, host, opener, returnFocus, context, onImport, loadLyrics }) {
  const CT = lib.calltable;
  const ids = {
    title: 'calltable-title',
    intro: 'calltable-intro',
    lyrics: 'calltable-lyrics',
    text: 'calltable-text',
    summary: 'calltable-summary',
  };
  const lyricsText = h('span', { id: ids.lyrics }),
    lyricsButton = h('button', { hidden: true }, t('editor.menu.loadLyrics'));
  const lyricsNote = h('p', { class: 'meta' }, lyricsText, ' ', lyricsButton);
  const field = h('textarea', {
    id: ids.text,
    rows: 8,
    spellcheck: 'false',
    autocomplete: 'off',
    class: 'field',
    placeholder: t('editor.calltable.placeholder'),
    'aria-describedby': ids.lyrics,
  });
  const summary = h('p', { id: ids.summary, role: 'status', 'aria-live': 'polite' }),
    append = h('p', { class: 'meta', hidden: true });
  const problemList = h('ul', { class: 'issues' }),
    problemTitle = h('summary', {}),
    problems = h('details', { hidden: true }, problemTitle, problemList);
  const list = h('ul', { class: 'issues', 'aria-label': t('editor.calltable.previewLabel') }),
    more = h('p', { class: 'meta', hidden: true });
  const preview = h('div', { class: 'callnames', hidden: true }, list, more),
    cancel = h('button', {}, t('editor.dialog.cancel'));
  const apply = h('button', { class: 'button primary', disabled: true }, t('editor.calltable.import'));
  const dialog = h(
    'dialog',
    { class: 'dialog', id: 'calltable-dialog', 'aria-labelledby': ids.title, 'aria-describedby': ids.intro },
    h(
      'div',
      { class: 'dialog-body' },
      h('h2', { id: ids.title }, t('editor.calltable.title')),
      h(
        'div',
        { class: 'dialog-scroll' },
        h('p', { id: ids.intro }, t('editor.calltable.intro')),
        lyricsNote,
        h('label', { class: 'ed-field block' }, h('span', {}, t('editor.calltable.field')), field),
        summary,
        append,
        problems,
        preview
      ),
      h('div', { class: 'dialog-row end' }, cancel, apply)
    )
  );
  host.append(dialog);
  let result = null,
    lastMisread = null;
  /** Reads the pasted text against the editor as it is now. */ function read() {
    const { chart, lyrics, library, entries, maxEvents } = context(),
      offset = Number.isFinite(chart.offset) ? chart.offset : 0;
    const duration = chart.song && chart.song.duration > 0 ? chart.song.duration : undefined;
    const table = CT.parse(field.value, { library, entries, members: chart.members }),
      drafted = CT.draft(table, { lyrics });
    // The times shown and the times written are the same finalized ones (rounded file times).
    const items = CT.finalize(CT.arrange(drafted.items, { duration }), { offset, songDuration: duration }),
      events = CT.events(items);
    const room = maxEvents - chart.events.length;
    const count = events.length + (drafted.overflow || 0); // Count even excess repeats. Skip serialization when nothing fits.
    return {
      table,
      drafted,
      items,
      events,
      count,
      members: chart.members,
      existing: chart.events.length,
      room,
      limit: maxEvents,
      tooBig: events.length > 0 && count <= room && overSize(chart, events),
    };
  }
  /** Whether the draft with these events added would be over the reader's file limit, as the editor writes it. */ function overSize(
    chart,
    events
  ) {
    let text;
    try {
      text = lib.editor.serialize({ ...chart, events: chart.events.concat(events) });
    } catch {
      return false;
    } // a value with no JSON form: the editor's own save says so
    return new TextEncoder().encode(text).length > lib.cheer.MAX_BYTES;
  }
  function where(item, anyPlaced) {
    if (item.reason) return t('editor.calltable.where.skipped');
    const time = formatTime(item.played ? item.played.start : item.event.start); // Playback time after applying offset and rounding.
    if (!item.arranged) return time;
    return anyPlaced ? t('editor.calltable.where.arranged', { time }) : t('editor.calltable.where.arrangedOnly'); // Provisional times only sort cues.
  }
  function what(item, table, members) {
    const { event } = item,
      kind = t(lib.editor.eventLabelKey(event.echo ? 'echo' : event.kind));
    const names = (event.members || [])
      .map(id => (members.find(member => member.id === id) || { name: id }).name)
      .join(t('editor.calltable.nameSeparator'));
    const text = event.echo
      ? table.rows[item.row].lyric
      : event.kind === 'part'
        ? names
        : names
          ? t('editor.calltable.withMembers', { text: event.text || '', names })
          : event.text;
    return text ? `${kind} · ${text}` : kind;
  }
  function detail(item, table) {
    const row = table.rows[item.row],
      cue = item.cue >= 0 ? row.cues[item.cue] : null;
    const parts = [t('editor.calltable.line', { line: row.line })];
    if (row.lyric && !item.event.echo) parts.push(row.lyric);
    const note = item.reason || (cue && cue.guess);
    if (note && NOTE_KEYS[note]) parts.push(t(NOTE_KEYS[note], { limit: CT.LIMITS[item.event.kind] || 0 }));
    if (item.shifted) parts.push(t('editor.calltable.note.moved'));
    return parts.join(' · ');
  }
  function counts(items, events) {
    const arranged = items.filter(item => item.arranged).length,
      skipped = items.filter(item => item.reason).length,
      parts = [];
    if (events.length - arranged) parts.push(t('editor.calltable.count.placed', { count: events.length - arranged }));
    if (arranged) parts.push(t('editor.calltable.count.arranged', { count: arranged }));
    if (skipped) parts.push(t('editor.calltable.count.skipped', { count: skipped }));
    return t('editor.calltable.summary', { count: items.length, parts: parts.join(t('editor.calltable.separator')) });
  }
  function renderProblems(table, drafted) {
    clear(problemList);
    const seen = new Set(); // One entry per line and kind of problem, and only so many nodes: a huge paste stays quick.
    for (const issue of table.issues.concat(drafted.issues)) {
      if (!ISSUE_KEYS[issue.code]) continue;
      const id = issue.line + ':' + issue.code;
      if (seen.has(id)) continue;
      seen.add(id);
      if (seen.size > PROBLEMS_LISTED) continue;
      problemList.append(
        h('li', { class: 'error' }, t(ISSUE_KEYS[issue.code], { line: issue.line, limit: issue.limit || 0 }))
      );
    }
    if (seen.size > PROBLEMS_LISTED)
      problemList.append(
        h('li', { class: 'error' }, t('editor.calltable.problemsMore', { count: seen.size - PROBLEMS_LISTED }))
      );
    const missing = drafted.issues.filter(issue => issue.code === 'lyricNotFound').map(issue => issue.line); // Group missing lyrics in table order.
    if (missing.length) {
      const shown = missing.slice(0, LINES_LISTED).join(t('common.list.separator'));
      const lines = missing.length > LINES_LISTED ? t('editor.calltable.linesMore', { lines: shown }) : shown;
      problemList.append(h('li', {}, t('editor.calltable.issue.lyricNotFound', { count: missing.length, lines })));
    }
    problemTitle.textContent = t('editor.calltable.problemsTitle', { count: seen.size + missing.length });
    problems.hidden = !problemList.childElementCount;
    const misread = seen.size > 0; // Only a change to skipped or misread status overrides manual expansion.
    if (misread !== lastMisread) problems.open = misread;
    lastMisread = misread;
  }
  function render() {
    if (!field.value.trim()) {
      result = null;
      summary.textContent = '';
      append.hidden = true;
      preview.hidden = true;
      problems.hidden = true;
      Object.assign(apply, { disabled: true, textContent: t('editor.calltable.import') });
      return;
    }
    result = read();
    const { table, drafted, items, events, members, existing, room, tooBig } = result;
    const tooLarge = table.issues.some(issue => issue.code === 'tooLarge'),
      tooMany = result.count > room;
    if (tooLarge) summary.textContent = t('editor.calltable.tooLarge');
    else if (!items.length) summary.textContent = t('editor.calltable.empty');
    else if (tooMany && room <= 0) summary.textContent = t('editor.calltable.full', { limit: result.limit });
    else if (tooMany)
      summary.textContent = t('editor.calltable.tooMany', { count: result.count, room, limit: result.limit });
    else summary.textContent = tooBig ? t('editor.calltable.tooBig') : counts(items, events);
    append.hidden = !(existing && events.length && !tooMany && !tooBig);
    append.textContent = append.hidden ? '' : t('editor.calltable.append', { count: existing });
    renderProblems(table, drafted);
    clear(list);
    const anyPlaced = items.some(item => item.placed && !item.arranged && !item.reason);
    for (const item of items.slice(0, PREVIEW_LIMIT)) {
      const cue = item.cue >= 0 ? table.rows[item.row].cues[item.cue] : null,
        flagged = item.reason || item.arranged || (cue && cue.guess);
      list.append(
        h(
          'li',
          { class: item.reason ? 'error' : flagged ? '' : 'ok' },
          h('span', { class: 'issue-where' }, where(item, anyPlaced)),
          h('span', { class: 'issue-what' }, what(item, table, members)),
          h('span', { class: 'issue-detail' }, detail(item, table))
        )
      );
    }
    more.hidden = items.length <= PREVIEW_LIMIT;
    more.textContent = more.hidden ? '' : t('editor.calltable.more', { count: items.length - PREVIEW_LIMIT });
    preview.hidden = !items.length;
    apply.disabled = !events.length || tooMany || tooLarge || tooBig;
    apply.textContent =
      events.length && !apply.disabled
        ? t('editor.calltable.importCount', { count: events.length })
        : t('editor.calltable.import');
  }
  field.addEventListener('input', debounce(render, 150));
  function open() {
    const { lyrics } = context();
    lyricsText.textContent = t(lyrics ? 'editor.calltable.lyricsReady' : 'editor.calltable.lyricsMissing');
    lyricsButton.hidden = !!lyrics || !loadLyrics;
    dialog.returnValue = ''; // Esc leaves the last returnValue in place; a stale 'lyrics' would keep the focus from coming back.
    lastMisread = null;
    render();
    const phone = !!host.dataset.phone; // On a phone the sheet opens with focus on itself, so the keyboard does not cover it at once.
    if (phone) dialog.tabIndex = -1;
    else dialog.removeAttribute('tabindex');
    dialog.showModal();
    if (phone) dialog.focus({ preventScroll: true });
    else field.focus();
  }
  function importNow() {
    render();
    if (!result || apply.disabled) return;
    const arranged = result.items.filter(item => item.arranged && !item.reason).length,
      count = result.events.length;
    const message = arranged
      ? t('editor.calltable.imported', { count, arranged })
      : t('editor.calltable.importedAll', { count });
    onImport(result.events, message);
    field.value = '';
    result = null;
    dialog.close('apply');
  }
  opener.addEventListener('click', open);
  cancel.addEventListener('click', () => dialog.close('cancel'));
  apply.addEventListener('click', importNow);
  lyricsButton.addEventListener('click', () => {
    dialog.close('lyrics');
    loadLyrics();
  });
  focusOnClose(dialog, returnFocus, () => dialog.returnValue !== 'lyrics');
  return { open, dialog };
}
