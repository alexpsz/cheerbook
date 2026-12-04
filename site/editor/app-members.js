// Recording, member editing, name calls, the MIX library and the recording keys.
import { storage, formatTime, h, setText, clear } from '/editor/dom.js';
import { chart, E, t, root, state, transport, position, playbackTime, $, fileWord, N, G, cheer, spans, duration, seek, MX, S, V } from '/editor/app.js';
import { status, statusWord } from '/editor/app-status.js';
import { renderHeldTags, renderTimeline } from '/editor/app-timeline.js';
import { revealSelectedTab, focusField } from '/editor/app-phone.js';
import { cancelWordTap } from '/editor/app-wordtap.js';
import { positions, moveFrom, paintedShift, clamp, moves } from '/editor/app-motion.js';
import { saveDraft, changed } from '/editor/app-drafts.js';

// 现场喊法写成片假名还是平假名（默认片假名，与 MIX 库一致），添加全员与“换成现场喊法”共用。
const CALLNAME_SCRIPT_KEY = 'cheerbook.editor.callname-script.v1';
const savedCallNameScript = () => (storage.get(CALLNAME_SCRIPT_KEY) === 'hiragana' ? 'hiragana' : 'katakana');

// ---------------------------------------------------------------------------------------------
// Recording: sticks and keys. Hold to record a span; a short press takes the default length.

// Keys are matched by physical position (`event.code`), so Shift, the keyboard layout or a
// number pad never leave a hold without its release.
export function stickKeys() {
  // Every member has a penlight; the first ten also have a digit (1–9, then 0), the rest record with P once current.
  const keys = chart().members.map((member, i) => {
    const hint = E.memberHint(i);
    return { key: { member: member.id }, codes: hint ? [`Digit${hint}`, `Numpad${hint}`] : [], label: member.name, hint, color: member.color, id: 'member:' + member.id };
  });
  keys.push({ key: 'mix', codes: ['KeyM'], hint: 'M', label: t('editor.kind.mix'), id: 'mix' }, { key: 'call', codes: ['KeyC'], hint: 'C', label: t('editor.kind.call'), id: 'call' }, { key: 'note', codes: ['KeyN'], hint: 'N', label: t('editor.kind.note'), id: 'note' });
  return keys;
}

// Two gestures can select the same member. Only the one that still owns the selection can undo it.
let memberSelectionId = null;
export function press(stick, via = {}) {
  if (root.dataset.mode === 'watch' || state.held.has(stick.id)) return;
  if (!transport.ready) { status(statusWord('editor.status.recording.needDuration'), true); return; }
  const pos = via.placementPosition ?? position();
  const held = { stick, start: pos, code: via.code || null, pointerId: via.pointerId };
  const member = stick.key.member;
  if (member) {
    if (via.pointerId !== undefined) {
      held.previousSelection = { member: state.member, currentMember: state.ed.currentMember, id: memberSelectionId };
      held.selectionId = Symbol();
    }
    memberSelectionId = held.selectionId ?? null;
    if (state.member !== member) {
      state.member = member;
      state.ed.selectMember(member);
      saveDraft();
      renderMembers();
    }
  }
  // The clock is not running (no audio, or paused): nothing to hold against, so the cheer goes
  // down at this very position with its default length, and no reaction time is taken off.
  if (transport.paused || via.placementPosition !== undefined) { placeAt(stick.key === 'mix' || stick.key === 'call' || stick.key === 'note' ? stick.key : 'part', pos, NaN, { member: stick.key.member }); return; }
  state.ed.press(stick.key, pos);
  state.held.set(stick.id, held);
  const button = document.querySelector(`[data-stick="${CSS.escape(stick.id)}"]`);
  if (button) button.classList.add('down');
  status(statusWord('editor.status.recording.started', { label: stick.label }), true, { brief: !!root.dataset.phone });
  renderHeldTags(pos);
}

export function release(stick) {
  const held = state.held.get(stick.id);
  if (!held) return;
  state.held.delete(stick.id);
  const button = document.querySelector(`[data-stick="${CSS.escape(stick.id)}"]`);
  if (button) button.classList.remove('down');
  const index = state.ed.release(stick.key, position());
  if (index === null || index === undefined) { status(statusWord('editor.status.recording.tooShort'), true); changed({ save: false }); return; }
  state.selected = index;
  state.fresh = index;
  const event = chart().events[index];
  status(statusWord('editor.status.recording.saved', { event: describe(event), start: formatTime(playbackTime(event.start)), end: formatTime(playbackTime(event.end)) }), true, { brief: true });
  changed();
}

/** Puts a cheer down at a position rather than by holding a key: from a lyric row, or with the clock stopped. */
function placeAt(kind, start, end, { member = null, echo = false, focusText = false } = {}) {
  if (kind === 'part') {
    if (!chart().members.length) { status(statusWord('editor.status.member.needSinger'), true); return; }
    member = member || state.member || chart().members[0].id;
  } else if (kind === 'mix') member = state.member;
  else member = null;
  const index = state.ed.place(kind, start, end, { member, echo });
  if (index === null || index === undefined) { status(statusWord('editor.status.event.outsideSong'), true); return; }
  state.selected = index;
  state.fresh = index;
  state.adding = null;
  const event = chart().events[index];
  const key = event.kind === 'part' || event.echo ? 'editor.status.event.added' : 'editor.status.event.addedFillText';
  status(statusWord(key, { event: describe(event), start: formatTime(playbackTime(event.start)) }), true, { kind: 'done' });
  changed();
  if (focusText) {
    $('issues-bar').open = false;
    revealSelectedTab();
    $('selected-editor').querySelector('[data-focus="text"]').focus();
  }
}

