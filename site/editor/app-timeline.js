// The timeline, the editor for one cheer, suggestions and the issues panel.
import { lyricLines, chart, playbackTime, duration, root, S, state, $, t, cueFill, E, transport, V, seek, frame, W, cheer, N, spans, M, L, cheerLang, songLang } from '/editor/app.js';
import { h, clear, formatTime } from '/editor/dom.js';
import { motionOptions, positions, moveFrom } from '/editor/app-motion.js';
import { inkText } from '/editor/app-ink.js';
import { status, statusWord } from '/editor/app-status.js';
import { syncPhoneMaking, showTab, phoneSeg, revealSelectedTab } from '/editor/app-phone.js';
import { lyricsBox, follow, rowAt, noteManualScroll } from '/editor/app-lyrics.js';
import { cancelWordTap, syncWordTapButton, startWordTap } from '/editor/app-wordtap.js';
import { rowActions, memberColor, memberNames, describe, defaultNote, phoneCheck, quickNotes, artistEntries } from '/editor/app-members.js';
import { changed, commit, eventIndexOf } from '/editor/app-drafts.js';

// ---------------------------------------------------------------------------------------------
// Timeline: lyric lines in order, each with the cheers that start during it; cheers before the
// first line or between lines get a gap row of their own.

function buildRows() {
  const lines = lyricLines();
  const events = chart().events.map((event, index) => ({ event, index, at: playbackTime(event.start) }));
  const ghosts = suggestionGhosts();
  const rows = [];
  if (!lines.length) {
    for (const item of events.sort((a, b) => a.at - b.at)) rows.push({ kind: 'event', start: item.at, events: [item], ghosts: [] });
    for (const ghost of ghosts) rows.push({ kind: 'event', start: ghost.at, events: [], ghosts: [ghost] });
    return rows.sort((a, b) => a.start - b.start);
  }
  const lineEnd = i => (Number.isFinite(lines[i].end) ? lines[i].end : i + 1 < lines.length ? lines[i + 1].start : duration());
  // Cheers tapped on a line's first word often land a little before it (reaction compensation),
  // so a line takes events from up to 0.3 s ahead of its start.
  const place = at => {
    if (at < lines[0].start - 0.3) return { gapBefore: 0 };
    for (let i = lines.length - 1; i >= 0; i--) {
      if (at >= lines[i].start - 0.3) return at <= lineEnd(i) + 0.05 || i === lines.length - 1 && !Number.isFinite(lines[i].end) ? { line: i } : { gapBefore: i + 1 };
    }
    return { gapBefore: 0 };
  };
  const lineRows = lines.map((line, i) => ({ kind: 'line', line, lineIndex: i, start: line.start, end: lineEnd(i), events: [], ghosts: [] }));
  const gapRows = new Map();
  const gapRow = before => {
    if (!gapRows.has(before)) {
      const start = before === 0 ? 0 : lineEnd(before - 1);
      gapRows.set(before, { kind: 'gap', before, start, end: before < lines.length ? lines[before].start : duration(), events: [], ghosts: [] });
    }
    return gapRows.get(before);
  };
  for (const item of events) {
    const where = place(item.at);
    (where.line !== undefined ? lineRows[where.line] : gapRow(where.gapBefore)).events.push(item);
  }
  for (const ghost of ghosts) {
    const where = place(ghost.at);
    (where.line !== undefined ? lineRows[where.line] : gapRow(where.gapBefore)).ghosts.push(ghost);
  }
  // While editing, a stretch nobody sings has a row even when it is empty, so a cheer can be put there.
  if (root.dataset.mode !== 'watch') {
    for (const gap of S.gaps(state.lyrics, duration(), state.grid)) {
      const next = lines.findIndex(line => line.start >= gap.end - 0.05);
      const row = gapRow(next === -1 ? lines.length : next);
      // A row that already holds cheers keeps its own times; the first stretch names an empty one.
      if (row.events.length || row.ghosts.length || row.named) continue;
      row.named = true;
      row.start = gap.start;
      row.end = gap.end;
    }
  }
  for (const [before, row] of gapRows) lineRows.splice(lineRows.findIndex(r => r.kind === 'line' && r.lineIndex === before) === -1 ? lineRows.length : lineRows.findIndex(r => r.kind === 'line' && r.lineIndex === before), 0, row);
  for (const row of lineRows) row.events.sort((a, b) => a.at - b.at);
  return lineRows;
}

/** A phone opening an empty draft: two ways in, "去社区找一份" and "开始制作", instead of the whole editor. */
export function showPhoneEmpty(on) {
  $('phone-empty').hidden = !on;
  if (on) root.dataset.empty = 'phone';
  else delete root.dataset.empty;
  if (root.dataset.phone) syncPhoneMaking();
}


function actionGroup(row) {
  return h('div', { class: 'row-actions', role: 'group', 'aria-label': t('editor.timeline.addHere') }, rowActions(row));
}

