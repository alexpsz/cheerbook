'use strict';
// The chart being edited, as CheerEditor: each undoable edit replaces a deep-frozen copy and joins the undo history.
// The rules for what an edit does live in lib/suggest.js (eventEdits) and lib/editor.js; this module keeps the state.
const cheer = require('./cheer');
const { sortedEvents, roundSeconds: ms } = cheer;
const {
  MIN_EVENT_LENGTH,
  eventEdits,
  clone,
  mapChildren,
  defaultLength,
  finite,
  isString,
  validIndex,
  offsetOf,
  round,
} = require('./suggest');
const {
  DEFAULT_COMPENSATION,
  MINIMUM_HOLD,
  same,
  memberIndex,
  resolveKey,
  clampedCompensation,
  wordTaps,
} = require('./editor');
/** How many edits undo can step back through. */ const UNDO_LIMIT = 200;
const snapshots = new WeakSet();
const copied = new WeakSet(); // Lists produced by a private copy contain only data, even after a later edit to the header.
function rememberCopy(chart) {
  if (Array.isArray(chart?.events)) copied.add(chart).add(chart.events);
  return chart;
}
const packed = new WeakSet(); // Spreading an array with holes would add undefined entries to the edit history.
const copyHooks = ['constructor', 'concat', Symbol.iterator, Symbol.isConcatSpreadable];
function privateChart(chart, pending) {
  let invalid = 0,
    deferred = false; // Only mark the ancestors of a value that needs a fresh comparison.
  function own(value) {
    if (!value || typeof value !== 'object') {
      if (value === undefined || Number.isNaN(value)) invalid++;
      return value;
    }
    // A custom map or constructor can still change the rows it gets back.
    deferred ||=
      Array.isArray(value) &&
      (Object.getPrototypeOf(value) !== Array.prototype ||
        Object.hasOwn(value, 'map') ||
        Object.hasOwn(value, 'constructor'));
    if (deferred) return clone(value);
    const before = invalid,
      out = mapChildren(value, own);
    if (deferred) return out;
    if (invalid !== before) copyRequired.add(out);
    if (pending) pending.push(out);
    else snapshots.add(Object.freeze(out));
    return out;
  }
  const copy = own(chart),
    rows = copy?.events;
  if (
    Array.isArray(rows) &&
    Object.getPrototypeOf(rows) === Array.prototype &&
    !copyHooks.some(key => Object.hasOwn(rows, key))
  ) {
    for (let i = 0; i < rows.length; i++) if (!Object.hasOwn(rows, i)) return copy;
    packed.add(rows);
  }
  return copy;
}
function copyRows(rows, sort = false) {
  const dense = packed.has(rows),
    copy = sort ? sortedEvents(rows) : dense ? [...rows] : rows.concat();
  if (dense) packed.add(copy);
  if (copied.has(rows) && (!sort || !copyRequired.has(rows))) copied.add(copy);
  return copy;
}
const copyHeader = (chart, events) => Object.assign(clone({ ...chart, events: null }), { events });
const copyRequired = new WeakSet(); // Rows with undefined fields or NaN need clone()'s normalisation or a fresh equality check.
const needsCopy = value => value === undefined || Number.isNaN(value) || copyRequired.has(value);
function deepFreeze(value) {
  if (!value || typeof value !== 'object' || snapshots.has(value)) return value;
  if (Object.isFrozen(value)) value = clone(value); // External frozen objects can have mutable children. Copy before sharing.
  snapshots.add(value);
  try {
    for (const key of Object.keys(value)) {
      const child = value[key],
        frozen = deepFreeze(child);
      if (child !== frozen) value[key] = frozen;
      if (needsCopy(frozen)) copyRequired.add(value);
    }
    return Object.freeze(value);
  } catch (error) {
    snapshots.delete(value);
    throw error;
  }
}
class CheerEditor {
  // Hold a member key (index or ID) for parts, M/C/N for MIX, calls or notes. Only undoable edits replace the frozen chart.
  #chart;
  #baseline;
  #undo = [];
  #redo = [];
  #lastCoalescing = null;
  #recordings = new Map();
  #currentMember = null;