/** Notes offered with one click in "这一条": things the audience does without shouting (content, per language). */
export const quickNotes = () => t.list('editor.content.quickNotes');
/** What a new note says until the maker writes something: the usual silent move. Never a key in a file. */
export const defaultNote = () => fileWord('editor.content.defaultNote') ?? '';

/** The member a name call on this lyric line is for, and whether the line's own singer said so. */
function singerOf(row) {
  const offset = chart().offset || 0;
  const sung = N.singer(chart(), row.start + offset, row.end + offset);
  const current = chart().members.find(person => person.id === state.member);
  return { member: sung ?? current?.id ?? chart().members[0].id, sung: sung !== null };
}

/**
 * A member's name shouted on a lyric line (lib/namecall.js): once after the line, or four times
 * over the stretch that starts with it. The member is the one marked as singing the line, else
 * the current one; the text is written out, so it can be corrected in "这一条" like any call.
 */
function nameCall(pattern, row) {
  if (!chart().members.length) { status(statusWord('editor.status.member.needCallName'), true); return; }
  const { member, sung } = singerOf(row);
  const person = chart().members.find(item => item.id === member);
  const choices = G.callNamesFor(person.name);
  const nickname = choices?.choices.includes(person.name) ? person.name : choices?.choices[0] || person.name;
  const input = $('shout-name');
  input.value = N.remembered(chart(), member, pattern) ?? N.shout(nickname, pattern);
  const preview = () => {
    const value = input.value.trim();
    const text = value ? N.callText(value, pattern) : '';
    $('shout-preview').textContent = text;
    input.setCustomValidity(!value ? t('editor.shout.required') : cheer.length(text) > cheer.TEXT_LIMIT.call ? t('editor.shout.tooLong') : '');
  };
  $('shout-title').textContent = t(pattern === 'four' ? 'editor.shout.fourTitle' : 'editor.shout.onceTitle', { name: person.name });
  input.oninput = preview;
  preview();
  $('shout-form').onsubmit = e => {
    e.preventDefault();
    $('shout-dialog').close();
    insertNameCall(pattern, row, member, sung, input.value.trim());
  };
  $('shout-dialog').showModal();
  focusField(input, { select: true });
}

function insertNameCall(pattern, row, member, sung, shout) {
  // Once: from where the line is sung to, which the lyrics may only estimate; a row runs on to the next line.
  const line = spans().find(span => Math.abs(span.start - row.start) < 1e-3);
  const position = pattern === 'once' ? (line ? line.end : row.end) : row.start;
  // The line's start keeps the call on the line asked for (lib/namecall.js afterLine).
  const result = position < duration() ? N.place(chart(), { member, pattern, position, lineStart: row.start, lineEnd: row.end, grid: state.grid, spans: spans(), shout }) : { index: null, reason: 'room' };
  if (result.index === null) {
    status(statusWord(result.reason === 'long' ? 'editor.status.member.callTooLong'
      : result.reason === 'full' ? 'editor.status.event.limit' : 'editor.status.event.outsideSong'), true);
    return;
  }
  state.ed.apply(result.chart);
  state.selected = result.index;
  state.fresh = result.index;
  state.adding = null;
  const event = chart().events[result.index];
  const name = chart().members.find(item => item.id === member).name;
  const key = sung ? 'editor.status.member.callSinger'
    : state.member === member ? 'editor.status.member.callCurrent' : 'editor.status.member.callFirst';
  // Sung lines that follow one another without a rest leave no room after the line: the call goes over its end.
  const to = playbackTime(event.end);
  const lengthNote = pattern === 'four' ? (state.grid ? '' : t('editor.status.member.callWithoutBeat', { end: formatTime(to) }))
    : result.fit === 'tail' ? t('editor.status.member.callAtLineEnd') : '';
  status(statusWord(key, { pattern: N.NAMES[pattern], text: event.text, start: formatTime(playbackTime(event.start)), name, lengthNote }), true, { kind: 'done' });
  changed();
  $('issues-bar').open = false;
  revealSelectedTab({ focus: true });
}

/** 句后 Call: one second after the line, or over its end when the next line follows at once, so it stays on this line. */
function afterLineCall(row) {
  const line = spans().find(span => Math.abs(span.start - row.start) < 1e-3);
  const spot = N.afterLine({ lineStart: row.start, lineEnd: line ? line.end : row.end, spans: spans(), length: 1 });
  if (!spot) { status(statusWord('editor.status.event.outsideSong'), true); return; }
  placeAt('call', spot.start, spot.end);
}

/** What can be put on a lyric line or on a stretch nobody sings, without playing through it. */
export function rowActions(row) {
  const start = row.start, end = row.end;
  const act = (label, run) => h('button', { type: 'button', onclick: event => { event.stopPropagation(); run(); } }, label);
  if (row.kind === 'line') return [
    act(t('editor.timeline.markSinger'), () => placeAt('part', start, end)),
    act(t('editor.timeline.markEcho'), () => placeAt('call', start, end, { echo: true })),
    act(t('editor.timeline.callBefore'), () => placeAt('call', Math.max(0, start - 1), start)),
    act(t('editor.timeline.callAfter'), () => afterLineCall(row)),
    act(t('editor.timeline.callName'), () => nameCall('once', row)),
    act(t('editor.timeline.callNameFour'), () => nameCall('four', row)),
    act(t('editor.timeline.addNote'), () => placeAt('note', start, start + 1, { focusText: true })),
  ];
  return [
    act(t('editor.timeline.insertMix'), () => {
      state.adding = null;
      seek(start);
      renderTimeline();
      $('mix-title').scrollIntoView({ block: 'nearest' });
      status(statusWord('editor.status.mix.gapLocated'), true, { kind: 'done' });
    }),
    act(t('editor.timeline.addCall'), () => placeAt('call', start, start + 1)),
    act(t('editor.timeline.addNote'), () => placeAt('note', start, start + 1, { focusText: true })),
  ];
}

