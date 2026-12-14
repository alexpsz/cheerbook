// Recording, member editing, name calls, the MIX library and the recording keys.
import { storage, formatTime, h, setText, clear, onSubmit } from '/editor/dom.js';
import {
  needsRender,
  chart,
  E,
  t,
  root,
  state,
  transport,
  position,
  playbackTime,
  $,
  fileWord,
  N,
  G,
  cheer,
  spans,
  duration,
  seek,
  MX,
  S,
  V,
  selectFresh,
} from '/editor/app.js';
import { notify, status, statusWord } from '/editor/app-status.js';
import { focusStarts, renderTimeline } from '/editor/app-timeline.js';
import { revealSelectedTab, focusField } from '/editor/app-phone.js';
import { cancelWordTap } from '/editor/app-wordtap.js';
import { takeKey, positions, moveFrom, paintedShift, clamp, moves } from '/editor/app-motion.js';
import { saveDraft, changed } from '/editor/app-drafts.js';
const CALLNAME_SCRIPT_KEY = 'cheerbook.editor.callname-script.v1'; // 现场喊法写成片假名还是平假名（默认片假名，与 MIX 库一致），添加全员与“换成现场喊法”共用。
const savedCallNameScript = () => (storage.get(CALLNAME_SCRIPT_KEY) === 'hiragana' ? 'hiragana' : 'katakana');
let keyboard, displayedMembers; // Update bindings from the chart. Keep buttons still while any finger or key is down.
const wiredSticks = new Map();
function recordingKeys() {
  const { members } = chart();
  if (!needsRender(recordingKeys, members, globalThis.CB_MESSAGES)) return keyboard;
  const keys = members.map(({ id, name, color }, i) => ({
    id: 'member:' + id,
    key: { member: id },
    color,
    label: name,
    hint: E.memberHint(i),
  }));
  for (const [id, hint] of [
    ['mix', 'M'],
    ['call', 'C'],
    ['note', 'N'],
  ])
    keys.push({ id, key: id, hint, label: t('editor.kind.' + id) });
  const bindings = ({ key, hint }) => (!hint ? [] : key.member ? ['Digit' + hint, 'Numpad' + hint] : ['Key' + hint]);
  const codes = new Map(keys.flatMap(stick => bindings(stick).map(code => [code, stick])));
  keyboard = { keys, codes, palettes: {}, byId: new Map(members.map(({ id }, i) => [id, keys[i]])) };
  return keyboard;
}
const memberKey = id => recordingKeys().byId.get(id);
export const currentStick = () => (state.member ? (memberKey(state.member) ?? null) : null);
export const stickForCode = code => recordingKeys().codes.get(code) ?? null;
const stickButton = stick => wiredSticks.get(stick.id)?.button;
let memberSelectionId = null; // Two gestures can select the same member. Only the one that still owns the selection can undo it.
function saveMemberChoice() {
  saveDraft();
  renderMembers();
}
export function pickMember(id, selection = null) {
  memberSelectionId = selection;
  state.member = id && state.ed.selectMember(id) ? id : null;
}
export function syncMemberKeys() {
  const removed = id => id && !state.ed.hasMember(id);
  if (removed(state.member)) pickMember(null);
  for (const held of state.held.values()) if (removed(held.stick.key.member)) unhold(held);
}
export function press(stick, via = {}) {
  if (root.dataset.mode === 'watch' || state.held.has(stick.id)) return;
  if (!transport.ready) return notify.action('editor.status.recording.needDuration');
  const pos = via.placementPosition ?? position(),
    held = { stick, start: pos, code: via.code || null, pointerId: via.pointerId },
    member = stick.key.member;
  if (member) {
    if (via.pointerId !== undefined)
      Object.assign(held, {
        previousSelection: { member: state.member, currentMember: state.ed.currentMember, id: memberSelectionId },
        selectionId: Symbol(),
      });
    const previous = state.member;
    pickMember(member, held.selectionId);
    if (previous !== state.member) saveMemberChoice();
  }
  // Without a running clock, place the default length here with no reaction-time adjustment.
  if (transport.paused || via.placementPosition !== undefined) {
    placeAt(typeof stick.key === 'string' ? stick.key : 'part', pos, NaN, { member: stick.key.member });
    return;
  }
  state.ed.press(stick.key, pos);
  state.held.set(stick.id, held);
  stickButton(stick)?.classList.add('down');
  status(statusWord('editor.status.recording.started', { label: stick.label }), true, { brief: !!root.dataset.phone });
  renderHeldTags(pos);
}
export function renderHeldTags(pos) {
  const list = $('timeline'),
    row = list.children[focusStarts.recordingAt(pos)]?.querySelector('.tags') ?? list;
  for (const held of state.held.values()) {
    const { stick, start, pendingPlace } = held;
    if (pendingPlace) continue;
    const tag = (held.tag ??= h(
      'span',
      { class: 'tag recording', style: stick.color ? { '--member': stick.color } : undefined },
      h('span', { class: 'kind' }),
      stick.label,
      h('span', { class: 'when' })
    ));
    setText(tag.firstChild, t('editor.timeline.recording'));
    setText(tag.childNodes[1], stick.label);
    setText(tag.lastChild, `${formatTime(start)}–${formatTime(pos)}`);
    if (tag.parentNode !== row) row.append(tag);
  }
}
/** Detach before committing or cancelling. A later lostpointercapture cannot finish the same gesture. */
function unhold(held) {
  state.held.delete(held.stick.id);
  held.tag?.remove();
  stickButton(held.stick)?.classList.remove('down', 'cancelling');
}
export function release(stick) {
  const held = state.held.get(stick.id);
  if (!held) return;
  unhold(held);
  if (held.pendingPlace) return press(stick, { placementPosition: held.start });
  const index = state.ed.release(stick.key, position());
  if (index === null || index === undefined) {
    notify.action('editor.status.recording.tooShort');
    changed({ save: false });
    return;
  }
  const event = selectFresh(index);
  notify.brief('editor.status.recording.saved', {
    event: describe(event),
    start: formatTime(playbackTime(event.start)),
    end: formatTime(playbackTime(event.end)),
  });
  changed();
}
/** Puts a cheer down at a position rather than by holding a key: from a lyric row, or with the clock stopped. */
function placeAt(kind, start, end, { member = null, echo = false, focusText = false } = {}) {
  if (kind === 'part') {
    if (!chart().members.length) return notify.action('editor.status.member.needSinger');
    member = member || state.member || chart().members[0].id;
  } else member = kind === 'mix' ? state.member : null;
  const index = state.ed.place(kind, start, end, { member, echo });
  if (index === null || index === undefined) return notify.action('editor.status.event.outsideSong');
  const event = selectFresh(index);
  state.adding = null;
  const key = event.kind === 'part' || event.echo ? 'editor.status.event.added' : 'editor.status.event.addedFillText';
  notify.done(key, { event: describe(event), start: formatTime(playbackTime(event.start)) });
  changed();
  if (!focusText) return;
  $('issues-bar').open = false;
  revealSelectedTab();
  $('selected-editor').querySelector('[data-focus="text"]').focus();
}
/** Notes offered with one click in "这一条": things the audience does without shouting (content, per language). */
export const quickNotes = () => t.list('editor.content.quickNotes');
/** What a new note says until the maker writes something: the usual silent move. Never a key in a file. */
export const defaultNote = () => fileWord('editor.content.defaultNote') ?? '';
/** The member a name call on this lyric line is for, and whether the line's own singer said so. */
function singerOf(row) {
  const offset = chart().offset || 0,
    sung = N.singer(chart(), row.start + offset, row.end + offset);
  return { member: sung ?? currentStick()?.key.member ?? chart().members[0].id, sung: sung !== null };
}
/** Use the singer on this line or the current selection. Insert ordinary editable calls once or on four beats. */
function nameCall(pattern, row) {
  if (!chart().members.length) return notify.action('editor.status.member.needCallName');
  const { member, sung } = singerOf(row),
    name = memberKey(member).label,
    choices = G.callNamesFor(name);
  const nickname = choices?.choices.includes(name) ? name : choices?.choices[0] || name,
    input = $('shout-name');
  input.value = N.remembered(chart(), member, pattern) ?? N.shout(nickname, pattern);
  const preview = () => {
    const value = input.value.trim(),
      text = value ? N.callText(value, pattern) : '';
    $('shout-preview').textContent = text;
    input.setCustomValidity(
      !value ? t('editor.shout.required') : cheer.length(text) > cheer.TEXT_LIMIT.call ? t('editor.shout.tooLong') : ''
    );
  };
  $('shout-title').textContent = t(pattern === 'four' ? 'editor.shout.fourTitle' : 'editor.shout.onceTitle', { name });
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
  // One call starts at the estimated sung end. A row extends to the next lyric.
  const lines = spans(),
    line = lines.find(span => Math.abs(span.start - row.start) < 1e-3),
    position = pattern === 'once' ? (line ? line.end : row.end) : row.start;
  // The line's start keeps the call on the line asked for (lib/namecall.js afterLine).
  const { event, fit, reason } =
    position < duration()
      ? N.nameCall(chart(), {
          member,
          pattern,
          position,
          lineStart: row.start,
          lineEnd: row.end,
          grid: state.grid,
          spans: lines,
          shout,
        })
      : { reason: 'room' };
  if (!event)
    return notify.action(
      reason === 'long'
        ? 'editor.status.member.callTooLong'
        : reason === 'full'
          ? 'editor.status.event.limit'
          : 'editor.status.event.outsideSong'
    );
  selectFresh(state.ed.appendEvents([event]));
  state.adding = null;
  const name = memberKey(member).label,
    key = sung
      ? 'editor.status.member.callSinger'
      : state.member === member
        ? 'editor.status.member.callCurrent'
        : 'editor.status.member.callFirst';
  const to = playbackTime(event.end); // With no rest before the next lyric, overlap the end of this one.
  const lengthNote =
    pattern === 'four'
      ? state.grid
        ? ''
        : t('editor.status.member.callWithoutBeat', { end: formatTime(to) })
      : fit === 'tail'
        ? t('editor.status.member.callAtLineEnd')
        : '';
  notify.done(key, {
    pattern: N.NAMES[pattern],
    text: event.text,
    start: formatTime(playbackTime(event.start)),
    name,
    lengthNote,
  });
  changed();
  $('issues-bar').open = false;
  revealSelectedTab({ focus: true });
}
/** 句后 Call: one second after the line, or over its end when the next line follows at once, so it stays on this line. */
function afterLineCall(row) {
  const line = spans().find(span => Math.abs(span.start - row.start) < 1e-3);
  const spot = N.afterLine({ lineStart: row.start, lineEnd: line ? line.end : row.end, spans: spans(), length: 1 });
  if (!spot) return notify.action('editor.status.event.outsideSong');
  placeAt('call', spot.start, spot.end);
}
/** What can be put on a lyric line or on a stretch nobody sings, without playing through it. */
export function rowActions(row) {
  const start = row.start,
    end = row.end;
  const act = (label, run) =>
    h(
      'button',
      {
        onclick: event => {
          event.stopPropagation();
          run();
        },
      },
      label
    );
  if (row.kind === 'line')
    return [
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
      notify.done('editor.status.mix.gapLocated');
    }),
    act(t('editor.timeline.addCall'), () => placeAt('call', start, start + 1)),
    act(t('editor.timeline.addNote'), () => placeAt('note', start, start + 1, { focusText: true })),
  ];
}
/** Drops every hold without recording it (Escape, or the window losing focus mid-hold). */
export function dropHeld(reason, kind = 'action') {
  if (!state.held.size) return;
  state.ed.cancelRecordings();
  for (const held of state.held.values()) unhold(held);
  renderSticks();
  if (reason) status(reason, true, { kind });
}
export function describe(event) {
  if (event.kind === 'part')
    return t('editor.timeline.singers', {
      names: memberNames(event.members).join(t('editor.timeline.memberSeparator')),
    });
  return E.eventTitle(event, chart(), state.library);
}
export function memberNames(ids = []) {
  return ids.map(id => memberKey(id)?.label || id);
}
export function memberPalette() {
  // Lightening colors on white loses contrast. Limit this to dark backgrounds.
  const { byId, palettes } = recordingKeys(),
    dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const more = dark && matchMedia('(prefers-contrast: more)').matches,
    mode = more ? 'contrast' : dark ? 'dark' : 'light';
  return (palettes[mode] ??= new Map(
    Array.from(byId, ([id, { color }]) => [id, dark ? E.legibleColor(color, more) : color])
  ));
}
// Members, MIX library and sticks.
let groupArtist = null; // Built-in member lists (lib/groups.js): the song's own group is chosen first, once per artist.
export function syncGroupPreset() {
  const select = $('group-preset'),
    groups = G.groupList(),
    label = group => t('editor.members.groupCount', { name: group.name, count: group.count });
  if (!select.options.length) for (const group of groups) select.append(h('option', { value: group.id }, label(group)));
  else groups.forEach((group, i) => setText(select.options[i], label(group))); // Relabel after a language change without changing selection.
  const artist = chart().song.artist || '';
  if (artist === groupArtist) return;
  groupArtist = artist;
  const match = G.groupForArtist(artist);
  if (match) select.value = match;
}
export function addGroup() {
  const plan = G.membersToAdd(chart(), $('group-preset').value, savedCallNameScript());
  if (!plan) return;
  if (!plan.add.length) return notify.action('editor.status.member.allListed', { group: plan.group });
  // The format allows 64 members (spec/README.md §3).
  if (chart().members.length + plan.add.length > 64) {
    return notify.action('editor.status.member.limit', { group: plan.group, count: plan.add.length });
  }
  cancelWordTap(null);
  state.ed.addMembers(plan.add);
  if (!state.member) state.member = state.ed.currentMember;
  changed();
  notify.done(plan.skipped ? 'editor.status.member.addedWithSkipped' : 'editor.status.member.added', {
    group: plan.group, // Put names first to fit.
    count: plan.add.length,
    skipped: plan.skipped,
  });
}
/** The current member's penlight carries a mark (what P records for). */
function markCurrentStick() {
  for (const { button, stick } of wiredSticks.values()) {
    if (!stick.key.member) continue;
    const current = stick.key.member === state.member;
    button.ariaCurrent = current ? 'true' : null;
    if (current) button.dataset.current = 'true';
    else delete button.dataset.current;
  }
}
let cancelMemberDrag = null;
function changeMembers(patches) {
  state.ed.editMetadata(({ members }) => {
    const entries = new Map(members.map(member => [member.id, member]));
    for (const { id, ...patch } of patches) if (entries.has(id)) Object.assign(entries.get(id), patch);
  });
  changed();
}
function memberControl(id, control) {
  return $('members').querySelector(`[data-member="${CSS.escape(id)}"] [data-control="${control}"]`);
}
function moveMemberTo(id, to, before = positions($('members').children)) {
  if (state.held.size || state.ed.recordings.size) return notify.action('editor.status.member.releaseFirst');
  if (state.ed.moveMemberTo(id, to)) changed();
  moveFrom(before);
  memberControl(id, 'grip')?.focus();
  notify.hint('editor.status.member.position', { position: E.memberPosition(chart().members, id) });
}
function openMemberOrder(id) {
  const members = chart().members,
    from = E.memberIndex(members, id);
  if (from < 0) return;
  const dialog = $('member-order-dialog');
  dialog.dataset.member = id;
  $('member-order-title').textContent = t('editor.memberOrder.namedTitle', { name: members[from].name });
  const select = clear($('member-order-position'));
  members.forEach((member, i) =>
    select.append(h('option', { value: i }, t('editor.memberOrder.option', { position: i + 1, name: member.name })))
  );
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
    const id = grip.closest('li').dataset.member,
      index = E.memberIndex(chart().members, id);
    const to = E.memberKeyIndex(index, chart().members.length, event.key);
    if (to === null) return;
    takeKey(event);
    moveMemberTo(id, to);
  });
  onSubmit($('member-order-form'), () => {
    const dialog = $('member-order-dialog');
    dialog.close();
    moveMemberTo(dialog.dataset.member, Number($('member-order-position').value));
  });
  list.addEventListener('pointerdown', event => {
    const grip = event.target.closest('.member-grip');
    if (!grip || !event.isPrimary || event.button !== 0 || cancelMemberDrag) return;
    suppressClick = false;
    const rows = [...list.children],
      row = grip.closest('li'),
      from = rows.indexOf(row);
    if (rows.length < 2 || state.held.size || state.ed.recordings.size) return;
    const rects = rows.map(item => {
      // Layout coordinates drive hit testing, while a re-grab starts at the painted row.
      const rect = item.getBoundingClientRect(),
        shift = paintedShift(item);
      return { top: rect.top - shift, bottom: rect.bottom - shift };
    });
    const grabbedShift = row.getBoundingClientRect().top - rects[from].top,
      initialTop = list.getBoundingClientRect().top;
    const panel = list.closest('.tab-panels'); // The bench scrolls inside its tab panel; page layout scrolls the document instead.
    const scroller =
      ['auto', 'scroll'].includes(getComputedStyle(panel).overflowY) && panel.scrollHeight > panel.clientHeight
        ? panel
        : document.scrollingElement;
    const startY = event.clientY,
      pointerId = event.pointerId;
    let y = startY,
      to = from,
      dragging = false,
      frameId = 0,
      previousTick = 0;
    const listeners = new AbortController(),
      options = { signal: listeners.signal };
    grip.setPointerCapture(pointerId);

    function preview() {
      // Track the scrolling list's origin under a still finger. Transformed siblings would make the target oscillate.
      const dy = clamp(
        grabbedShift + y - startY + initialTop - list.getBoundingClientRect().top,
        rects[0].top - rects[from].top,
        rects.at(-1).bottom - rects[from].bottom
      );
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
      const top = Math.max(0, box.top),
        bottom = Math.min(window.innerHeight, box.bottom),
        edge = Math.min(40, (bottom - top) / 3);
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
      if (dragging) row.dataset.settling = 'true'; // 交互上的“抬起”立即结束，但落位动画期间仍让这一行画在最上层、可被重新抓起。
      cancelMemberDrag = null;
      if (commit && dragging) moveMemberTo(row.dataset.member, to, before);
      else if (before) moveFrom(before);
      const settle = moves.get(row);
      if (settle)
        settle.finished
          .catch(() => {})
          .finally(() => {
            if (moves.get(row) === settle) delete row.dataset.settling;
          });
      else delete row.dataset.settling;
    }
    cancelMemberDrag = () => finish(false);
    grip.addEventListener(
      'pointermove',
      move => {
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
      },
      options
    );
    grip.addEventListener(
      'pointerup',
      up => {
        if (up.pointerId !== pointerId) return;
        if (dragging) {
          y = up.clientY;
          preview();
        }
        finish(true); // 松手一律按画面上的落点提交；取消只来自 Esc、pointercancel 等原有途径。
      },
      options
    );
    for (const type of ['pointercancel', 'lostpointercapture'])
      grip.addEventListener(
        type,
        end => {
          if (end.pointerId === pointerId) finish(false);
        },
        options
      );
    window.addEventListener(
      'keydown',
      key => {
        if (key.key !== 'Escape') return;
        takeKey(key, { immediate: true });
        finish(false);
      },
      { ...options, capture: true }
    );
    for (const type of ['blur', 'resize', 'pagehide']) window.addEventListener(type, cancelMemberDrag, options);
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) finish(false);
      },
      options
    );
  });
}
export function removeMember(id) {
  const members = chart().members,
    index = E.memberIndex(members, id);
  if (index < 0 || !confirm(t('editor.members.confirmRemove', { name: members[index].name }))) return;
  if ($('rename-dialog').open) $('rename-dialog').close();
  cancelWordTap(null);
  state.ed.removeMember(id);
  changed();
  const next = chart().members[Math.min(index, chart().members.length - 1)];
  (next ? memberControl(next.id, 'name') : $('member-name')).focus();
}
function memberRow({ id, name, color }, phone, selected) {
  const fullName = G.fullNameFor(name),
    title = fullName
      ? phone
        ? 'editor.members.selectNamedPhone'
        : 'editor.members.selectNamedDesktop'
      : phone
        ? 'editor.members.selectPhone'
        : 'editor.members.selectDesktop';
  const button = (control, props, text) => h('button', { dataset: { control }, ...props }, text);
  const grip = button(
    'grip',
    {
      class: 'member-grip',
      'aria-describedby': 'member-order-help',
      'aria-keyshortcuts': 'ArrowUp ArrowDown Home End',
      'aria-haspopup': 'dialog',
      title: t(phone ? 'editor.members.movePhoneTitle' : 'editor.members.moveDesktopTitle'),
    },
    h('span', { 'aria-hidden': 'true' })
  );
  const picker = h('input', {
    type: 'color',
    value: color.toLowerCase(),
    dataset: { control: 'color' },
    'aria-label': t('editor.members.namedColor', { name }),
    title: t('editor.members.changeColor'),
    onchange: e => changeMembers([{ id, color: e.target.value.toUpperCase() }]),
  });
  const pick = button(
    'name',
    {
      class: 'name',
      'aria-pressed': selected,
      title: t(title, { fullName }),
      onclick() {
        pickMember(state.member === id ? null : id);
        saveMemberChoice();
      },
    },
    h('span', {}, name)
  );
  const edit = button(
    'edit',
    {
      class: 'member-edit',
      'aria-haspopup': 'dialog',
      onclick: () => openRename(id),
      'aria-label': t(phone ? 'editor.members.namedActions' : 'editor.members.renameMember', { name }),
      title: t(phone ? 'editor.members.actions' : 'editor.members.renameTitle'),
    },
    phone ? '⋯' : t('editor.members.rename')
  );
  const style = { '--member': color },
    key = phone ? null : h('span', { class: 'key' });
  const row = h(
    'li',
    { dataset: { member: id }, 'aria-current': selected },
    grip,
    phone ? h('label', { class: 'member-color', style }, picker) : h('span', { class: 'swatch', style }),
    pick,
    key,
    edit,
    !phone && picker,
    !phone &&
      button('remove', { 'aria-label': t('editor.members.remove', { name }), onclick: () => removeMember(id) }, '×')
  );
  return { row, grip, key };
}
const memberPresentation = new WeakMap(); // Keep the same controls and focus through a reorder. Only the position and digit change.
export function renderMembers(list = $('members')) {
  if (list === $('members')) cancelMemberDrag?.();
  syncGroupPreset();
  renderCallNameOffer();
  markCurrentStick();
  const focused = document.activeElement,
    focusedId = list.contains(focused) && focused.closest('li')?.dataset.member;
  const existing = new Map(Array.from(list.children, row => [row.dataset.member, row])),
    { members } = chart(),
    phone = !!root.dataset.phone;
  members.forEach((member, i) => {
    const { id, name, color } = member,
      selected = String(state.member === id),
      old = existing.get(id),
      saved = memberPresentation.get(old);
    existing.delete(id);
    const signature = JSON.stringify([t.locale, phone, name, color, selected]);
    const view = saved?.signature === signature ? saved : memberRow(member, phone, selected);
    if (old && old !== view.row) old.remove();
    if (i !== view.index || members.length !== view.count) {
      view.grip.disabled = members.length === 1;
      view.grip.setAttribute('aria-label', t('editor.members.move', { position: E.memberPositionAt(members, i) }));
      if (view.key) setText(view.key, E.memberHint(i) || 'P');
      memberPresentation.set(view.row, Object.assign(view, { signature, index: i, count: members.length }));
    }
    if (view.row !== list.children[i]) list.insertBefore(view.row, list.children[i] || null);
  });
  for (const row of existing.values()) row.remove();
  if (focusedId && focused.dataset.control)
    memberControl(focusedId, focused.dataset.control)?.focus({ preventScroll: true });
}
/** Members still under a full name, or both forms of a call name, that the built-in lists can rename. */
function renderCallNameOffer() {
  const updates = G.callNameUpdates(chart(), savedCallNameScript());
  $('callnames-offer').hidden = !updates.length;
  if (updates.length)
    $('callnames-offer-text').textContent = t('editor.members.callNamesOffer', { count: updates.length });
}
const renameTarget = id => chart().members.find(m => m.id === id),
  nameTaken = (id, name) => chart().members.some(m => m.id !== id && m.name === name);