// An exiting group leaves the layout and focus order immediately. Keeping its node
// until the fade ends also lets another press reverse it from the current frame.
const groupMoves = new WeakMap();
function setRowActions(button, row, open) {
  const body = button.closest('.row').querySelector('.body');
  let group = body.querySelector('.row-actions');
  const fresh = !group;
  if (fresh) {
    if (!open) return;
    group = actionGroup(row);
    body.append(group);
  }
  const style = getComputedStyle(group);
  const from = fresh ? { opacity: 0, transform: 'scale(.96)' }
    : { opacity: style.opacity, transform: style.transform };
  groupMoves.get(group)?.cancel();
  button.setAttribute('aria-expanded', String(open));
  const options = motionOptions();
  if (!open && (!options.duration || !group.animate)) { group.remove(); return; }
  if (open) {
    group.inert = false;
    group.style.cssText = '';
  } else {
    const width = group.offsetWidth, top = group.offsetTop, left = group.offsetLeft;
    group.inert = true;
    Object.assign(group.style, { position: 'absolute', top: top + 'px', left: left + 'px', width: width + 'px', margin: '0' });
  }
  if (!options.duration || !group.animate) return;
  const rect = button.getBoundingClientRect();
  const parent = body.getBoundingClientRect();
  group.style.transformOrigin = `${rect.left + rect.width / 2 - parent.left - group.offsetLeft}px ${rect.top + rect.height / 2 - parent.top - group.offsetTop}px`;
  const to = open ? { opacity: 1, transform: 'scale(1)' } : { opacity: 0, transform: 'scale(.96)' };
  const animation = group.animate([from, to], options);
  groupMoves.set(group, animation);
  animation.onfinish = () => { if (!open && group.inert && groupMoves.get(group) === animation) group.remove(); };
}

function toggleRowActions(button, row, key) {
  const list = $('timeline');
  const box = lyricsBox();
  const keep = box.scrollTop;
  const before = positions(list.children);
  const previous = list.querySelector('.row-add[aria-expanded="true"]');
  const open = state.adding !== key;
  state.adding = open ? key : null;
  if (previous) setRowActions(previous, rows[Number(previous.closest('.row').dataset.row)], false);
  if (open) setRowActions(button, row, true);
  box.scrollTop = keep;
  moveFrom(before);
  const target = open ? button.closest('.row').querySelector('.row-actions button') : button;
  target.focus({ preventScroll: true });
}


export let rows = [];
export function renderTimeline(list = $('timeline')) {
  if (!state.ed) return;
  if (root.dataset.empty && (chart().events.length || lyricLines().length)) showPhoneEmpty(false);
  // A rebuild after an edit keeps the list where it was; only the song moves it.
  const box = lyricsBox();
  const keep = box ? box.scrollTop : 0;
  clear(list);
  const onPage = list === $('timeline');
  cueFill.redraw(onPage);
  rows = buildRows();
  $('timeline-empty').hidden = rows.length > 0;
  const watching = root.dataset.mode === 'watch';
  // Also decides the "没有歌词 [在线查找]" line while watching (editor.css .watch-lyrics).
  root.dataset.lyrics = lyricLines().length ? 'timed' : 'none';
  const singers = singersByLine();
  rows.forEach((row, i) => {
    // Watching, a row's cheers with their words: a line under a lyric, or (no lyrics: a row per cheer) what the row itself says.
    const said = watching && (row.kind === 'event' || state.cues.below) ? E.watchCues(row.events, chart(), { library: state.library }) : [];
    const cues = row.kind === 'event' ? [] : said;
    const tags = h('div', { class: 'tags' },
      row.events.map(item => eventTag(item, row.kind === 'event' ? said[0] : null, onPage)),
      row.ghosts.map(ghost => ghostTag(ghost)));
    const addKey = `${row.kind}:${row.start}`;
    const canAdd = !watching && row.kind !== 'event' && transport.ready;
    const open = canAdd && state.adding === addKey;
    const actions = open ? actionGroup(row) : null;
    const cueLine = cues.length ? cueFill.line(cues, onPage) : null;
    const body = row.kind === 'line'
      ? h('div', { class: 'body' }, lineText(row.line), cueLine, tags, actions)
      : h('div', { class: 'body' }, row.kind === 'gap' ? h('div', { class: 'text' }, gapLabel(row)) : null, cueLine, tags, actions);
    const add = canAdd ? h('button', { type: 'button', class: 'row-add', 'aria-expanded': String(open), 'aria-label': t('editor.timeline.addCheerHere'), title: t('editor.timeline.addHere'),
      onclick: event => { event.stopPropagation(); toggleRowActions(event.currentTarget, row, addKey); } }, '＋') : null;
    const bars = h('span', { class: 'singers', 'aria-hidden': 'true' },
      (row.kind === 'line' ? singers.get(row.lineIndex) || [] : []).map(color => h('i', { style: { '--member': color } })));
    const rowLabel = row.kind === 'line' ? t('editor.timeline.lineLabel', { time: formatTime(row.start), text: row.line.text })
      : row.kind === 'gap' ? gapLabel(row) : formatTime(row.start);
    const cueLabels = cues.map(cue => cue.text ? t('editor.timeline.cueLabel', { kind: cue.label, text: cue.text }) : cue.label);
    const label = [rowLabel, ...cueLabels].join(t('editor.timeline.cueSeparator'));
    const cued = row.kind === 'gap' && watching && V.shownWhileWatching(row.kind, cues.length, state.cues.below);
    const content = h(watching ? 'li' : 'div', { class: `row ${row.kind}${cued ? ' cued' : ''}`, dataset: { row: String(i) }, tabindex: '-1', 'aria-label': watching ? label : null,
      onclick: event => { if (!event.target.closest('.tag, .row-actions, .row-add')) { follow.manualAt = -Infinity; seek(row.start); } } },
    h('span', { class: 'time' }, formatTime(row.start)), bars, body, add);
    // 编辑模式多一层包裹是为了让位移动画不碰歌词跟随的 transform；名称放在列表项上，读屏照旧能读到。
    list.append(watching ? content : h('li', { 'aria-label': label }, content));
  });
  if (!onPage) return;
  if (box) box.scrollTop = keep;
  follow.focus = null;
  frame(true, { reposition: false });
  if (state.fresh !== null) {
    const node = list.querySelector(`[data-event="${state.fresh}"]`);
    if (node) node.classList.add('fresh');
    state.fresh = null;
  }
}