/** Drops every hold without recording it (Escape, or the window losing focus mid-hold). */
export function dropHeld(reason, kind = 'action') {
  if (!state.held.size) return;
  state.ed.cancelRecordings();
  for (const node of document.querySelectorAll('.stick.down')) node.classList.remove('down', 'cancelling');
  for (const node of document.querySelectorAll('.tag.recording')) node.remove();
  state.held.clear();
  if (reason) status(reason, true, { kind });
}

export function describe(event) {
  if (event.kind === 'part') return t('editor.timeline.singers', { names: memberNames(event.members).join(t('editor.timeline.memberSeparator')) });
  return E.eventTitle(event, chart(), state.library);
}

export function memberNames(ids = []) {
  const byId = new Map(chart().members.map(member => [member.id, member.name]));
  return ids.map(id => byId.get(id) || id);
}

// legibleColor lifts a colour for a dark ground; on the light theme a member's own colour reads better
// (lifted toward white it washes out on white), so only the dark theme lifts it.
export function memberColor(ids = []) {
  const member = chart().members.find(item => item.id === ids[0]);
  if (!member) return null;
  return matchMedia('(prefers-color-scheme: dark)').matches ? E.legibleColor(member.color, matchMedia('(prefers-contrast: more)').matches) : member.color;
}

// ---------------------------------------------------------------------------------------------
// Members, MIX library and sticks.

// Built-in member lists (lib/groups.js): the song's own group is chosen first, once per artist.
let groupArtist = null;
export function syncGroupPreset() {
  const select = $('group-preset');
  const groups = G.groupList();
  const label = group => t('editor.members.groupCount', { name: group.name, count: group.count });
  if (!select.options.length) for (const group of groups) select.append(h('option', { value: group.id }, label(group)));
  // The same options are named again after a language switch; the choice stays.
  else groups.forEach((group, i) => setText(select.options[i], label(group)));
  const artist = chart().song.artist || '';
  if (artist === groupArtist) return;
  groupArtist = artist;
  const match = G.groupForArtist(artist);
  if (match) select.value = match;
}

export function addGroup() {
  const plan = G.membersToAdd(chart(), $('group-preset').value, savedCallNameScript());
  if (!plan) return;
  if (!plan.add.length) { status(statusWord('editor.status.member.allListed', { group: plan.group }), true); return; }
  // The format allows 64 members (spec/README.md §3).
  if (chart().members.length + plan.add.length > 64) { status(statusWord('editor.status.member.limit', { group: plan.group, count: plan.add.length }), true); return; }
  cancelWordTap(null);
  state.ed.addMembers(plan.add);
  if (!state.member) state.member = state.ed.currentMember;
  changed();
  // The workbench shows the status on one line: the names come first.
  status(statusWord(plan.skipped ? 'editor.status.member.addedWithSkipped' : 'editor.status.member.added', {
    group: plan.group, count: plan.add.length, skipped: plan.skipped,
  }), true, { kind: 'done' });
}

/** The current member's penlight carries a mark (what P records for). */
function markCurrentStick() {
  for (const button of document.querySelectorAll('.stick[data-stick^="member:"]')) {
    const current = button.dataset.stick === 'member:' + state.member;
    button.ariaCurrent = current ? 'true' : null;
    if (current) button.dataset.current = 'true';
    else delete button.dataset.current;
  }
}

let cancelMemberDrag = null;

function memberControl(id, control) {
  return $('members').querySelector(`[data-member="${CSS.escape(id)}"] [data-control="${control}"]`);
}

function moveMemberTo(id, to, before = positions($('members').children)) {
  if (state.held.size || state.ed.recordings.size) {
    status(statusWord('editor.status.member.releaseFirst'), true);
    return;
  }
  const moved = state.ed.moveMemberTo(id, to);
  if (moved) changed();
  moveFrom(before);
  memberControl(id, 'grip')?.focus();
  status(statusWord('editor.status.member.position', { position: E.memberPosition(chart().members, id) }), false, { brief: true });
}

function openMemberOrder(id) {
  const members = chart().members;
  const from = members.findIndex(member => member.id === id);
  if (from < 0) return;
  const dialog = $('member-order-dialog');
  dialog.dataset.member = id;
  $('member-order-title').textContent = t('editor.memberOrder.namedTitle', { name: members[from].name });
  const select = clear($('member-order-position'));
  members.forEach((member, i) => select.append(h('option', { value: i }, t('editor.memberOrder.option', { position: i + 1, name: member.name }))));
  select.value = String(from);
  dialog.showModal();
}

