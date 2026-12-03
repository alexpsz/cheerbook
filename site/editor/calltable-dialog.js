// "导入文字表…": paste a lyrics-and-brackets call table, see what it reads as, add it to the draft.
// The reading and the times are lib/calltable.js; this file only builds the dialog and shows the
// result. app.js hands over the editor's state through `context()` and adds the events through
// `onImport(events, message)`. The pasted text stays in the page: nothing is sent or stored, and
// the lyric text in it is used only to find lines (it never goes into the cheer file).
import { h, clear, debounce, formatTime } from '/editor/dom.js';

const PREVIEW_LIMIT = 300;
const LINES_LISTED = 8;
const PROBLEMS_LISTED = 50;

// Message keys by code, written out so the catalog check sees every key in use.
const ISSUE_KEYS = {
  unclosedBracket: 'editor.calltable.issue.unclosedBracket',
  unmatchedClose: 'editor.calltable.issue.unmatchedClose',
  emptyCue: 'editor.calltable.issue.emptyCue',
  echoWithoutLyric: 'editor.calltable.issue.echoWithoutLyric',
  badTime: 'editor.calltable.issue.badTime',
  lineTooLong: 'editor.calltable.issue.lineTooLong',
  repeatCapped: 'editor.calltable.issue.repeatCapped',
};
const NOTE_KEYS = {
  standardMix: 'editor.calltable.note.standardMix',
  unknownMix: 'editor.calltable.note.unknownMix',
  namePlaceholder: 'editor.calltable.note.namePlaceholder',
  note: 'editor.calltable.note.note',
  needsMember: 'editor.calltable.note.needsMember',
  tooLong: 'editor.calltable.note.tooLong',
  pastEnd: 'editor.calltable.note.pastEnd',
  noRoom: 'editor.calltable.note.noRoom',
};
const KIND_KEYS = {
  mix: 'editor.calltable.kind.mix',
  call: 'editor.calltable.kind.call',
  note: 'editor.calltable.kind.note',
  part: 'editor.calltable.kind.part',
  echo: 'editor.calltable.kind.echo',
};

/**
 * Builds the dialog inside `host` (the editor, whose dialog and phone styles it needs) and wires
 * `opener` to it. `context()` → { chart, lyrics (timed lines only, or null), library, entries,
 * maxEvents }. Previewed times are the playback times the events will have once written, as the
 * editor's time fields show them; the imported events carry the chart's offset. `loadLyrics()` opens the page's lyrics dialog; `returnFocus` takes the
 * focus back when this one closes (the opener sits in a menu that is gone by then).
 */