  constructor(chart, { compensation = DEFAULT_COMPENSATION } = {}) {
    // Own the chart. Clamp compensation only on construction.
    this.#useChart(rememberCopy(deepFreeze(privateChart(chart))));
    this.#baseline = this.#chart;
    this.compensation = clampedCompensation(compensation);
  }
  #useChart(chart) {
    // Undo, redo and replacing a chart can also remove the singer for the next recording.
    const rosterChanged = this.#chart?.members !== chart.members;
    this.#chart = chart;
    if (!rosterChanged) return;
    if (this.#recordings.size) this.#remapHolds();
    if (!this.hasMember(this.#currentMember)) this.#currentMember = this.#members[0]?.id ?? null;
  }
  get chart() {
    return this.#chart;
  }
  /** The member id a MIX recorded with M names, and a library MIX's name slot: the last digit pressed. */
  get currentMember() {
    return this.#currentMember;
  }
  get canUndo() {
    return this.#undo.length > 0;
  }
  get canRedo() {
    return this.#redo.length > 0;
  }
  get hasUnsavedChanges() {
    return !same(this.#chart, this.#baseline);
  }
  markSaved() {
    this.#baseline = this.#chart;
  }
  /** Spans being held: a Map from 'mix' | 'call' | 'note' | 'member:<index>' to their start (file time). */
  get recordings() {
    return new Map(Array.from(this.#recordings, ([key, hold]) => [key, hold.start]));
  }
  get #members() {
    return this.#chart.members || [];
  }
  /** File time includes the chart offset and compensates for reaction time. */
  fileTime(position) {
    return Math.max(0, (finite(position) ? position : 0) + offsetOf(this.#chart) - this.compensation);
  }
  /** Discard all on blur. On touch cancellation keep the other start times, even if calibration or member order changed. */
  cancelRecordings(keep = []) {
    this.#remapHolds(new Set(keep.map(key => resolveKey(key, this.#members)?.id)));
  }
  #remapHolds(slots) {
    const previous = this.#recordings;
    this.#recordings = new Map();
    for (const [id, hold] of previous) {
      if (id === 'current' && !this.hasMember(hold.member)) continue;
      if (slots) hold.target = hold.member; // Cancelling other fingers explicitly retains the singer, even across a reorder.
      const slot = id.startsWith('member:') ? resolveKey({ member: hold.target }, this.#members)?.id : id;
      if (slot && (!slots || slots.has(slot))) this.#recordings.set(slot, hold);
    }
  }
  /** Reject repeats. A member key selects the singer on key-down. */ press(key, position) {
    const resolved = resolveKey(key, this.#members);
    if (!resolved || this.#recordings.has(resolved.id) || (key === 'current' && this.#currentMember === null))
      return false;
    if (resolved.index !== undefined) this.#currentMember = this.#members[resolved.index].id;
    this.#recordings.set(resolved.id, {
      start: this.fileTime(position),
      member: this.#currentMember,
      target: resolved.target,
    });
    return true;
  }
  /** A brief tap uses the default duration. P remembers its singer, a digit resolves again on release. */ release(
    key,
    position
  ) {
    const resolved = resolveKey(key, this.#members),
      hold = this.#recordings.get(resolved?.id);
    if (!hold) return null;
    this.#recordings.delete(resolved.id);
    const { kind } = resolved,
      { start, member } = hold,
      up = this.fileTime(position);
    const end = Math.min(up - start >= MINIMUM_HOLD ? up : start + defaultLength(kind), this.#chart.song.duration + 5);
    if (!(end > start)) return null;
    const event = { start, end, kind };
    if (kind === 'part') event.members = [key === 'current' ? member : this.#members[resolved.index].id];
    else if (kind === 'mix' && this.#currentMember !== null) event.members = [this.#currentMember];
    return this.#append(event);
  }
  /** Place at playback positions without compensation. Allow for rounding after adding an offset to a 50 ms span. */
  place(kind, start, end, { member = null, echo = false } = {}) {
    if (!cheer.KINDS.includes(kind) || !finite(start)) return null;
    const offset = offsetOf(this.#chart);
    start = Math.max(0, start + offset);
    const boundary = start + MIN_EVENT_LENGTH,
      minimum = boundary - Number.EPSILON * Math.max(1, boundary);
    end = finite(end) ? Math.max(0, end + offset) : null;
    if (end === null || end < minimum) end = start + defaultLength(kind);
    end = Math.min(end, this.#chart.song.duration + 5);
    if (!(end >= minimum)) return null;
    const event = { start, end, kind };
    if ((kind === 'part' || kind === 'mix') && this.hasMember(member)) event.members = [member];
    else if (kind === 'part') return null;
    if (kind === 'call' && echo === true) event.echo = true;
    return this.#append(event);
  }
  /** Structural edits keep every existing row frozen. Only a new row needs to be owned. */ #splice(
    index,
    count,
    items,
    coalescing
  ) {
    const chart = this.#chart,
      events = copyRows(chart.events);
    events.splice(index, count, ...items.map(deepFreeze));
    if (copyRequired.has(this.#chart.events) || items.some(needsCopy)) copyRequired.add(events);
    snapshots.add(Object.freeze(events));
    const next = { ...this.#chart, events };
    if (chart !== this.#chart || !copied.has(chart)) return this.#commit(next, coalescing);
    copied.add(next);
    const replacing = count === 1 && items.length === 1 && validIndex(chart.events, index);
    return this.#commit(next, coalescing, replacing ? index : null);
  }
  #append(event) {
    this.#splice(this.#chart.events.length, 0, [event]);
    return this.#chart.events.length - 1;
  }
  /** Changes to the same named field coalesce. Own any external chart returned by the callback. */ edit(
    change,
    coalescing = null
  ) {
    const draft = clone(this.#chart),
      returned = change(draft);
    return returned === undefined ? this.#commit(draft, coalescing) : this.#apply(returned, coalescing);
  }
  /** A form only changes the header. Leave the timeline frozen, including through undo and redo. */ editMetadata(
    change,
    coalescing = null
  ) {
    const { events } = this.#chart,
      draft = Array.isArray(events) && !copyRequired.has(events) ? copyHeader(this.#chart, events) : clone(this.#chart);
    change(draft);
    return this.#commit(draft, coalescing);
  }
  /** Internally built edits reuse the frozen parts of the previous chart in the undo history. */
  #commit(next, coalescing = null, row = null, pending = null) {
    const before = this.#chart;
    const local = row !== null && copied.has(before) && !copyRequired.has(before); // External data may change mid-copy. Owned edits touch one row.
    if (local ? same(next.events[row], before.events[row]) : same(next, before)) return false;
    if (pending) for (const part of pending) snapshots.add(Object.freeze(part));
    const snapshot = deepFreeze(next);
    if (coalescing === null || coalescing !== this.#lastCoalescing) {
      this.#undo.push(this.#chart);
      if (this.#undo.length > UNDO_LIMIT) this.#undo.shift();
    }
    this.#lastCoalescing = coalescing;
    this.#redo = [];
    this.#useChart(snapshot);
    return true;
  }
  /** As with edit(), take a private copy of the caller's chart or event. */
  apply(chart, coalescing = null) {
    return chart !== undefined && this.#apply(chart, coalescing);
  }
  #apply(chart, coalescing) {
    // Even an ordinary-looking array can supply its own copy through a proxy. A rejected edit must leave that copy writable.
    const pending = [],
      next = privateChart(chart, pending),
      changed = this.#commit(next, coalescing, null, pending);
    if (changed && !copyRequired.has(next)) rememberCopy(next);
    return changed;
  }
  removeEvent(index) {
    return validIndex(this.#chart.events, index) && this.#splice(index, 1, []);
  }
  replaceEvent(index, event, coalescing = null) {
    return validIndex(this.#chart.events, index) && this.#splice(index, 1, [clone(event)], coalescing);
  }
  addMember(name, color) {
    return this.addMembers([{ name, color }])[0];
  }
  /** Allocate unused ids in one undo step. Select the first addition if nobody is selected. */ addMembers(list) {
    const added = [],
      taken = new Set(this.#members.map(member => member.id));
    let number = this.#members.length + 1;
    for (const { name, color } of list) {
      while (taken.has('m' + number)) number++;
      added.push({ id: 'm' + number++, name, color });
    }
    if (!added.length) return [];
    this.#commit({ ...this.#chart, members: [...this.#members, ...added] });
    return added.map(member => member.id);
  }
  /** Remove the singer and any part left without one, keeping unrelated rows intact. */ removeMember(id) {
    return this.#editEvents(chart => {
      chart.members = (chart.members || []).filter(member => member.id !== id);
      chart.events = chart.events.flatMap(event => {
        if (!Array.isArray(event.members)) return event.kind === 'part' && event.members === undefined ? [] : [event];
        const members = event.members.filter(member => member !== id);
        if (members.length) return [members.length === event.members.length ? event : { ...event, members }];
        const { members: removed, ...rest } = event;
        return event.kind === 'part' ? [] : [rest];
      });
    });
  }
  hasMember(id) {
    return memberIndex(this.#members, id) !== -1;
  }
  /** Makes a member current (what P records for, and the name a MIX takes); false for no such member. */
  selectMember(id) {
    if (!this.hasMember(id)) return false;
    this.#currentMember = id;
    return true;
  }
  /** Makes the next (`step` 1) or previous (−1) member current, wrapping round; returns its id or null. */ cycleMember(
    step
  ) {
    const members = this.#members;
    if (!members.length) return null;
    const at = memberIndex(members, this.#currentMember),
      next = step < 0 ? Math.max(at, 0) - 1 : (at + 1) % members.length;
    this.#currentMember = members.at(next).id;
    return this.#currentMember;
  }
  /** Commit a whole drag in one undo step. A held recording still refers to its original index. */ moveMemberTo(
    id,
    to
  ) {
    const from = memberIndex(this.#members, id);
    if (from < 0 || !validIndex(this.#members, to) || from === to || this.#recordings.size) return false;
    const ordered = this.#members.concat();
    ordered.splice(to, 0, ordered.splice(from, 1)[0]);
    return this.#commit({ ...this.#chart, members: ordered });
  }
  sortEvents() {
    const chart = this.#chart,
      next = { ...chart, events: copyRows(this.#chart.events, true) };
    return this.#commit(
      chart === this.#chart && copied.has(chart) && !copyRequired.has(chart) ? rememberCopy(next) : next
    );
  }
  /** Move one saved edit between the two histories and end the coalescing run. */ #restore(from, to) {
    if (!from.length) return false;
    to.push(this.#chart);
    this.#useChart(from.pop());
    this.#lastCoalescing = null;
    return true;
  }
  undo() {
    return this.#restore(this.#undo, this.#redo);
  }
  redo() {
    return this.#restore(this.#redo, this.#undo);
  }
  /** Convert playback taps back to file times, preserving text and members. Ignore unusable presses. */
  applyWordTaps(index, presses, grid, spanList = []) {
    if (!validIndex(this.#chart.events, index)) return null;
    const event = this.#chart.events[index],
      { text } = event;
    if (!isString(text)) return null;
    const first = presses.length ? presses[0] - this.compensation : 0,
      nextLine = spanList.find(span => span.start > first + 0.05)?.start ?? null;
    const result = wordTaps(presses, cheer.wordCount(text), this.compensation, grid, nextLine);
    if (!result) return null;
    const offset = offsetOf(this.#chart);
    this.replaceEvent(index, {
      ...event,
      start: Math.max(0, result.start + offset),
      end: result.end + offset,
      steps: result.steps,
      tapped: true,
    });
    return result;
  }
  /** A header change or a splice can leave the entire event list safe to reuse. */ #editEvents(
    change,
    args = [],
    singleRow = false
  ) {
    const chart = this.#chart,
      own = copied.has(chart),
      field = !own && Object.getOwnPropertyDescriptor(chart, 'events');
    const before = own ? chart.events : field?.enumerable && field.value,
      shared = Array.isArray(before) && copied.has(before);
    const next = own
      ? { ...chart, events: copyRows(before) }
      : shared
        ? copyHeader(chart, copyRows(before))
        : clone(chart);
    const index = change(next, ...args);
    if (index === null) return null;
    // New rows might include the caller's input. Only appended rows need a private copy.
    const rows = next.events,
      clean = shared && !copyRequired.has(before),
      rowIndex = singleRow && clean && validIndex(rows, args[0]) ? args[0] : null;
    if (Array.isArray(rows)) {
      const freezeRow = (row, i) => {
        if (row !== chart.events[i]) rows[i] = deepFreeze(i < chart.events.length ? row : clone(row));
        else if (clean) return;
        if (needsCopy(rows[i])) copyRequired.add(rows);
      };
      if (rowIndex !== null) freezeRow(rows[rowIndex], rowIndex);
      else if (!singleRow || !clean) rows.forEach(freezeRow);
      snapshots.add(Object.freeze(rows));
    }
    const changed = this.#commit(rememberCopy(next), null, chart === this.#chart ? rowIndex : null);
    return index === undefined ? changed : index;
  }
  /** Add prepared events as one undo step, returning the last new index or null for an empty list. */
  appendEvents(events) {
    return events.length ? this.#editEvents(next => next.events.push(...events) - 1) : null;
  }
  fitToLyricGap(index, spans, grid, options = {}) {
    return this.#editEvents(eventEdits.fitToLyricGap, [index, spans, grid, options]);
  }
  fitAllMixToLyricGaps(spans, grid) {
    return this.#editEvents(eventEdits.fitAllMixToLyricGaps, [spans, grid]);
  }
  shift(index, delta = {}) {
    return this.#editEvents(eventEdits.shift, [index, delta], true);
  }
  insertMix(...args) {
    return this.#editEvents(eventEdits.insertMix, args);
  }
  acceptSuggestion(...args) {
    return this.#editEvents(eventEdits.acceptSuggestion, args);
  }
  redistributeSteps(...args) {
    return this.#editEvents(eventEdits.redistributeSteps, args, true);
  }
}
module.exports = { UNDO_LIMIT, CheerEditor };