/** Only the grip captures the pointer. Names, colours and the rest of the row keep native scrolling. */
export function wireMemberOrder() {
  const list = $('members');
  let suppressClick = false;
  list.addEventListener('click', event => {
    const grip = event.target.closest('.member-grip');
    if (grip && !(suppressClick && event.detail > 0)) openMemberOrder(grip.closest('li').dataset.member);
    suppressClick = false;
  });
  list.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const grip = event.target.closest('.member-grip');
    if (!grip) return;
    const id = grip.closest('li').dataset.member;
    const index = chart().members.findIndex(member => member.id === id);
    const to = E.memberKeyIndex(index, chart().members.length, event.key);
    if (to === null) return;
    event.preventDefault();
    event.stopPropagation();
    moveMemberTo(id, to);
  });
  $('member-order-form').addEventListener('submit', event => {
    event.preventDefault();
    const dialog = $('member-order-dialog');
    dialog.close();
    moveMemberTo(dialog.dataset.member, Number($('member-order-position').value));
  });

  list.addEventListener('pointerdown', event => {
    const grip = event.target.closest('.member-grip');
    if (!grip || !event.isPrimary || event.button !== 0 || cancelMemberDrag) return;
    suppressClick = false;
    const rows = [...list.children];
    const row = grip.closest('li');
    const from = rows.indexOf(row);
    if (rows.length < 2 || state.held.size || state.ed.recordings.size) return;
    // Layout coordinates drive hit testing, while a re-grab starts at the painted row.
    const rects = rows.map(item => {
      const rect = item.getBoundingClientRect();
      const shift = paintedShift(item);
      return { top: rect.top - shift, bottom: rect.bottom - shift };
    });
    const grabbedShift = row.getBoundingClientRect().top - rects[from].top;
    const initialTop = list.getBoundingClientRect().top;
    // The bench scrolls inside its tab panel; page layout scrolls the document instead.
    const panel = list.closest('.tab-panels');
    const scroller = ['auto', 'scroll'].includes(getComputedStyle(panel).overflowY) && panel.scrollHeight > panel.clientHeight ? panel : document.scrollingElement;
    const startY = event.clientY, pointerId = event.pointerId;
    let y = startY, to = from, dragging = false, frameId = 0, previousTick = 0;
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    grip.setPointerCapture(pointerId);

    function preview() {
      // Scrolling moves the list under a still finger. Measure its origin; transformed siblings
      // must never feed back into hit testing, or the destination oscillates around a divider.
      const dy = clamp(grabbedShift + y - startY + initialTop - list.getBoundingClientRect().top,
        rects[0].top - rects[from].top, rects.at(-1).bottom - rects[from].bottom);
      row.style.setProperty('--member-shift', dy + 'px');
      const next = E.memberDropIndex(rects, from, dy);
      if (next === to) return;
      to = next;
      const before = positions(rows.filter(item => item !== row));
      rows.forEach((item, i) => {
        if (i === from) return;
        let shift = 0;
        if (i > from && i <= to) shift = rects[from].top - rects[from + 1].top;
        if (i < from && i >= to) shift = rects[from].bottom - rects[from - 1].bottom;
        item.style.setProperty('--member-shift', shift + 'px');
      });
      moveFrom(before, 'fast');
    }
    function tick(now) {
      const box = scroller === panel ? panel.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      const top = Math.max(0, box.top), bottom = Math.min(window.innerHeight, box.bottom);
      const edge = Math.min(40, (bottom - top) / 3);
      if (edge > 0) {
        const speed = clamp((y - bottom + edge) / edge, 0, 1) - clamp((top + edge - y) / edge, 0, 1);
        scroller.scrollTop += speed * 0.6 * Math.min(32, now - (previousTick || now));
      }
      previousTick = now;
      preview();
      frameId = requestAnimationFrame(tick);
    }
    function finish(commit) {
      suppressClick = dragging || !commit;
      listeners.abort();
      cancelAnimationFrame(frameId);
      if (grip.hasPointerCapture(pointerId)) grip.releasePointerCapture(pointerId);
      const before = dragging ? positions(rows) : null;
      for (const item of rows) item.style.removeProperty('--member-shift');
      delete row.dataset.lifted;
      // 交互上的“抬起”立即结束，但落位动画期间仍让这一行画在最上层、可被重新抓起。
      if (dragging) row.dataset.settling = 'true';
      cancelMemberDrag = null;
      if (commit && dragging) moveMemberTo(row.dataset.member, to, before);
      else if (before) moveFrom(before);
      const settle = moves.get(row);
      if (settle) settle.finished.catch(() => {}).finally(() => { if (moves.get(row) === settle) delete row.dataset.settling; });
      else delete row.dataset.settling;
    }
    cancelMemberDrag = () => finish(false);
    grip.addEventListener('pointermove', move => {
      if (move.pointerId !== pointerId) return;
      y = move.clientY;
      if (!dragging && Math.abs(y - startY) >= 6) {
        dragging = true;
        moves.get(row)?.cancel();
        delete row.dataset.settling;
        row.dataset.lifted = 'true';
        frameId = requestAnimationFrame(tick);
      }
      if (dragging) preview();
    }, options);
    grip.addEventListener('pointerup', up => {
      if (up.pointerId !== pointerId) return;
      if (dragging) { y = up.clientY; preview(); }
      // 松手一律按画面上的落点提交；取消只来自 Esc、pointercancel 等原有途径。
      finish(true);
    }, options);
    for (const type of ['pointercancel', 'lostpointercapture']) grip.addEventListener(type, end => {
      if (end.pointerId === pointerId) finish(false);
    }, options);
    window.addEventListener('keydown', key => {
      if (key.key !== 'Escape') return;
      key.preventDefault();
      key.stopImmediatePropagation();
      finish(false);
    }, { ...options, capture: true });
    for (const type of ['blur', 'resize', 'pagehide']) window.addEventListener(type, cancelMemberDrag, options);
    document.addEventListener('visibilitychange', () => { if (document.hidden) finish(false); }, options);
  });
}