/** Suggestions and typed names both exclude other members' names. A change takes one undo step. */
export function renameMember(id, typed) {
  const member = renameTarget(id);
  if (!member) return false;
  const name = cheer.trimmed(typed);
  if (cheer.isBlank(name) || cheer.hasNewline(name)) {
    $('rename-result').textContent = t('editor.rename.required');
    return false;
  }
  if (cheer.length(name) > 32) {
    $('rename-result').textContent = t('editor.rename.tooLong');
    return false;
  }
  if (nameTaken(id, name)) {
    $('rename-result').textContent = t('editor.rename.duplicate', { name });
    return false;
  }
  $('rename-dialog').close('done');
  if (name === member.name) return false;
  cancelWordTap(null);
  changeMembers([{ id, name }]);
  notify.brief('editor.status.member.renamed', { name });
  memberControl(id, 'edit')?.focus();
  return true;
}
/** 改名: a small dialog; a built-in member's call name (each form) is one press away, any name can be typed. */
function openRename(id) {
  const member = renameTarget(id);
  if (!member) return;
  const calls = G.callNamesFor(member.name),
    choices = calls?.choices.filter(name => name !== member.name && !nameTaken(id, name)) ?? [];
  $('rename-title').textContent = t(root.dataset.phone ? 'editor.rename.phoneTitle' : 'editor.rename.desktopTitle', {
    name: member.name,
  });
  $('member-remove').hidden = !root.dataset.phone;
  $('rename-calls').hidden = !choices.length;
  $('rename-calls-note').textContent =
    calls && calls.fullName !== member.name
      ? t('editor.rename.namedCalls', { fullName: calls.fullName })
      : t('editor.rename.calls');
  clear($('rename-choices')).append(
    ...choices.map(name => h('button', { onclick: () => renameMember(id, name) }, name))
  );
  $('rename-label').textContent = t(choices.length ? 'editor.rename.customName' : 'editor.rename.newName');
  $('rename-name').value = member.name;
  $('rename-result').textContent = '';
  $('rename-dialog').dataset.member = id;
  $('rename-dialog').showModal();
  const first = $('rename-choices').querySelector('button');
  if (first) first.focus();
  else focusField($('rename-name'), { select: true });
}
/** 换成现场喊法…: every member the built-in lists can rename, in one step; two forms wait for the user's pick. */
// 内置喊法是平假名，MIX 库多用片假名；对话框里选写法（默认片假名），记在本机。
const callNameScript = () =>
  document.querySelector('input[name="callname-script"]:checked')?.value || savedCallNameScript();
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
  const list = clear($('callnames-list'));
  for (const update of updates) {
    const shown =
      update.name === update.fullName
        ? update.name
        : t('editor.callNames.withFullName', { name: update.name, fullName: update.fullName });
    const { choices } = update,
      was = kept?.get(update.id);
    if (choices.length === 1) {
      list.append(
        h(
          'label',
          { class: 'check' },
          h('input', {
            type: 'checkbox',
            checked: was === undefined ? true : was,
            dataset: { member: update.id, name: choices[0] },
          }),
          h(
            'span',
            {},
            shown,
            h('span', { class: 'arrow', 'aria-hidden': 'true' }, ' → '),
            h('span', { class: 'visually-hidden' }, t('editor.callNames.changeTo')),
            h('span', { class: 'callname-result' }, choices[0])
          )
        )
      );
    } else {
      const group = 'callname-' + update.id;
      list.append(
        h(
          'fieldset',
          { class: 'ed-choice' },
          h('legend', {}, shown),
          ...choices.map((name, at) =>
            h(
              'label',
              { class: 'ph-pill' },
              h('input', {
                type: 'radio',
                name: group,
                value: name,
                checked: was === at,
                dataset: { member: update.id, name, form: String(at) },
              }),
              ' ',
              name,
              phoneCheck()
            )
          ),
          h(
            'label',
            { class: 'ph-pill' },
            h('input', { type: 'radio', name: group, value: '', checked: !(typeof was === 'number' && was >= 0) }),
            t('editor.callNames.keep'),
            phoneCheck()
          )
        )
      );
    }
  }
  countCallNames();
}
/** A new script keeps what was picked: the same members checked, the same form chosen. */
export function changeCallNameScript() {
  const script = callNameScript(),
    kept = new Map(),
    focused = document.activeElement;
  storage.set(CALLNAME_SCRIPT_KEY, script);
  for (const input of $('callnames-list').querySelectorAll('input[type=checkbox], input[type=radio]:checked')) {
    const { member, form } = input.dataset;
    if (member) kept.set(member, input.type === 'checkbox' ? input.checked : Number(form));
    else kept.set(input.name.replace(/^callname-/, ''), -1);
  }
  renderCallNameList(G.callNameUpdates(chart(), script), kept);
  renderCallNameOffer();
  if (focused?.name === 'callname-script') focused.focus();
}
// Keep native label and keyboard handling. Equal phone icon slots keep each pill's text still when checked.
export function phoneCheck() {
  return h('span', { class: 'ph-check', 'aria-hidden': 'true' });
}
/** The confirm button says how many will be renamed, and waits while none is picked. */
export function countCallNames() {
  const count = $('callnames-list').querySelectorAll('input[data-member]:checked').length;
  Object.assign($('callnames-apply'), {
    textContent: count ? t('editor.callNames.applyCount', { count }) : t('editor.callNames.apply'),
    disabled: !count,
  });
}
export function applyCallNames() {
  const picks = [...$('callnames-list').querySelectorAll('input[data-member]:checked')].map(input => ({
    id: input.dataset.member,
    name: input.dataset.name,
  }));
  $('callnames-dialog').close('done');
  // Checked again against the chart as it is now: a name another member has is left alone.
  const script = callNameScript(),
    allowed = new Map(G.callNameUpdates(chart(), script).map(update => [update.id, update.choices]));
  const renames = picks.filter(pick => (allowed.get(pick.id) || []).includes(pick.name));
  if (!renames.length) return notify.action('editor.status.member.noRenames');
  cancelWordTap(null);
  changeMembers(renames);
  notify.brief('editor.status.member.callNamesApplied', { count: renames.length });
  ($('callnames-offer').hidden ? $('group-add') : $('callnames-open')).focus();
}
/** The artist MIX for the song being edited (lib/mixes.js), song-specific ones first; remembered per title and artist. */
let matchedMixes;
export function artistEntries() {
  const song = chart().song;
  if (needsRender(artistEntries, song.title, song.artist, state.artistMixes, state.artistMixes?.length))
    matchedMixes = MX.artistEntries(state.artistMixes, song);
  return matchedMixes;
}
export function renderLibrary(list = $('mix-library')) {
  // Preserve focus on MIX insertion.
  const artist = state.ed ? artistEntries() : [],
    entries = state.library && S.libraryEntries(state.library);
  const artistName = state.ed ? cheer.trimmed(chart().song.artist || '') : '';
  $('mix-contribute').href =
    '/editor/mix/?type=artist' + (artistName ? '&artist=' + encodeURIComponent(artistName) : '');
  $('mix-contribute').textContent = artistName
    ? t('editor.mix.contributeNamedArtist', { artist: artistName })
    : t('editor.mix.contributeArtist');
  if (!needsRender(renderLibrary, entries?.length, state.artistMixes?.length, ...artist.map(entry => entry.path)))
    return;
  clear(list);
  if (!state.library) {
    list.append(h('li', { class: 'meta' }, t('editor.mix.loading')));
    return;
  }
  if (!entries.length && !artist.length) {
    list.append(h('li', { class: 'meta' }, t('editor.mix.loadFailed')));
    return;
  }
  const descriptions = {
    general: [
      'editor.mix.generalSingle',
      'editor.mix.generalRange',
      'editor.mix.generalSingleNamed',
      'editor.mix.generalRangeNamed',
    ],
    song: ['editor.mix.songSingle', 'editor.mix.songRange', 'editor.mix.songSingleNamed', 'editor.mix.songRangeNamed'],
    artist: [
      'editor.mix.artistSingle',
      'editor.mix.artistRange',
      'editor.mix.artistSingleNamed',
      'editor.mix.artistRangeNamed',
    ],
  };
  const item = entry => {
    const [min, count] = entry.bars,
      scope = entry.scope === 'artist' ? (entry.match === 'song' ? 'song' : 'artist') : 'general';
    const [single, range, singleNamed, rangeNamed] = descriptions[scope],
      named = entry.text.includes('{name}');
    const description = min === count ? (named ? singleNamed : single) : named ? rangeNamed : range;
    return h(
      'li',
      {},
      h(
        'button',
        { class: 'ph-list-action mix-insert', onclick: () => insertMix(entry), title: entry.text },
        h('span', { class: 'mix-name', lang: entry.scope === 'artist' ? undefined : 'ja' }, entry.name),
        h(
          'span',
          { class: 'mix-meta' },
          t(description, { kind: t(entry.kind === 'call' ? 'editor.kind.call' : 'editor.kind.mix'), min, count })
        )
      )
    );
  };
  if (artist.length) {
    list.append(
      h(
        'li',
        { class: 'mix-group' },
        t('editor.mix.artistGroup', {
          artists: [...new Set(artist.map(entry => entry.artist))].join(t('common.list.separator')),
        })
      )
    );
    for (const entry of artist) list.append(item(entry));
    list.append(h('li', { class: 'mix-group' }, t('editor.mix.general')));
  }
  for (const entry of entries) list.append(item(entry));
}
function insertMix(entry) {
  if (!transport.ready) return notify.action('editor.status.mix.needDuration');
  const member = state.member || (entry.text.includes('{name}') && chart().members[0] ? chart().members[0].id : null);
  const index = state.ed.insertMix(entry, position(), state.grid, member, { spans: spans() });
  if (index === null) return notify.action('editor.status.mix.noRoomAtPosition');
  const event = selectFresh(index);
  notify.brief(state.grid ? 'editor.status.mix.insertedOnBeat' : 'editor.status.mix.inserted', {
    name: entry.name,
    start: formatTime(playbackTime(event.start)),
  });
  changed();
}
export function refreshStickWords() {
  for (const { id, label, hint } of recordingKeys().keys) {
    const wired = wiredSticks.get(id);
    if (!wired) continue;
    const { button, stick } = wired;
    stick.label = button.title = label;
    setText(button.firstChild, label);
    button.setAttribute('aria-label', stickAriaLabel({ label, hint }));
  }
}
const stickAriaLabel = stick =>
  t(!root.dataset.phone && stick.hint ? 'editor.sticks.holdWithKey' : 'editor.sticks.hold', {
    label: stick.label,
    key: stick.hint,
  });