export function setupCalltableDialog({ t, lib, host, opener, returnFocus, context, onImport, loadLyrics }) {
  const CT = lib.calltable;
  const ids = { title: 'calltable-title', intro: 'calltable-intro', lyrics: 'calltable-lyrics', text: 'calltable-text', summary: 'calltable-summary' };
  const lyricsText = h('span', { id: ids.lyrics });
  const lyricsButton = h('button', { type: 'button', hidden: true }, t('editor.calltable.loadLyrics'));
  const lyricsNote = h('p', { class: 'meta' }, lyricsText, ' ', lyricsButton);
  const field = h('textarea', {
    id: ids.text, rows: 8, spellcheck: 'false', autocomplete: 'off', class: 'field',
    placeholder: t('editor.calltable.placeholder'), 'aria-describedby': ids.lyrics,
  });
  const summary = h('p', { id: ids.summary, role: 'status', 'aria-live': 'polite' });
  const append = h('p', { class: 'meta', hidden: true });
  const problemList = h('ul', { class: 'issues' });
  const problemTitle = h('summary', {});
  const problems = h('details', { hidden: true }, problemTitle, problemList);
  const list = h('ul', { class: 'issues', 'aria-label': t('editor.calltable.previewLabel') });
  const more = h('p', { class: 'meta', hidden: true });
  const preview = h('div', { class: 'callnames', hidden: true }, list, more);
  const cancel = h('button', { type: 'button' }, t('editor.calltable.cancel'));
  const apply = h('button', { type: 'button', class: 'button primary', disabled: true }, t('editor.calltable.import'));
  const dialog = h('dialog', { class: 'dialog', id: 'calltable-dialog', 'aria-labelledby': ids.title, 'aria-describedby': ids.intro },
    h('div', { class: 'dialog-body' },
      h('h2', { id: ids.title }, t('editor.calltable.title')),
      h('div', { class: 'dialog-scroll' },
        h('p', { id: ids.intro }, t('editor.calltable.intro')),
        lyricsNote,
        h('label', { class: 'ed-field block' }, h('span', {}, t('editor.calltable.field')), field),
        summary,
        append,
        problems,
        preview),
      h('div', { class: 'dialog-row end' }, cancel, apply)));
  host.append(dialog);

  let result = null;
  let lastMisread = null;

  /** Reads the pasted text against the editor as it is now. */
  function read() {
    const { chart, lyrics, library, entries, maxEvents } = context();
    const lengthOf = kind => lib.editor.defaultLength(kind);
    const offset = Number.isFinite(chart.offset) ? chart.offset : 0;
    const duration = chart.song && chart.song.duration > 0 ? chart.song.duration : undefined;
    const table = CT.parse(field.value, { library, entries, members: chart.members });
    const drafted = CT.draft(table, { lyrics, lengthOf });
    // The times shown and the times written are the same finalized ones (rounded file times).
    const items = CT.finalize(CT.arrange(drafted.items, { lengthOf, duration }), { offset, songDuration: duration });
    const events = CT.events(items);
    const room = maxEvents - chart.events.length;
    // `count` includes repeats the reader did not build once over the limit. Over the room, the
    // whole file is not written out just to measure it: nothing can be imported anyway.
    const count = events.length + (drafted.overflow || 0);
    return {
      table, drafted, items, events, count, members: chart.members, existing: chart.events.length, room, limit: maxEvents,
      tooBig: events.length > 0 && count <= room && overSize(chart, events),
    };
  }

  /** Whether the draft with these events added would be over the reader's file limit, as the editor writes it. */
  function overSize(chart, events) {
    let text;
    try { text = lib.editor.serialize({ ...chart, events: chart.events.concat(events) }); }
    catch { return false; } // a value with no JSON form: the editor's own save says so
    return new TextEncoder().encode(text).length > lib.cheer.MAX_BYTES;
  }

  function where(item, anyPlaced) {
    if (item.reason) return t('editor.calltable.where.skipped');
    // The playback time the event will have once written (offset and rounding applied).
    const time = formatTime(item.played ? item.played.start : item.event.start);
    if (!item.arranged) return time;
    // With nothing to go by, a provisional time is only an order: do not show it as a time.
    return anyPlaced ? t('editor.calltable.where.arranged', { time }) : t('editor.calltable.where.arrangedOnly');
  }

  function what(item, table, members) {
    const { event } = item;
    const kind = t(KIND_KEYS[event.echo ? 'echo' : event.kind]);
    const names = (event.members || []).map(id => (members.find(member => member.id === id) || { name: id }).name).join(t('editor.calltable.nameSeparator'));
    const text = event.echo ? table.rows[item.row].lyric
      : event.kind === 'part' ? names
        : names ? t('editor.calltable.withMembers', { text: event.text || '', names }) : event.text;
    return text ? `${kind} · ${text}` : kind;
  }

  function detail(item, table) {
    const row = table.rows[item.row];
    const cue = item.cue >= 0 ? row.cues[item.cue] : null;
    const parts = [t('editor.calltable.line', { line: row.line })];
    if (row.lyric && !item.event.echo) parts.push(row.lyric);
    const note = item.reason || (cue && cue.guess);
    if (note && NOTE_KEYS[note]) parts.push(t(NOTE_KEYS[note], { limit: CT.LIMITS[item.event.kind] || 0 }));
    if (item.shifted) parts.push(t('editor.calltable.note.moved'));
    return parts.join(' · ');
  }

  function counts(items, events) {
    const arranged = items.filter(item => item.arranged).length;
    const skipped = items.filter(item => item.reason).length;
    const parts = [];
    if (events.length - arranged) parts.push(t('editor.calltable.count.placed', { count: events.length - arranged }));
    if (arranged) parts.push(t('editor.calltable.count.arranged', { count: arranged }));
    if (skipped) parts.push(t('editor.calltable.count.skipped', { count: skipped }));
    return t('editor.calltable.summary', { count: items.length, parts: parts.join(t('editor.calltable.separator')) });
  }

  function renderProblems(table, drafted) {
    clear(problemList);
    let count = 0, misread = 0, omitted = 0;
    // One entry per line and kind of problem, and only so many nodes: a huge paste stays quick.
    const seen = new Set();
    for (const issue of table.issues.concat(drafted.issues)) {
      if (!ISSUE_KEYS[issue.code]) continue;
      const id = issue.line + ':' + issue.code;
      if (seen.has(id)) continue;
      seen.add(id);
      count += 1;
      misread += 1;
      if (seen.size > PROBLEMS_LISTED) { omitted += 1; continue; }
      problemList.append(h('li', { class: 'error' }, t(ISSUE_KEYS[issue.code], { line: issue.line, limit: issue.limit || 0 })));
    }
    if (omitted) problemList.append(h('li', { class: 'error' }, t('editor.calltable.problemsMore', { count: omitted })));
    // Lines missing from the lyrics only fall back to the table's order: one plain item, not a red dot each.
    const missing = drafted.issues.filter(issue => issue.code === 'lyricNotFound').map(issue => issue.line);
    if (missing.length) {
      const shown = missing.slice(0, LINES_LISTED).join(t('editor.calltable.lineSeparator'));
      const lines = missing.length > LINES_LISTED ? t('editor.calltable.linesMore', { lines: shown }) : shown;
      problemList.append(h('li', {}, t('editor.calltable.issue.lyricNotFound', { count: missing.length, lines })));
      count += missing.length;
    }
    problemTitle.textContent = t('editor.calltable.problemsTitle', { count });
    problems.hidden = !problemList.childElementCount;
    // Open when something was skipped or misread; lines only placed by order can stay folded.
    // Opened or folded only when that changes, so typing does not undo the reader's own choice.
    if ((misread > 0) !== lastMisread) problems.open = misread > 0;
    lastMisread = misread > 0;
  }

  function render() {
    const text = field.value;
    if (!text.trim()) {
      result = null;
      summary.textContent = '';
      append.hidden = true;
      preview.hidden = true;
      problems.hidden = true;
      apply.disabled = true;
      apply.textContent = t('editor.calltable.import');
      return;
    }
    result = read();
    const { table, drafted, items, events, members, existing, room, tooBig } = result;
    const tooLarge = table.issues.some(issue => issue.code === 'tooLarge');
    const tooMany = result.count > room;
    if (tooLarge) summary.textContent = t('editor.calltable.tooLarge');
    else if (!items.length) summary.textContent = t('editor.calltable.empty');
    else if (tooMany && room <= 0) summary.textContent = t('editor.calltable.full', { limit: result.limit });
    else if (tooMany) summary.textContent = t('editor.calltable.tooMany', { count: result.count, room, limit: result.limit });
    else if (tooBig) summary.textContent = t('editor.calltable.tooBig');
    else summary.textContent = counts(items, events);
    append.hidden = !(existing && events.length && !tooMany && !tooBig);
    append.textContent = append.hidden ? '' : t('editor.calltable.append', { count: existing });

    renderProblems(table, drafted);

    clear(list);
    const anyPlaced = items.some(item => item.placed && !item.arranged && !item.reason);
    for (const item of items.slice(0, PREVIEW_LIMIT)) {
      const cue = item.cue >= 0 ? table.rows[item.row].cues[item.cue] : null;
      const flagged = item.reason || item.arranged || (cue && cue.guess);
      list.append(h('li', { class: item.reason ? 'error' : flagged ? '' : 'ok' },
        h('span', { class: 'issue-where' }, where(item, anyPlaced)),
        h('span', { class: 'issue-what' }, what(item, table, members)),
        h('span', { class: 'issue-detail' }, detail(item, table))));
    }
    more.hidden = items.length <= PREVIEW_LIMIT;
    more.textContent = more.hidden ? '' : t('editor.calltable.more', { count: items.length - PREVIEW_LIMIT });
    preview.hidden = !items.length;
    apply.disabled = !events.length || tooMany || tooLarge || tooBig;
    apply.textContent = events.length && !apply.disabled ? t('editor.calltable.importCount', { count: events.length }) : t('editor.calltable.import');
  }

  const later = debounce(render, 150);
  field.addEventListener('input', later);

  function open() {
    const { lyrics } = context();
    lyricsText.textContent = t(lyrics ? 'editor.calltable.lyricsReady' : 'editor.calltable.lyricsMissing');
    lyricsButton.hidden = !!lyrics || !loadLyrics;
    // Esc leaves the last returnValue in place; a stale 'lyrics' would keep the focus from coming back.
    dialog.returnValue = '';
    lastMisread = null;
    render();
    // On a phone the sheet opens with focus on itself, so the keyboard does not cover it at once.
    const phone = !!host.dataset.phone;
    if (phone) dialog.tabIndex = -1; else dialog.removeAttribute('tabindex');
    dialog.showModal();
    if (phone) dialog.focus({ preventScroll: true }); else field.focus();
  }

  function importNow() {
    render();
    if (!result || apply.disabled) return;
    const arranged = result.items.filter(item => item.arranged && !item.reason).length;
    const count = result.events.length;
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
  lyricsButton.addEventListener('click', () => { dialog.close('lyrics'); loadLyrics(); });
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'lyrics') return;
    if (returnFocus && !returnFocus.hidden) returnFocus.focus({ preventScroll: true });
  });
  // A press and a release both on the backdrop close it, as the page's other dialogs do.
  let pressedOutside = false;
  const outside = event => {
    if (event.target !== dialog) return false;
    const box = dialog.getBoundingClientRect();
    return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
  };
  dialog.addEventListener('pointerdown', event => { pressedOutside = outside(event); });
  dialog.addEventListener('click', event => { if (pressedOutside && outside(event)) dialog.close('cancel'); pressedOutside = false; });
  return { open, dialog };
}