export function removeMember(id) {
  const members = chart().members;
  const index = members.findIndex(member => member.id === id);
  if (index < 0 || !confirm(t('editor.members.confirmRemove', { name: members[index].name }))) return;
  if ($('rename-dialog').open) $('rename-dialog').close();
  cancelWordTap(null);
  state.ed.removeMember(id);
  if (state.member === id) { state.member = null; memberSelectionId = null; }
  changed();
  const next = chart().members[Math.min(index, chart().members.length - 1)];
  (next ? memberControl(next.id, 'name') : $('member-name')).focus();
}

const memberPresentation = new WeakMap();
export function renderMembers(list = $('members')) {
  if (list === $('members')) cancelMemberDrag?.();
  syncGroupPreset();
  renderCallNameOffer();
  const focused = document.activeElement;
  const focusedId = list.contains(focused) && focused.closest('li')?.dataset.member;
  const existing = new Map(Array.from(list.children, row => [row.dataset.member, row]));
  markCurrentStick();
  const members = chart().members;
  members.forEach((member, i) => {
    const phone = !!root.dataset.phone;
    const old = existing.get(member.id);
    existing.delete(member.id);
    const signature = JSON.stringify([t.locale, phone, member.name, member.color, state.member === member.id]);
    if (old && memberPresentation.get(old) === signature) {
      const grip = old.querySelector('.member-grip');
      grip.disabled = members.length === 1;
      grip.setAttribute('aria-label', t('editor.members.move', { position: E.memberPosition(members, member.id) }));
      if (!phone) old.querySelector('.key').textContent = E.memberHint(i) || 'P';
      if (old !== list.children[i]) list.insertBefore(old, list.children[i] || null);
      return;
    }
    const grip = h('button', { type: 'button', class: 'member-grip', dataset: { control: 'grip' },
      'aria-label': t('editor.members.move', { position: E.memberPosition(members, member.id) }), 'aria-describedby': 'member-order-help',
      'aria-keyshortcuts': 'ArrowUp ArrowDown Home End', 'aria-haspopup': 'dialog', disabled: members.length === 1,
      title: t(phone ? 'editor.members.movePhoneTitle' : 'editor.members.moveDesktopTitle') }, h('span', { 'aria-hidden': 'true' }));
    const color = h('input', { type: 'color', value: member.color.toLowerCase(), dataset: { control: 'color' },
      'aria-label': t('editor.members.namedColor', { name: member.name }), title: t('editor.members.changeColor'), onchange: e => {
        const value = e.target.value.toUpperCase();
        state.ed.edit(draft => { const target = draft.members.find(m => m.id === member.id); if (target) target.color = value; });
        changed();
      } });
    const fullName = G.fullNameFor(member.name);
    const selectTitle = fullName
      ? (phone ? 'editor.members.selectNamedPhone' : 'editor.members.selectNamedDesktop')
      : (phone ? 'editor.members.selectPhone' : 'editor.members.selectDesktop');
    const name = h('button', { type: 'button', class: 'name', dataset: { control: 'name' }, 'aria-pressed': String(state.member === member.id),
      title: t(selectTitle, { fullName }),
      onclick: () => {
        memberSelectionId = null;
        state.member = state.member === member.id ? null : member.id;
        if (state.member) state.ed.selectMember(state.member);
        saveDraft();
        renderMembers();
      } }, h('span', {}, member.name));
    const edit = h('button', { type: 'button', class: 'member-edit', dataset: { control: 'edit' },
      'aria-label': t(phone ? 'editor.members.namedActions' : 'editor.members.renameMember', { name: member.name }), 'aria-haspopup': 'dialog',
      title: t(phone ? 'editor.members.actions' : 'editor.members.renameTitle'), onclick: () => openRename(member.id) }, phone ? '⋯' : t('editor.members.rename'));
    const row = h('li', { dataset: { member: member.id }, 'aria-current': String(state.member === member.id) });
    if (phone) {
      row.append(grip, h('label', { class: 'member-color', style: { '--member': member.color } }, color), name, edit);
    } else {
      row.append(grip, h('span', { class: 'swatch', style: { '--member': member.color } }), name,
        h('span', { class: 'key' }, E.memberHint(i) || 'P'), edit, color,
        h('button', { type: 'button', dataset: { control: 'remove' }, 'aria-label': t('editor.members.remove', { name: member.name }), onclick: () => removeMember(member.id) }, '×'));
    }
    memberPresentation.set(row, signature);
    if (old) old.remove();
    list.insertBefore(row, list.children[i] || null);
  });
  for (const row of existing.values()) row.remove();
  // A rebuild also follows undo, selection and colour changes. Keep keyboard/VoiceOver on the same member.
  if (focusedId && focused.dataset.control) memberControl(focusedId, focused.dataset.control)?.focus({ preventScroll: true });
}

/** Members still under a full name, or both forms of a call name, that the built-in lists can rename. */
function renderCallNameOffer() {
  const updates = G.callNameUpdates(chart(), savedCallNameScript());
  $('callnames-offer').hidden = !updates.length;
  if (!updates.length) return;
  $('callnames-offer-text').textContent = t('editor.members.callNamesOffer', { count: updates.length });
}

/** Renames member `id` to `typed`, if it is a usable name: true when renamed. One undo step. */
export function renameMember(id, typed) {
  const member = chart().members.find(m => m.id === id);
  if (!member) return false;
  const name = cheer.trimmed(typed);
  if (cheer.isBlank(name) || cheer.hasNewline(name)) { $('rename-result').textContent = t('editor.rename.required'); return false; }
  if (cheer.length(name) > 32) { $('rename-result').textContent = t('editor.rename.tooLong'); return false; }
  // Two members with one name would make {name} and the penlights ambiguous.
  if (chart().members.some(m => m.id !== id && m.name === name)) { $('rename-result').textContent = t('editor.rename.duplicate', { name }); return false; }
  $('rename-dialog').close('done');
  if (name === member.name) return false;
  cancelWordTap(null);
  state.ed.edit(draft => { const target = draft.members.find(m => m.id === id); if (target) target.name = name; });
  changed();
  status(statusWord('editor.status.member.renamed', { name }), true, { brief: true });
  memberControl(id, 'edit')?.focus();
  return true;
}