export function renderSticks(force = false) {
  if (force) displayedMembers = null;
  if (state.held.size || E.same(displayedMembers, chart().members)) return;
  displayedMembers = chart().members;
  wiredSticks.clear();
  const members = clear($('member-sticks')),
    kinds = clear($('kind-sticks'));
  for (const entry of recordingKeys().keys) {
    const stick = { ...entry }; // The button can be relabelled while a keyboard recording is held.
    // 成员键保留整块应援色，方便看视频时用余光找人。对白色和黑色的对比度乘积为 21； 在两者交点 √21 切换文字颜色，手机端用对应的纯黑或纯白。
    const ink = stick.color ? (E.contrastOnBlack(stick.color) >= Math.sqrt(21) ? 'dark' : 'light') : undefined;
    const button = h(
      'button',
      {
        class: 'stick',
        dataset: ink ? { stick: stick.id, ink } : { stick: stick.id },
        style: stick.color ? { '--member': stick.color } : undefined,
        title: stick.label,
        'aria-keyshortcuts': stick.hint || undefined,
        'aria-label': stickAriaLabel(stick),
      },
      h('span', {}, stick.label),
      h('span', { class: 'k' }, stick.hint)
    );
    wiredSticks.set(stick.id, { button, stick });
    wireStick(button, stick);
    (stick.key.member ? members : kinds).append(button);
  }
  markCurrentStick();
}
function wireStick(button, stick) {
  button.addEventListener('keydown', event => {
    if (event.repeat || !['Enter', 'NumpadEnter', 'Space'].includes(event.code)) return;
    takeKey(event);
    press(stick, { code: event.code });
  });
  button.addEventListener('pointerdown', event => {
    const phone = root.dataset.phone;
    if (event.button !== 0 || (phone ? root.dataset.mode === 'watch' || state.held.has(stick.id) : !event.isPrimary))
      return;
    event.preventDefault();
    const { pointerId } = event;
    button.setPointerCapture(pointerId);
    if (!phone) return press(stick);
    if (!transport.paused) return press(stick, { pointerId });
    state.held.set(stick.id, { stick, pointerId, pendingPlace: true, start: position() });
    button.classList.add('down');
  });
  for (const type of ['pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'])
    button.addEventListener(type, event => {
      const held = state.held.get(stick.id);
      if (!held) return;
      if (held.pointerId === undefined) {
        if (type !== 'pointermove' && event.isPrimary && !held.code) release(stick);
        return;
      }
      if (held.pointerId !== event.pointerId || (type === 'pointermove' && held.pendingPlace)) return;
      if (type === 'pointercancel' || type === 'lostpointercapture') return cancelHeld(held);
      const cancel = V.stickWillCancel(
        button.getBoundingClientRect(),
        event.clientX,
        event.clientY,
        held.pendingPlace,
        button.classList.contains('cancelling')
      );
      if (type === 'pointermove') button.classList.toggle('cancelling', cancel);
      else if (!cancel) release(stick);
      else cancelHeld(held);
    });
}
function cancelHeld(held) {
  unhold(held);
  if (!held.pendingPlace) {
    const selection = { member: state.member, currentMember: state.ed.currentMember, id: memberSelectionId };
    const plan = V.resumeSticks(state.held.values(), held, selection);
    if (plan.successor) plan.successor.previousSelection = held.previousSelection;
    state.ed.cancelRecordings(plan.recordings.map(hold => hold.stick.key));
    if (!state.ed.selectMember(plan.selection.currentMember)) state.ed.selectMember(chart().members[0]?.id);
    if (plan.selection !== selection) {
      memberSelectionId = plan.selection.id;
      state.member = state.ed.hasMember(plan.selection.member) ? plan.selection.member : null;
      saveMemberChoice();
    }
    renderHeldTags(position());
  }
  if (!state.held.size) {
    renderSticks();
    markCurrentStick();
  }
  notify.brief('editor.status.recording.tapCancelled');
}
/** Makes the next or previous member current and says who, with the key that records for them. */
export function cycleMember(step) {
  if (!chart().members.length) return notify.action('editor.status.member.addFirst');
  memberSelectionId = null;
  if (state.member) state.ed.selectMember(state.member);
  state.member = state.ed.cycleMember(step);
  saveMemberChoice();
  const index = E.memberIndex(chart().members, state.member),
    hint = E.memberHint(index);
  notify.brief(
    root.dataset.phone
      ? 'editor.status.member.currentPhone'
      : hint
        ? 'editor.status.member.currentShortcut'
        : 'editor.status.member.currentDesktop',
    { name: chart().members[index].name, hint }
  );
}