function lineText(line) {
  return h('div', { class: 'text', lang: songLang(line.text) }, inkText(line.text));
}

// Gaps and suggestions in the page's language, from what lib/suggest.js and lib/lyricsview.js know of them
// (kind, confidence, times), not their Chinese titles.
const GAP_WORDS = { intro: 'editor.mix.gap.intro', interlude: 'editor.mix.gap.interlude', chorusLead: 'editor.mix.gap.chorusLead', outro: 'editor.mix.gap.outro' };
const CONFIDENCE_WORDS = { high: 'editor.mix.confidence.high', medium: 'editor.mix.confidence.medium', gapOnly: 'editor.mix.confidence.gapOnly' };
const gapTitle = kind => (Object.hasOwn(GAP_WORDS, kind) ? t(GAP_WORDS[kind]) : String(kind));
/** "2:05", as lib/suggest.js writes a gap's span. */
const gapClock = seconds => {
  const whole = Math.trunc(Math.max(0, Number.isFinite(seconds) ? seconds : 0));
  return `${Math.trunc(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};
/** A suggestion read out: its gap, span, and bars or seconds. */
function suggestionSummary(gap) {
  const params = { title: gapTitle(gap.kind), span: `${gapClock(gap.start)}–${gapClock(gap.end)}` };
  return gap.bars !== undefined ? t('editor.mix.summaryBars', { ...params, count: gap.bars })
    : t('editor.mix.summarySeconds', { ...params, count: Math.round(Math.max(0, gap.end - gap.start)) });
}
function gapLabel(row) {
  const name = gapTitle(V.gapKind(row, lyricLines().length));
  if (!Number.isFinite(row.start) || !Number.isFinite(row.end)) return name;
  return t('editor.timeline.gapSeconds', { name, count: Math.round(Math.max(0, row.end - row.start)) });
}

/** Colours of the members singing over most of each line, from the `part` events. */
function singersByLine() {
  const map = new Map();
  const lines = lyricLines();
  if (!lines.length) return map;
  const parts = chart().events.filter(event => event.kind === 'part');
  lines.forEach((line, i) => {
    const end = Number.isFinite(line.end) ? line.end : i + 1 < lines.length ? lines[i + 1].start : line.start + 4;
    let best = null, overlap = 0;
    for (const part of parts) {
      const o = Math.min(end, playbackTime(part.end)) - Math.max(line.start, playbackTime(part.start));
      if (o > overlap) { overlap = o; best = part; }
    }
    if (best) map.set(i, (best.members || []).map(id => memberColor([id])).filter(Boolean));
  });
  return map;
}

function eventTag({ event, index }, cue = null, onPage = false) {
  const color = memberColor(event.members);
  const kind = { mix: t('editor.kind.mix'), call: t(event.echo ? 'editor.kind.echo' : 'editor.timeline.callTag'), part: t('editor.kind.part'), note: t('editor.kind.note') }[event.kind] || event.kind;
  // Watching, a cheer's row says its name (if it has one) over all its words (lib/watchview.js watchRow).
  const watched = root.dataset.mode === 'watch' && event.kind !== 'part' && !event.echo ? W.watchRow(event, chart(), state.library) : null;
  const text = event.kind === 'part' ? memberNames(event.members).join(t('editor.timeline.memberSeparator')) : event.echo ? t('editor.timeline.echoLine') : watched ? watched.text : describe(event);
  const name = watched?.name;
  const spoken = name ? t('editor.timeline.cueLabel', { kind: name, text }) : text;
  const tag = h('button', { type: 'button', class: 'tag', dataset: { event: String(index), kind: event.kind }, 'aria-pressed': state.selected === index ? 'true' : 'false',
    style: color ? { '--member': color } : undefined,
    'aria-label': t('editor.timeline.eventTime', { kind, text: spoken, start: formatTime(playbackTime(event.start)), end: formatTime(playbackTime(event.end)) }),
    onclick: () => select(index) },
  // The words and name are the file's cheer text, in its language; who sings and the sing-along's label are not.
  h('span', { class: 'kind' }, kind), cueFill.say(cue, onPage) || h('span', { lang: event.kind === 'part' || event.echo ? null : cheerLang(text) }, text), h('span', { class: 'when' }, formatTime(playbackTime(event.start))),
  name ? h('span', { class: 'name', lang: cheerLang(name) }, name) : null);
  // Deleted where it stands, one step that "撤销" takes back; shown on hover or focus, always on touch screens.
  const remove = h('button', { type: 'button', class: 'tag-remove', 'aria-label': t('editor.timeline.removeEvent', { kind, text: spoken }), title: t('editor.timeline.removeTitle'),
    onclick: e => { e.stopPropagation(); removeEventAt(index); } }, '×');
  return h('span', { class: 'tag-wrap' }, tag, remove);
}
function removeEventAt(index) {
  if (!chart().events[index]) return;
  cancelWordTap(null);
  state.ed.removeEvent(index);
  state.selected = null;
  status(statusWord('editor.status.event.deleted'), true, { brief: true });
  changed();
  // Keyboard users stay on the timeline: the next cheer, else the one before.
  const next = document.querySelector(`.tag[data-event="${index}"]`) || document.querySelector(`.tag[data-event="${index - 1}"]`);
  if (next) next.focus();
}

export function renderHeldTags(pos) {
  for (const node of document.querySelectorAll('.tag.recording')) node.remove();
  const row = $('timeline').querySelector(`[data-row="${rowAt(pos)}"] .tags`) || $('timeline');
  for (const { stick, start, pendingPlace } of state.held.values()) {
    if (pendingPlace) continue;
    row.append(h('span', { class: 'tag recording', style: stick.color ? { '--member': stick.color } : undefined },
      h('span', { class: 'kind' }, t('editor.timeline.recording')), stick.label, h('span', { class: 'when' }, `${formatTime(start)}–${formatTime(pos)}`)));
  }
}

// ---------------------------------------------------------------------------------------------
// Selection and the side panel's editor for one cheer.

function select(index) {
  // Watching changes nothing: a cheer's tag only jumps to it.
  if (root.dataset.mode === 'watch') { const event = chart().events[index]; if (event) seek(playbackTime(event.start)); return; }
  if (!root.dataset.phone) {
    const event = chart().events[index];
    if (!event) return;
    state.selected = index;
    // Selection alone does not change the rows. Keep the clicked or keyboard-focused tag alive.
    for (const tag of $('timeline').querySelectorAll('.tag[data-event]')) {
      tag.setAttribute('aria-pressed', String(Number(tag.dataset.event) === index));
    }
    renderSelected();
    if (transport.paused && !state.held.size) {
      seek(Math.max(0, playbackTime(event.start) - 1));
      showTab('selected');
    }
    return;
  }
  state.selected = index === state.selected ? null : index;
  if (root.dataset.phone && root.dataset.phSeg) {
    // Keep the live list and its scroll position under the finger throughout a recording.
    for (const tag of $('timeline').querySelectorAll('.tag[data-event]')) {
      tag.setAttribute('aria-pressed', String(Number(tag.dataset.event) === state.selected));
    }
    renderSelected();
    if (!transport.paused || state.held.size || state.selected === null) return;
    phoneSeg('selected');
    $('timeline').querySelector(`[data-event="${index}"]`)?.closest('.row')?.scrollIntoView({ block: 'nearest' });
    return;
  }
  renderTimeline();
  renderSelected();
  // Picking a cheer on the timeline opens it; inserting from the MIX list does not go through here.
  if (state.selected !== null) showTab('selected');
}

// The panel is rebuilt only when the selection or the event's shape changes; typing into its
// text fields updates the chart without replacing them (so input methods and focus survive), and
// after a rebuild focus returns to the control that had it.
export function renderSelected(box = $('selected-editor')) {
  const panel = $('selected-panel');
  const focused = box.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
  clear(box);
  const event = state.selected !== null ? chart().events[state.selected] : null;
  panel.hidden = !event;
  syncWordTapButton();
  // Whom a name call was for before its members are changed here: the one member this event last had while selected.
  if (event && (event.members || []).length === 1) state.nameOwner = { index: state.selected, member: event.members[0] };
  else if (!event || !state.nameOwner || state.nameOwner.index !== state.selected) state.nameOwner = null;
  if (!event) return;
  const index = state.selected;
  const update = (patch, { coalescing = null, keepPanel = false } = {}) => {
    const next = { ...chart().events[index], ...patch };
    for (const key of Object.keys(next)) if (next[key] === undefined || next[key] === '') delete next[key];
    state.ed.edit(draft => { draft.events[index] = next; }, coalescing);
    changed({ panel: !keepPanel });
  };
  const typed = (field, transform = value => value) => ({
    oninput: e => { if (!e.isComposing) update({ [field]: transform(e.target.value) }, { coalescing: `${field}:${index}`, keepPanel: true }); },
    oncompositionend: e => update({ [field]: transform(e.target.value) }, { coalescing: `${field}:${index}`, keepPanel: true }),
  });
  const kinds = [['mix', t('editor.kind.mix')], ['call', t('editor.kind.call')], ['note', t('editor.kind.note')], ['part', t('editor.selected.singingPart')]];
  const kindSelect = h('select', { class: 'field', id: 'sel-kind', dataset: { focus: 'kind' }, onchange: e => {
    const kind = e.target.value;
    const patch = { kind };
    if (kind === 'part') { patch.text = undefined; patch.echo = undefined; patch.mixRef = undefined; patch.name = undefined; patch.steps = undefined; patch.readings = undefined; if (!(event.members || []).length && chart().members[0]) patch.members = [chart().members[0].id]; }
    else if (!event.text && !(kind === 'call' && event.echo)) patch.text = kind === 'note' ? defaultNote() : '';
    if (kind !== 'mix') patch.mixRef = undefined;
    if (kind !== 'call') patch.echo = undefined;
    update(patch);
  } }, kinds.map(([value, label]) => h('option', { value, selected: event.kind === value }, label)));
  // A MIX or call's words: typing keeps the panel (input methods survive), so the word chips, the
  // "改自" line and the name field, which a text change may rename, are refreshed in place.
  const wordy = (event.kind === 'mix' || event.kind === 'call') && !event.echo;
  const wordBox = wordy ? h('div', { class: 'word-edit' }) : null;
  let nameInput = null;
  const renderWords = () => {
    if (!wordBox) return;
    clear(wordBox);
    const current = chart().events[index];
    const words = cheer.words(current.text || '');
    if (words.length) {
      wordBox.append(h('div', { class: 'word-chips', role: 'group', 'aria-label': t('editor.selected.removeWords') }, words.map((word, i) => h('span', { class: 'word-chip' }, word,
        words.length > 1 ? h('button', { type: 'button', dataset: { focus: 'word:' + i }, 'aria-label': t('editor.selected.removeWord', { word }), title: t('editor.selected.removeWordTitle'),
          onclick: () => {
            const patch = E.removeWordPatch(chart().events[index], i, state.library);
            if (!patch) return;
            update(patch);
            status(statusWord('editor.status.event.wordDeleted', { word }), false, { brief: true });
            // The rebuilt panel has no button for this word any more: focus the next word's, else the text box.
            const next = box.querySelector(`[data-focus="word:${Math.min(i, words.length - 2)}"]`) || box.querySelector('[data-focus="text"]');
            if (next) next.focus();
          } }, '×') : null))));
    }
    const origin = E.libraryOrigin(current, state.library);
    if (origin && origin.edited) {
      wordBox.append(h('p', { class: 'meta word-origin' }, t('editor.selected.editedFrom', { name: origin.entry.name }),
        h('button', { type: 'button', dataset: { focus: 'restore' }, onclick: () => { update(E.retextPatch(chart().events[index], origin.entry.text, state.library)); status(statusWord('editor.status.event.textRestored'), false, { brief: true }); } }, t('editor.selected.restoreText'))));
    }
  };
  const retyped = e => {
    update(E.retextPatch(chart().events[index], e.target.value, state.library), { coalescing: `text:${index}`, keepPanel: true });
    if (nameInput && document.activeElement !== nameInput) nameInput.value = chart().events[index].name || '';
    renderWords();
  };
  const textField = event.kind === 'part' ? null : h('label', { class: 'ed-field block' }, h('span', {}, t(event.kind === 'mix' ? 'editor.selected.chantText' : 'editor.selected.text')),
    h('textarea', { class: 'field', rows: '2', dataset: { focus: 'text' }, disabled: event.kind === 'call' && event.echo,
      ...(wordy ? { oninput: e => { if (!e.isComposing) retyped(e); }, oncompositionend: retyped } : typed('text')) }, event.text || ''));
  const echo = event.kind === 'call' ? h('label', { class: 'check' }, h('input', { type: 'checkbox', dataset: { focus: 'echo' }, checked: !!event.echo,
    onchange: e => update(e.target.checked ? { echo: true, text: undefined, steps: undefined, readings: undefined } : { echo: undefined, text: '' }) }), t('editor.selected.echoLine')) : null;
  const name = event.kind === 'mix' || event.kind === 'call' ? h('label', { class: 'ed-field' }, h('span', {}, t('editor.selected.name')),
    nameInput = h('input', { class: 'field', maxlength: '32', dataset: { focus: 'name' }, value: event.name || '', ...typed('name', value => value || undefined) })) : null;
  renderWords();
  const picks = h('div', { class: 'member-picks', role: 'group', 'aria-label': t('editor.members.title') }, chart().members.map(member => h('label', { class: 'ph-pill' },
    h('input', { type: 'checkbox', dataset: { focus: 'member:' + member.id }, checked: (event.members || []).includes(member.id), onchange: e => {
      const set = new Set(chart().events[index].members || []);
      if (e.target.checked) set.add(member.id); else set.delete(member.id);
      const ordered = chart().members.map(m => m.id).filter(id => set.has(id));
      const patch = { members: ordered.length ? ordered : undefined };
      // A name call (lib/namecall.js) handed from the one member it was for to one other member
      // shouts that member's name (`retarget` says when, and leaves any other call alone). Ticking
      // a second member and unticking it again changes nothing. The words keep their times.
      const from = state.nameOwner && state.nameOwner.index === index ? state.nameOwner.member : null;
      // Word times stay only when the new text has as many words (lib/namecall.js retargetChange).
      const renamed = ordered.length === 1 ? N.retargetChange(chart(), index, from, ordered[0]) : null;
      if (renamed) Object.assign(patch, renamed);
      update(patch);
    } }), h('span', { class: 'swatch', 'aria-hidden': 'true', style: { '--member': member.color } }), member.name, phoneCheck())));
  // Times here are playback times, as on the timeline; the file stores them plus the offset. Each
  // edge, or the whole cheer, moves by 0.1 s, or by a beat when the beat is known (Liveglow's
  // "这一条"); a move that would leave it shorter than 0.05 s changes nothing.
  const moves = (label, apply, focusKey) => E.edgeSteps(state.grid).map(step => {
    const nudge = step.beat
      ? (step.seconds < 0 ? 'editor.selected.earlierBeat' : 'editor.selected.laterBeat')
      : (step.seconds < 0 ? 'editor.selected.earlierTenth' : 'editor.selected.laterTenth');
    const name = t(nudge, { label });
    return h('button', { type: 'button', class: 'step', dataset: { focus: `${focusKey}:${step.beat ? 'beat' : 'tenth'}:${step.seconds < 0 ? '-' : '+'}` }, 'aria-label': name, title: name,
      onclick: () => { if (!apply(step.seconds)) { status(statusWord('editor.status.event.cannotMove'), true); return; } changed(); } },
    step.beat ? (step.seconds < 0 ? '«' : '»') : (step.seconds < 0 ? '‹' : '›'));
  });
  const time = (field, label) => {
    const [before, after] = (() => { const all = moves(label, seconds => state.ed.shift(index, { [field]: seconds }), field); const half = all.length / 2; return [all.slice(0, half), all.slice(half)]; })();
    return h('div', { class: 'nudge', role: 'group', 'aria-label': label }, h('span', { class: 'meta' }, label), before,
      h('input', { type: 'number', step: '0.05', min: '0',
        ...(root.dataset.phone ? { inputmode: 'decimal', enterkeyhint: 'done' } : {}), dataset: { focus: field }, value: String(Math.round(playbackTime(event[field]) * 1000) / 1000), 'aria-label': t('editor.selected.timeInSeconds', { label }), class: 'field time-input',
        onchange: e => { const value = Number(e.target.value); if (Number.isFinite(value)) update({ [field]: Math.round((value + (chart().offset || 0)) * 1000) / 1000 }); } }),
      after);
  };
  const whole = h('div', { class: 'nudge', role: 'group', 'aria-label': t('editor.selected.whole') }, h('span', { class: 'meta' }, t('editor.selected.whole')),
    moves(t('editor.selected.whole'), seconds => state.ed.shift(index, { start: seconds, end: seconds }), 'whole'));
  // The arrows are named only on hover and for screen readers; touch screens get this key.
  const legend = h('p', { class: 'meta legend', 'aria-hidden': 'true' }, t(state.grid ? 'editor.selected.nudgeLegendBeat' : 'editor.selected.nudgeLegend'));
  // MIX and calls with words: word tapping and fitting to the lyric gap (Liveglow's "这一条").
  const shouted = (event.kind === 'mix' || event.kind === 'call') && event.echo !== true;
  const tapped = event.tapped === true;
  const lyricSpans = spans();
  const timing = shouted ? h('div', { class: 'timing', role: 'group', 'aria-label': t('editor.selected.timing') },
    E.wordTappable(event) ? h('button', { type: 'button', dataset: { focus: 'word-tap' }, 'aria-keyshortcuts': 'T', onclick: startWordTap,
      title: t(root.dataset.phone ? 'editor.wordTap.markPhoneTitle' : 'editor.wordTap.markDesktopTitle') }, t(root.dataset.phone ? 'editor.wordTap.title' : 'editor.wordTap.titleWithKey')) : null,
    h('button', { type: 'button', dataset: { focus: 'fit' },
      title: !lyricSpans.length ? t('editor.selected.needLyrics') : t(tapped ? 'editor.selected.fitEndTitle' : 'editor.selected.fitGapTitle'),
      onclick: () => {
        if (!lyricSpans.length) { status(statusWord('editor.status.mix.needLyricGap'), true); return; }
        if (!state.ed.fitToLyricGap(index, lyricSpans, state.grid)) { status(statusWord('editor.status.mix.gapUnchanged'), true); return; }
        status(statusWord(tapped ? 'editor.status.mix.endTrimmed' : 'editor.status.mix.gapAligned'), true, { brief: true });
        changed();
      } },
    t(tapped ? 'editor.selected.fitEnd' : 'editor.selected.fitGap')),
    tapped ? h('button', { type: 'button', dataset: { focus: 'fit-start' }, onclick: () => {
      if (!lyricSpans.length) { status(statusWord('editor.status.mix.needLyricGap'), true); return; }
      if (!confirm(t('editor.selected.confirmMoveStart'))) return;
      if (state.ed.fitToLyricGap(index, lyricSpans, state.grid, { movingStart: true })) status(statusWord('editor.status.mix.startMoved'), true, { brief: true });
      else status(statusWord('editor.status.mix.noRoom'), true);
      changed();
    } }, t('editor.selected.moveStart')) : null,
    tapped ? null : h('p', { class: 'meta' }, t(E.wordTappable(event) ? 'editor.selected.wordTapTip' : 'editor.selected.wordTapNeedText'))) : null;
  // Moves the audience makes without shouting are notes; these are the usual ones, one click each.
  const quick = event.kind === 'note' ? h('div', { class: 'quick-notes', role: 'group', 'aria-label': t('editor.selected.quickNotes') }, quickNotes().map((text, i) =>
    h('button', { type: 'button', dataset: { focus: 'quick:' + i }, onclick: () => update({ text: quickNotes()[i] }) }, text))) : null;
  box.append(h('div', { class: 'selected-grid' },
    h('div', { class: 'row2' }, h('label', { class: 'ed-field' }, h('span', {}, t('editor.selected.kind')), kindSelect), name),
    textField, wordBox, quick, echo, chart().members.length ? picks : h('p', { class: 'meta' }, t('editor.selected.noMembers')),
    h('div', { class: 'times' }, time('start', t('editor.selected.start')), time('end', t('editor.selected.end')), whole, legend),
    timing,
    h('div', { class: 'row2' },
      h('button', { type: 'button', dataset: { focus: 'play' }, onclick: () => seek(playbackTime(event.start) - 1) }, t('editor.selected.playBefore')),
      (event.kind === 'mix' || event.kind === 'call') && event.text ? h('button', { type: 'button', dataset: { focus: 'steps' }, onclick: () => commit(S.redistributeSteps(chart(), index, state.grid, spans())) }, t(state.grid ? 'editor.selected.alignWords' : 'editor.selected.spaceWords')) : null,
      h('button', { type: 'button', class: 'danger', onclick: () => { cancelWordTap(null); state.ed.removeEvent(index); state.selected = null; status(statusWord('editor.status.event.deleted'), true, { brief: true }); changed(); } }, t('editor.selected.remove')))));
  if (focused) { const again = box.querySelector(`[data-focus="${CSS.escape(focused)}"]`); if (again) again.focus({ preventScroll: !!root.dataset.phSeg }); }
}

// ---------------------------------------------------------------------------------------------
// Suggestions: dashed ghosts in the timeline; only a click adopts one.

export function computeSuggestions() {
  if (!lyricLines().length) { status(statusWord('editor.status.mix.needTimedLyrics'), true); return; }
  if (!duration()) { status(statusWord('editor.status.song.needDuration'), true); return; }
  state.suggestions = S.suggestions(state.lyrics, duration(), state.grid, chart(), state.library, { extra: artistEntries() });
  state.dismissed.clear();
  state.choices.clear();
  const count = state.suggestions.length;
  status(statusWord(count ? (state.grid ? 'editor.status.mix.gaps' : 'editor.status.mix.gapsWithoutBeat') : 'editor.status.mix.noGaps', { count }), true);
  syncSuggestLabel();
  renderTimeline();
}

export function syncSuggestLabel() {
  const count = state.suggestions ? state.suggestions.length : 0;
  $('suggest').textContent = count ? t('editor.toolbar.suggestCount', { count }) : t('editor.toolbar.suggest');
}

function suggestionGhosts() {
  if (!state.suggestions) return [];
  return state.suggestions.filter(item => !state.dismissed.has(item.id)).map(item => ({ suggestion: item, at: item.gap.start }));
}

function ghostTag({ suggestion }) {
  const choice = state.choices.get(suggestion.id) || 0;
  const options = suggestion.candidates || [];
  const names = options.length ? options[choice % options.length].map(entry => entry.name).join(' + ') : '';
  const { bars, start, end } = suggestion.gap;
  const title = gapTitle(suggestion.gap.kind);
  const description = bars
    ? (names ? 'editor.mix.suggestBarsNamed' : 'editor.mix.suggestBars')
    : (names ? 'editor.mix.suggestSecondsNamed' : 'editor.mix.suggestSeconds');
  return h('span', { class: 'tag ghost', role: 'group', 'aria-label': t('editor.mix.suggestionLabel', { summary: suggestionSummary(suggestion.gap) }) },
    h('span', { class: 'kind' }, t('editor.mix.suggestion')),
    h('span', {}, t(description, { title, count: bars || Math.round(end - start), names })),
    h('span', { class: 'when' }, Object.hasOwn(CONFIDENCE_WORDS, suggestion.confidence) ? t(CONFIDENCE_WORDS[suggestion.confidence]) : ''),
    options.length ? h('button', { type: 'button', onclick: () => {
      const next = S.acceptSuggestion(chart(), suggestion, choice % options.length, state.grid, state.member, { spans: spans() });
      state.dismissed.add(suggestion.id);
      commit(next);
      status(statusWord('editor.status.mix.adopted', { names }), true, { brief: true });
    } }, t('editor.mix.accept')) : null,
    options.length > 1 ? h('button', { type: 'button', onclick: () => { state.choices.set(suggestion.id, choice + 1); renderTimeline(); } }, t('editor.mix.tryAnother')) : null,
    h('button', { type: 'button', onclick: () => { state.dismissed.add(suggestion.id); renderTimeline(); } }, t('editor.mix.dismiss')));
}

// ---------------------------------------------------------------------------------------------
// Issues panel.

let issuesSummary = '';
// The checks' sentences and places in the page's language (messages.issue.*, messages.place.*).
export const issueText = issue => M.issueMessage(issue, t.locale, globalThis.CB_MESSAGES?.messages || null);
export function renderIssues(list = $('issues')) {
  clear(list);
  const errors = state.issues.filter(found => found.error).length;
  const summary = errors ? t('editor.issues.errors', { count: errors }) : state.issues.length ? t('editor.issues.warnings', { count: state.issues.length }) : t('editor.issues.ok');
  if (summary !== issuesSummary) { issuesSummary = summary; $('issues-summary').textContent = summary; }
  $('issues-line').textContent = summary;
  $('issues-line').title = summary;
  $('issues-bar').dataset.state = errors ? 'error' : state.issues.length ? 'warning' : 'ok';
  if (!state.issues.length) { list.append(h('li', { class: 'ok' }, t('editor.issues.okLine'))); return; }
  for (const found of state.issues) {
    const { index, where, sentence, detail } = issueParts(found, chart());
    const parts = [
      where ? h('span', { class: 'issue-where' }, where) : null,
      h('span', { class: 'issue-what' }, sentence),
      detail ? h('span', { class: 'issue-detail' }, detail) : null,
    ];
    list.append(h('li', { class: found.error ? 'error' : 'warning' }, index === null ? parts
      : h('button', { type: 'button', class: 'issue-row', onclick: () => openIssue(index) }, ...parts, h('span', { class: 'issue-go', 'aria-hidden': 'true' }, '›'))));
  }
}

// 提示像 IDE 的报错列表那样写明位置与内容——第几条、几分几秒、哪一段、写了什么、撞上哪句歌词，
// 点整行跳过去。
const clip = (text, limit = 40) => ([...text].length > limit ? [...text].slice(0, limit).join('') + '…' : text);
export function issueParts(found, source) {
  const catalog = globalThis.CB_MESSAGES?.messages || null;
  const sentence = M.issueSentence(found, t.locale, catalog);
  let index = eventIndexOf(found.path);
  const event = index === null ? undefined : source.events[index];
  if (!event) {
    index = null;
    if (found.code === 'lyricOverlap' && (found.path || '').startsWith('credits.note')) {
      return { index, where: t('editor.issues.creditsNote'), sentence, detail: lyricHit(source.credits.note, { literal: false }) };
    }
    return { index, where: M.issuePlace(found, t.locale, catalog), sentence, detail: '' };
  }
  const where = t('editor.issues.where', { n: index + 1, time: formatTime(playbackTime(event.start)), what: describe(event) });
  const shown = event.echo ? t('editor.issues.echo') : typeof event.text === 'string' && event.text ? t('editor.issues.quoted', { text: clip(event.text) }) : '';
  const hit = found.code === 'lyricOverlap' && /\.text$/.test(found.path) ? lyricHit(event.text, undefined, playbackTime(event.start)) : '';
  return { index, where, sentence, detail: [shown, hit].filter(Boolean).join(' · ') };
}

/** “撞上歌词 2:31.7「…」” for the loaded lyric line a text repeats (the one nearest `near`, a playback time like the lines'), or ''. */
function lyricHit(text, options, near) {
  const lines = state.lyrics ? state.lyrics.lines : [];
  const found = L.overlappingLines(text, lines.map(line => line.text), options);
  if (!found.length) return '';
  const distance = i => (Number.isFinite(near) && Number.isFinite(lines[i].start) ? Math.abs(lines[i].start - near) : Infinity);
  const i = found.reduce((best, next) => (distance(next) < distance(best) ? next : best));
  const line = lines[i];
  return Number.isFinite(line.start) ? t('editor.issues.lyricHit', { time: formatTime(line.start), text: clip(line.text) }) : t('editor.issues.lyricHitUntimed', { text: clip(line.text) });
}

// Opening an issue (its whole row is the button) also closes the issues list, which covers "这一条",
// and scrolls the timeline to the cheer: changing the selection alone looked like nothing happened.
function openIssue(index) {
  state.selected = index;
  state.fresh = index;
  $('issues-bar').open = false;
  renderTimeline();
  renderSelected();
  revealSelectedTab({ focus: true });
  // Only the lyric list scrolls (scrollIntoView would also move the page away from the focused tab
  // in the one-page layout), and marking it as browsed keeps playback from pulling it back at once.
  const box = lyricsBox(), tag = $('timeline').querySelector(`.tag[data-event="${index}"]`);
  if (box && tag && box.scrollHeight > box.clientHeight) {
    noteManualScroll();
    const outer = box.getBoundingClientRect(), inner = tag.getBoundingClientRect();
    box.scrollTop += inner.top - outer.top - (outer.height - inner.height) / 2;
  }
}