/** 改名: a small dialog; a built-in member's call name (each form) is one press away, any name can be typed. */
function openRename(id) {
  const member = chart().members.find(m => m.id === id);
  if (!member) return;
  const calls = G.callNamesFor(member.name);
  const taken = new Set(chart().members.filter(m => m.id !== id).map(m => m.name));
  const choices = calls ? calls.choices.filter(name => name !== member.name && !taken.has(name)) : [];
  $('rename-title').textContent = t(root.dataset.phone ? 'editor.rename.phoneTitle' : 'editor.rename.desktopTitle', { name: member.name });
  $('member-remove').hidden = !root.dataset.phone;
  $('rename-calls').hidden = !choices.length;
  $('rename-calls-note').textContent = calls && calls.fullName !== member.name
    ? t('editor.rename.namedCalls', { fullName: calls.fullName })
    : t('editor.rename.calls');
  clear($('rename-choices')).append(...choices.map(name => h('button', { type: 'button', onclick: () => renameMember(id, name) }, name)));
  $('rename-label').textContent = t(choices.length ? 'editor.rename.customName' : 'editor.rename.newName');
  $('rename-name').value = member.name;
  $('rename-result').textContent = '';
  $('rename-dialog').dataset.member = id;
  $('rename-dialog').showModal();
  const first = $('rename-choices').querySelector('button');
  if (first) first.focus(); else focusField($('rename-name'), { select: true });
}

/** 换成现场喊法…: every member the built-in lists can rename, in one step; two forms wait for the user's pick. */
// 内置喊法是平假名，MIX 库多用片假名；对话框里选写法（默认片假名），记在本机。
const callNameScript = () => document.querySelector('input[name="callname-script"]:checked')?.value || savedCallNameScript();
export function openCallNames() {
  const saved = savedCallNameScript();
  for (const input of document.querySelectorAll('input[name="callname-script"]')) input.checked = input.value === saved;
  const updates = G.callNameUpdates(chart(), saved);
  if (!updates.length) return;
  renderCallNameList(updates, null);
  $('callnames-dialog').showModal();
  focusField($('callnames-list').querySelector('input'));
}

/** The list in the chosen script. `kept` (member id → checked, or the index of the picked form) carries picks over a change of script. */
function renderCallNameList(updates, kept) {
  const script = callNameScript();
  const list = clear($('callnames-list'));
  for (const update of updates) {
    const shown = update.name === update.fullName ? update.name : t('editor.callNames.withFullName', { name: update.name, fullName: update.fullName });
    const choices = update.choices.map(name => G.inScript(name, script));
    const was = kept ? kept.get(update.id) : undefined;
    if (choices.length === 1) {
      list.append(h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: was === undefined ? true : was, dataset: { member: update.id, name: choices[0] } }),
        h('span', {}, shown, h('span', { class: 'arrow', 'aria-hidden': 'true' }, ' → '), h('span', { class: 'visually-hidden' }, t('editor.callNames.changeTo')),
          h('span', { class: 'callname-result' }, choices[0]))));
    } else {
      const group = 'callname-' + update.id;
      list.append(h('fieldset', { class: 'ed-choice' }, h('legend', {}, shown),
        ...choices.map((name, at) => h('label', { class: 'ph-pill' }, h('input', { type: 'radio', name: group, value: name, checked: was === at, dataset: { member: update.id, name, form: String(at) } }), ' ', name, phoneCheck())),
        h('label', { class: 'ph-pill' }, h('input', { type: 'radio', name: group, value: '', checked: !(typeof was === 'number' && was >= 0) }), t('editor.callNames.keep'), phoneCheck())));
    }
  }
  countCallNames();
}

/** A new script keeps what was picked: the same members checked, the same form chosen. */
export function changeCallNameScript() {
  storage.set(CALLNAME_SCRIPT_KEY, callNameScript());
  const kept = new Map();
  for (const input of $('callnames-list').querySelectorAll('input[data-member]')) {
    if (input.type === 'checkbox') kept.set(input.dataset.member, input.checked);
    else if (input.checked) kept.set(input.dataset.member, Number(input.dataset.form));
  }
  for (const input of $('callnames-list').querySelectorAll('input[type="radio"]:not([data-member])')) {
    const id = input.name.replace(/^callname-/, '');
    if (input.checked && !kept.has(id)) kept.set(id, -1);
  }
  const focused = document.activeElement;
  renderCallNameList(G.callNameUpdates(chart(), callNameScript()), kept);
  renderCallNameOffer();
  if (focused && focused.name === 'callname-script') focused.focus();
}

// The native input handles labels, Space and radio-group arrow keys. The same decorative
// phone-only slot is reserved in every pill so checking it never displaces the label.
export function phoneCheck() {
  return h('span', { class: 'ph-check', 'aria-hidden': 'true' });
}

/** The confirm button says how many will be renamed, and waits while none is picked. */
export function countCallNames() {
  const count = $('callnames-list').querySelectorAll('input[data-member]:checked').length;
  $('callnames-apply').textContent = count ? t('editor.callNames.applyCount', { count }) : t('editor.callNames.apply');
  $('callnames-apply').disabled = !count;
}

