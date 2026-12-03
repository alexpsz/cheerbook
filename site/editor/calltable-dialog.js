// "导入文字表…": paste a lyrics-and-brackets call table, see what it reads as, import it as a draft.
// The reading and the times are lib/calltable.js; this file only builds the dialog and shows the
// result. app.js hands over the editor's state through `context()` and adds the events through
// `onImport(events, message)`. The pasted text stays in the page: nothing is sent or stored, and
// the lyric text in it is used only to find lines (it never goes into the cheer file).
import { h, clear, debounce, formatTime } from '/editor/dom.js';

const PREVIEW_LIMIT = 300;

// Message keys by code, written out so the catalog check sees every key in use.
const ISSUE_KEYS = {
  unclosedBracket: 'editor.calltable.issue.unclosedBracket',
  unmatchedClose: 'editor.calltable.issue.unmatchedClose',
  emptyCue: 'editor.calltable.issue.emptyCue',
  echoWithoutLyric: 'editor.calltable.issue.echoWithoutLyric',
  badTime: 'editor.calltable.issue.badTime',
  lineTooLong: 'editor.calltable.issue.lineTooLong',
  lyricNotFound: 'editor.calltable.issue.lyricNotFound',
};
const NOTE_KEYS = {
  standardMix: 'editor.calltable.note.standardMix',
  unknownMix: 'editor.calltable.note.unknownMix',
  namePlaceholder: 'editor.calltable.note.namePlaceholder',
  note: 'editor.calltable.note.note',
  needsMember: 'editor.calltable.note.needsMember',
  tooLong: 'editor.calltable.note.tooLong',
};
const KIND_KEYS = {
  mix: 'editor.calltable.kind.mix',
  call: 'editor.calltable.kind.call',
  note: 'editor.calltable.kind.note',
  part: 'editor.calltable.kind.part',
  echo: 'editor.calltable.kind.echo',
};

/**
 * Builds the dialog (appended to the page) and wires `opener` to it.
 * `context()` → { chart, lyrics (timed lines only, or null), library, entries, duration, maxEvents }.
 */
export function setupCalltableDialog({ t, lib, opener, context, onImport }) {
  const CT = lib.calltable;
  const ids = { title: 'calltable-title', intro: 'calltable-intro', text: 'calltable-text', summary: 'calltable-summary' };
  const lyricsNote = h('p', { class: 'meta', id: 'calltable-lyrics' });
  const field = h('textarea', {
    id: ids.text, rows: 8, spellcheck: 'false', autocomplete: 'off', class: 'field',
    placeholder: t('editor.calltable.placeholder'), 'aria-describedby': ids.summary,
  });
  const summary = h('p', { id: ids.summary, role: 'status', 'aria-live': 'polite' });
  const list = h('ul', { class: 'issues', 'aria-label': t('editor.calltable.previewLabel') });
  const more = h('p', { class: 'meta', hidden: true });
  const problems = h('ul', { class: 'issues', 'aria-label': t('editor.calltable.problemsLabel'), hidden: true });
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
        problems,
        preview),
      h('div', { class: 'dialog-row end' }, cancel, apply)));
  document.body.append(dialog);

  let result = null;

  /** Reads the pasted text against the editor as it is now. */
  function read() {
    const { chart, lyrics, library, entries, duration, maxEvents } = context();
    const lengthOf = kind => lib.editor.defaultLength(kind);
    const table = CT.parse(field.value, { library, entries, members: chart.members });
    const drafted = CT.draft(table, { lyrics, lengthOf });
    const items = CT.arrange(drafted.items, { lengthOf, duration: duration > 0 ? duration : undefined });
    const events = CT.events(items);
    return { table, drafted, items, events, members: chart.members, room: maxEvents - chart.events.length };
  }

  function where(item) {
    if (item.reason) return t('editor.calltable.where.skipped');
    const time = formatTime(item.event.start);
    return item.arranged ? t('editor.calltable.where.arranged', { time }) : time;
  }

  function what(item, members) {
    const { event } = item;
    const kind = t(KIND_KEYS[event.echo ? 'echo' : event.kind]);
    const names = (event.members || []).map(id => (members.find(member => member.id === id) || { name: id }).name).join('・');
    const text = event.kind === 'part' || event.echo ? names : [event.text, names && `（${names}）`].filter(Boolean).join(' ');
    return text ? `${kind} · ${text}` : kind;
  }

  function detail(item, table) {
    const row = table.rows[item.row];
    const cue = item.cue >= 0 ? row.cues[item.cue] : null;
    const parts = [t('editor.calltable.line', { line: row.line })];
    if (row.lyric) parts.push(row.lyric);
    const note = item.reason || (cue && cue.guess);
    if (note && NOTE_KEYS[note]) parts.push(t(NOTE_KEYS[note], { limit: CT.LIMITS[item.event.kind] || 0 }));
    return parts.join(' · ');
  }

  function render() {
    const text = field.value;
    if (!text.trim()) {
      result = null;
      summary.textContent = '';
      preview.hidden = true;
      problems.hidden = true;
      apply.disabled = true;
      apply.textContent = t('editor.calltable.import');
      return;
    }
    result = read();
    const { table, drafted, items, events, members, room } = result;
    const skipped = items.filter(item => item.reason).length;
    const arranged = items.filter(item => item.arranged).length;
    const tooLarge = table.issues.some(issue => issue.code === 'tooLarge');
    const tooMany = events.length > room;
    if (tooLarge) summary.textContent = t('editor.calltable.tooLarge');
    else if (!items.length) summary.textContent = t('editor.calltable.empty');
    else if (tooMany) summary.textContent = t('editor.calltable.tooMany', { count: events.length, room: Math.max(0, room) });
    else summary.textContent = t('editor.calltable.summary', { count: items.length, placed: events.length - arranged, arranged, skipped });

    clear(problems);
    for (const issue of [...table.issues, ...drafted.issues]) {
      if (!ISSUE_KEYS[issue.code]) continue;
      problems.append(h('li', { class: 'error' }, t(ISSUE_KEYS[issue.code], { line: issue.line })));
    }
    problems.hidden = !problems.childElementCount;

    clear(list);
    for (const item of items.slice(0, PREVIEW_LIMIT)) {
      const cue = item.cue >= 0 ? table.rows[item.row].cues[item.cue] : null;
      const flagged = item.reason || item.arranged || (cue && cue.guess);
      list.append(h('li', { class: item.reason ? 'error' : flagged ? '' : 'ok' },
        h('span', { class: 'issue-where' }, where(item)),
        h('span', { class: 'issue-what' }, what(item, members)),
        h('span', { class: 'issue-detail' }, detail(item, table))));
    }
    more.hidden = items.length <= PREVIEW_LIMIT;
    more.textContent = more.hidden ? '' : t('editor.calltable.more', { count: items.length - PREVIEW_LIMIT });
    preview.hidden = !items.length;
    apply.disabled = !events.length || tooMany || tooLarge;
    apply.textContent = events.length && !apply.disabled ? t('editor.calltable.importCount', { count: events.length }) : t('editor.calltable.import');
  }

  const later = debounce(render, 150);
  field.addEventListener('input', later);

  function open() {
    const { lyrics } = context();
    lyricsNote.textContent = t(lyrics ? 'editor.calltable.lyricsReady' : 'editor.calltable.lyricsMissing');
    render();
    dialog.showModal();
    field.focus();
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