export function applyCallNames() {
  const picks = [...$('callnames-list').querySelectorAll('input[data-member]:checked')].map(input => ({ id: input.dataset.member, name: input.dataset.name }));
  $('callnames-dialog').close('done');
  // Checked again against the chart as it is now: a name another member has is left alone.
  const script = callNameScript();
  const allowed = new Map(G.callNameUpdates(chart(), script).map(update => [update.id, update.choices]));
  const renames = picks.filter(pick => (allowed.get(pick.id) || []).includes(pick.name));
  if (!renames.length) { status(statusWord('editor.status.member.noRenames'), true); return; }
  cancelWordTap(null);
  state.ed.edit(draft => { for (const pick of renames) { const target = draft.members.find(m => m.id === pick.id); if (target) target.name = pick.name; } });
  changed();
  status(statusWord('editor.status.member.callNamesApplied', { count: renames.length }), true, { brief: true });
  const offer = $('callnames-offer');
  (offer.hidden ? $('group-add') : $('callnames-open')).focus();
}

/** The artist MIX for the song being edited (lib/mixes.js), song-specific ones first; remembered per title and artist. */
let artistCache = { key: null, entries: [] };
export function artistEntries() {
  const song = chart().song;
  const key = JSON.stringify([song.title || '', song.artist || '', state.artistMixes ? state.artistMixes.length : -1]);
  if (artistCache.key !== key) artistCache = { key, entries: MX.artistEntries(state.artistMixes, song) };
  return artistCache.entries;
}

// Rebuilt only when what it lists changes, so a focused MIX button is not replaced by the edit it
// just made.
let libraryKey = '';
export function renderLibrary(list = $('mix-library')) {
  const artist = state.ed ? artistEntries() : [];
  const key = JSON.stringify([state.library ? S.libraryEntries(state.library).length : null, state.artistMixes ? state.artistMixes.length : null, artist.map(entry => entry.path)]);
  const artistName = state.ed ? cheer.trimmed(chart().song.artist || '') : '';
  $('mix-contribute').href = '/editor/mix/?type=artist' + (artistName ? '&artist=' + encodeURIComponent(artistName) : '');
  $('mix-contribute').textContent = artistName ? t('editor.mix.contributeNamedArtist', { artist: artistName }) : t('editor.mix.contributeArtist');
  if (key === libraryKey) return;
  libraryKey = key;
  clear(list);
  if (!state.library) { list.append(h('li', { class: 'meta' }, t('editor.mix.loading'))); return; }
  const entries = S.libraryEntries(state.library);
  if (!entries.length && !artist.length) { list.append(h('li', { class: 'meta' }, t('editor.mix.loadFailed'))); return; }
  const descriptions = {
    general: {
      single: 'editor.mix.generalSingle',
      range: 'editor.mix.generalRange',
      singleNamed: 'editor.mix.generalSingleNamed',
      rangeNamed: 'editor.mix.generalRangeNamed',
    },
    song: {
      single: 'editor.mix.songSingle',
      range: 'editor.mix.songRange',
      singleNamed: 'editor.mix.songSingleNamed',
      rangeNamed: 'editor.mix.songRangeNamed',
    },
    artist: {
      single: 'editor.mix.artistSingle',
      range: 'editor.mix.artistRange',
      singleNamed: 'editor.mix.artistSingleNamed',
      rangeNamed: 'editor.mix.artistRangeNamed',
    },
  };
  const item = entry => {
    const [min, count] = entry.bars;
    const named = entry.text.includes('{name}');
    const variant = min === count ? (named ? 'singleNamed' : 'single') : (named ? 'rangeNamed' : 'range');
    const scope = entry.scope === 'artist' ? (entry.match === 'song' ? 'song' : 'artist') : 'general';
    return h('li', {}, h('button', { type: 'button', class: 'ph-list-action mix-insert', onclick: () => insertMix(entry), title: entry.text },
      h('span', { class: 'mix-name', lang: entry.scope === 'artist' ? undefined : 'ja' }, entry.name),
      h('span', { class: 'mix-meta' }, t(descriptions[scope][variant], { kind: t(entry.kind === 'call' ? 'editor.kind.call' : 'editor.kind.mix'), min, count }))));
  };
  if (artist.length) {
    list.append(h('li', { class: 'mix-group' }, t('editor.mix.artistGroup', { artists: [...new Set(artist.map(entry => entry.artist))].join(t('editor.mix.artistSeparator')) })));
    for (const entry of artist) list.append(item(entry));
    list.append(h('li', { class: 'mix-group' }, t('editor.mix.general')));
  }
  for (const entry of entries) list.append(item(entry));
}

function insertMix(entry) {
  if (!transport.ready) { status(statusWord('editor.status.mix.needDuration'), true); return; }
  const member = state.member || (entry.text.includes('{name}') && chart().members[0] ? chart().members[0].id : null);
  const result = S.insertMix(chart(), entry, position(), state.grid, member, { spans: spans() });
  if (!result || result.index === null || result.index === undefined) { status(statusWord('editor.status.mix.noRoomAtPosition'), true); return; }
  state.ed.apply(result.chart);
  state.selected = result.index;
  state.fresh = result.index;
  const event = chart().events[result.index];
  status(statusWord(state.grid ? 'editor.status.mix.insertedOnBeat' : 'editor.status.mix.inserted', {
    name: entry.name, start: formatTime(playbackTime(event.start)),
  }), true, { brief: true });
  changed();
}

// Rebuilt only when the members change and nothing is held, so a focused or pressed stick is never
// replaced under the finger.
let sticksKey = '';
const wiredSticks = new WeakMap();
const stickSignature = keys => JSON.stringify(keys.map(stick => [stick.id, stick.label, stick.color]));
export function refreshStickWords() {
  const keys = stickKeys();
  const wired = new Map([...$('sticks').querySelectorAll('[data-stick]')].map(button => [button.dataset.stick, button]));
  for (const stick of keys) {
    const button = wired.get(stick.id);
    if (!button) continue;
    const original = wiredSticks.get(button);
    if (original) original.label = stick.label;
    button.title = button.firstElementChild.textContent = stick.label;
    button.setAttribute('aria-label', stickAriaLabel(stick));
  }
  if (wired.size === keys.length) sticksKey = stickSignature(keys);
}
const stickAriaLabel = stick => t(!root.dataset.phone && stick.hint ? 'editor.sticks.holdWithKey' : 'editor.sticks.hold',
  { label: stick.label, key: stick.hint });

export function renderSticks() {
  const keys = stickKeys();
  const key = stickSignature(keys);
  if (key === sticksKey || state.held.size) return;
  sticksKey = key;
  const members = clear($('member-sticks')), kinds = clear($('kind-sticks'));
  for (const stick of keys) {
    // 成员键保留整块应援色，方便看视频时用余光找人。对白色和黑色的对比度乘积为 21；
    // 在两者交点 √21 切换文字颜色，手机端用对应的纯黑或纯白。
    const ink = stick.color ? (E.contrastOnBlack(stick.color) >= Math.sqrt(21) ? 'dark' : 'light') : undefined;
    const button = h('button', { type: 'button', class: 'stick', dataset: ink ? { stick: stick.id, ink } : { stick: stick.id }, style: stick.color ? { '--member': stick.color } : undefined,
      title: stick.label, 'aria-keyshortcuts': stick.hint || undefined,
      'aria-label': stickAriaLabel(stick) },
    h('span', {}, stick.label), h('span', { class: 'k' }, stick.hint));
    wiredSticks.set(button, stick);
    wireStickPointer(button, stick);
    button.addEventListener('keydown', event => {
      if ((event.code === 'Enter' || event.code === 'NumpadEnter' || event.code === 'Space') && !event.repeat) { event.preventDefault(); event.stopPropagation(); press(stick, { code: event.code }); }
    });
    (stick.id.startsWith('member:') ? members : kinds).append(button);
  }
  markCurrentStick();
}

function wireStickPointer(button, stick) {
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    if (root.dataset.phone) {
      if (root.dataset.mode === 'watch' || state.held.has(stick.id)) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      if (transport.paused) {
        state.held.set(stick.id, { stick, pointerId: event.pointerId, pendingPlace: true, start: position() });
        button.classList.add('down');
      } else press(stick, { pointerId: event.pointerId });
    } else if (event.isPrimary) {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      press(stick);
    }
  });

  const willCancel = (event, held) => V.stickWillCancel(button.getBoundingClientRect(),
    event.clientX, event.clientY, held.pendingPlace, button.classList.contains('cancelling'));
  button.addEventListener('pointermove', event => {
    const held = state.held.get(stick.id);
    if (!held || held.pendingPlace || held.pointerId !== event.pointerId) return;
    button.classList.toggle('cancelling', willCancel(event, held));
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, event => {
    const held = state.held.get(stick.id);
    if (!held) return;
    if (held.pointerId === undefined) {
      if (event.isPrimary && !held.code) release(stick);
      return;
    }
    if (held.pointerId !== event.pointerId) return;
    if (type !== 'pointerup' || willCancel(event, held)) {
      cancelHeld(held, button);
      return;
    }
    if (held.pendingPlace) {
      state.held.delete(stick.id);
      button.classList.remove('down');
      press(stick, { placementPosition: held.start });
    } else {
      button.classList.remove('cancelling');
      release(stick);
    }
  });
}

function cancelHeld(held, button) {
  state.held.delete(held.stick.id); // A later lostpointercapture belongs to the finished gesture.
  button.classList.remove('down', 'cancelling');
  if (!held.pendingPlace) {
    const selection = { member: state.member, currentMember: state.ed.currentMember, id: memberSelectionId };
    const plan = V.resumeSticks(state.held.values(), held, selection);
    if (plan.successor) plan.successor.previousSelection = held.previousSelection;
    state.ed.cancelRecordings();
    for (const { stick, start } of plan.recordings) state.ed.press(stick.key, start);
    if (!state.ed.selectMember(plan.selection.currentMember)) state.ed.selectMember(chart().members[0]?.id);
    if (plan.selection !== selection) {
      memberSelectionId = plan.selection.id;
      state.member = chart().members.some(member => member.id === plan.selection.member) ? plan.selection.member : null;
      saveDraft();
      renderMembers();
    }
    renderHeldTags(position());
  }
  if (!state.held.size) { renderSticks(); markCurrentStick(); }
  status(statusWord('editor.status.recording.tapCancelled'), true, { brief: true });
}

export function cycleMember(step) {
  if (!chart().members.length) { status(statusWord('editor.status.member.addFirst'), true); return; }
  memberSelectionId = null;
  if (state.member) state.ed.selectMember(state.member);
  state.member = state.ed.cycleMember(step);
  saveDraft();
  renderMembers();
  const index = chart().members.findIndex(member => member.id === state.member);
  const hint = E.memberHint(index);
  const key = root.dataset.phone ? 'editor.status.member.currentPhone'
    : hint ? 'editor.status.member.currentShortcut' : 'editor.status.member.currentDesktop';
  status(statusWord(key, { name: chart().members[index].name, hint }), true, { brief: true });
}

export function resetLibraryKey() { libraryKey = ''; }

export function resetSticksKey() { sticksKey = ''; }
