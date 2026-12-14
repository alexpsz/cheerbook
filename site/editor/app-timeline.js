// The timeline, the editor for one cheer, suggestions and the issues panel.
import lib from '/editor/lib.js';
import {
  editText,
  lyricLines,
  lyricIndex,
  chart,
  playbackTime,
  duration,
  root,
  S,
  state,
  $,
  t,
  cueFill,
  E,
  transport,
  V,
  seek,
  frame,
  W,
  cheer,
  N,
  spans,
  M,
  L,
  cheerLang,
  songLang,
  selectFresh,
} from '/editor/app.js';
import { h, clear, formatTime, setText } from '/editor/dom.js';
import { motionOptions, positions, moveFrom } from '/editor/app-motion.js';
import { inkText } from '/editor/app-ink.js';
import { notify } from '/editor/app-status.js';
import { syncPhoneMaking, showTab, phoneSeg, revealSelectedTab } from '/editor/app-phone.js';
import { lyricsBox, follow, noteManualScroll } from '/editor/app-lyrics.js';
import { cancelWordTap, syncWordTapButton, startWordTap } from '/editor/app-wordtap.js';
import {
  rowActions,
  memberPalette,
  memberNames,
  describe,
  defaultNote,
  phoneCheck,
  quickNotes,
  artistEntries,
} from '/editor/app-members.js';
import { changed } from '/editor/app-drafts.js';
/** A phone opening an empty draft: two ways in, "去社区找一份" and "开始制作", instead of the whole editor. */
export function showPhoneEmpty(on) {
  $('phone-empty').hidden = !on;
  if (on) root.dataset.empty = 'phone';
  else delete root.dataset.empty;
  if (root.dataset.phone) syncPhoneMaking();
}
const actionGroup = row =>
  h('div', { class: 'row-actions', role: 'group', 'aria-label': t('editor.timeline.addHere') }, rowActions(row));
const groupMoves = new WeakMap(); // Drop layout and focus immediately. Keep the node so the fade can reverse.
function setRowActions(button, row, open) {
  const body = button.closest('.row').querySelector('.body');
  let group = body.querySelector('.row-actions');
  const fresh = !group;
  if (fresh) {
    if (!open) return;
    group = actionGroup(row);
    body.append(group);
  }
  const style = getComputedStyle(group),
    from = fresh ? { opacity: 0, transform: 'scale(.96)' } : { opacity: style.opacity, transform: style.transform };
  groupMoves.get(group)?.cancel();
  button.setAttribute('aria-expanded', String(open));
  const options = motionOptions();
  if (!open && (!options.duration || !group.animate)) {
    group.remove();
    return;
  }
  if (open) {
    group.inert = false;
    group.style.cssText = '';
  } else {
    const width = group.offsetWidth,
      top = group.offsetTop,
      left = group.offsetLeft;
    group.inert = true;
    Object.assign(group.style, {
      position: 'absolute',
      top: top + 'px',
      left: left + 'px',
      width: width + 'px',
      margin: '0',
    });
  }
  if (!options.duration || !group.animate) return;
  const rect = button.getBoundingClientRect(),
    parent = body.getBoundingClientRect();
  group.style.transformOrigin = `${rect.left + rect.width / 2 - parent.left - group.offsetLeft}px ${rect.top + rect.height / 2 - parent.top - group.offsetTop}px`;
  const to = open ? { opacity: 1, transform: 'scale(1)' } : { opacity: 0, transform: 'scale(.96)' },
    animation = group.animate([from, to], options);
  groupMoves.set(group, animation);
  animation.onfinish = () => {
    if (!open && group.inert && groupMoves.get(group) === animation) group.remove();
  };
}
function toggleRowActions(button, row, key) {
  const list = $('timeline'),
    box = lyricsBox(),
    keep = box.scrollTop,
    before = positions(list.children),
    previous = list.querySelector('.row-add[aria-expanded="true"]');
  const open = state.adding !== key;
  state.adding = open ? key : null;
  if (previous) setRowActions(previous, rows[Number(previous.closest('.row').dataset.row)], false);
  if (open) setRowActions(button, row, true);
  box.scrollTop = keep;
  moveFrom(before);
  (open ? button.closest('.row').querySelector('.row-actions button') : button).focus({ preventScroll: true });
}
export let rows = [],
  focusStarts = lib.lyricsview.focusStarts(rows);
export function renderTimeline(list = $('timeline')) {
  if (!state.ed) return;
  const lines = lyricLines();
  if (root.dataset.empty && (chart().events.length || lines.length)) showPhoneEmpty(false);
  const box = lyricsBox(),
    keep = box ? box.scrollTop : 0; // A rebuild after an edit keeps the list where it was; only the song moves it.
  clear(list);
  const onPage = list === $('timeline');
  cueFill.redraw(onPage);
  const watching = root.dataset.mode === 'watch',
    events = chart().events.map((event, index) => ({ event, index, at: playbackTime(event.start) }));
  const gaps = watching || !lines.length ? [] : S.gaps(state.lyrics, duration(), state.grid);
  rows = lib.timeline.timelineRows(lines, events, suggestionGhosts(), duration(), gaps);
  focusStarts = V.focusStarts(rows);
  $('timeline-empty').hidden = rows.length > 0;
  root.dataset.lyrics = lines.length ? 'timed' : 'none'; // Also decides the "没有歌词 [在线查找]" line while watching (editor.css .watch-lyrics).
  const colors = memberPalette(),
    singers = lib.timeline.lineSingers(lines, chart().events, playbackTime);
  rows.forEach((row, i) => {
    // Watch mode puts cheers under the lyric, or gives each cheer a row if there are no lyrics.
    const said = watching && (row.kind === 'event' || state.cues.below) ? E.watchCues(row.events, chart()) : [],
      cues = row.kind === 'event' ? [] : said;
    const tags = h(
      'div',
      { class: 'tags' },
      row.events.map(item => eventTag(item, colors, row.kind === 'event' ? said[0] : null, onPage)),
      row.ghosts.map(ghost => ghostTag(ghost))
    );
    const addKey = `${row.kind}:${row.start}`,
      canAdd = !watching && row.kind !== 'event' && transport.ready;
    const open = canAdd && state.adding === addKey,
      actions = open ? actionGroup(row) : null;
    const cueLine = cues.length ? cueFill.line(cues, onPage, colors) : null;
    const gap = row.kind === 'gap' ? gapLabel(row, lines.length) : null;
    const text = row.kind === 'line' ? lineText(row.line) : gap === null ? null : h('div', { class: 'text' }, gap);
    const body = h('div', { class: 'body' }, text, cueLine, tags, actions);
    const add = canAdd
      ? h(
          'button',
          {
            class: 'row-add',
            'aria-expanded': String(open),
            'aria-label': t('editor.timeline.addCheerHere'),
            title: t('editor.timeline.addHere'),
            onclick: event => {
              event.stopPropagation();
              toggleRowActions(event.currentTarget, row, addKey);
            },
          },
          '＋'
        )
      : null;
    const bars = h(
      'span',
      { class: 'singers', 'aria-hidden': 'true' },
      (singers[row.lineIndex] || [])
        .map(id => colors.get(id))
        .filter(Boolean)
        .map(color => h('i', { style: { '--member': color } }))
    );
    const rowLabel =
      row.kind === 'line'
        ? t('editor.timeline.lineLabel', { time: formatTime(row.start), text: row.line.text })
        : (gap ?? formatTime(row.start));
    const cueLabels = cues.map(cue =>
      cue.text ? t('editor.timeline.cueLabel', { kind: cue.label, text: cue.text }) : cue.label
    );
    const label = [rowLabel, ...cueLabels].join(t('editor.timeline.cueSeparator'));
    const cued = row.kind === 'gap' && watching && V.shownWhileWatching(row.kind, cues.length, state.cues.below);
    const content = h(
      watching ? 'li' : 'div',
      {
        class: `row ${row.kind}${cued ? ' cued' : ''}`,
        dataset: { row: String(i) },
        tabindex: '-1',
        'aria-label': watching ? label : null,
        onclick: event => {
          if (!event.target.closest('.tag, .row-actions, .row-add')) {
            follow.manualAt = -Infinity;
            seek(row.start);
          }
        },
      },
      h('span', { class: 'time' }, formatTime(row.start)),
      bars,
      body,
      add
    );
    list.append(watching ? content : h('li', { 'aria-label': label }, content)); // 编辑模式多一层包裹是为了让位移动画不碰歌词跟随的 transform；名称放在列表项上，读屏照旧能读到。
  });
  if (!onPage) return;
  if (box) box.scrollTop = keep;
  follow.focus = null;
  frame(true, { reposition: false });
  if (state.fresh === null) return;
  const node = list.querySelector(`[data-event="${state.fresh}"]`);
  if (node) node.classList.add('fresh');
  state.fresh = null;
}
function lineText(line) {
  return h('div', { class: 'text', lang: songLang(line.text) }, inkText(line.text));
}
// Localise gaps and suggestions by kind, confidence and times, ignoring the model's Chinese titles.
const GAP_WORDS = {
  intro: 'editor.mix.gap.intro',
  interlude: 'editor.mix.gap.interlude',
  chorusLead: 'editor.mix.gap.chorusLead',
  outro: 'editor.mix.gap.outro',
};
const CONFIDENCE_WORDS = {
  high: 'editor.mix.confidence.high',
  medium: 'editor.mix.confidence.medium',
  gapOnly: 'editor.mix.confidence.gapOnly',
};
const gapTitle = kind => (Object.hasOwn(GAP_WORDS, kind) ? t(GAP_WORDS[kind]) : String(kind));
/** A suggestion read out: its gap, span, and bars or seconds. */
function suggestionSummary(gap) {
  const params = { title: gapTitle(gap.kind), span: `${S.clock(gap.start)}–${S.clock(gap.end)}` };
  return gap.bars !== undefined
    ? t('editor.mix.summaryBars', { ...params, count: gap.bars })
    : t('editor.mix.summarySeconds', { ...params, count: Math.round(Math.max(0, gap.end - gap.start)) });
}
function gapLabel(row, count = lyricLines().length) {
  const name = gapTitle(V.gapKind(row, count));
  if (!Number.isFinite(row.start) || !Number.isFinite(row.end)) return name;
  return t('editor.timeline.gapSeconds', { name, count: Math.round(Math.max(0, row.end - row.start)) });
}
function eventTag({ event, index }, colors, cue = null, onPage = false) {
  const color = colors.get(event.members?.[0]);
  const kind =
    event.kind === 'call'
      ? t(event.echo ? 'editor.kind.echo' : 'editor.timeline.callTag')
      : E.eventLabel(event.kind, t);
  const watched =
    root.dataset.mode === 'watch' && event.kind !== 'part' && !event.echo
      ? W.watchRow(event, chart(), state.library, cue)
      : null;
  const text =
    event.kind === 'part'
      ? memberNames(event.members).join(t('editor.timeline.memberSeparator'))
      : event.echo
        ? t('editor.timeline.echoLine')
        : watched
          ? watched.text
          : describe(event);
  const name = watched?.name,
    spoken = name ? t('editor.timeline.cueLabel', { kind: name, text }) : text,
    at = formatTime(playbackTime(event.start));
  const tag = h(
    'button',
    {
      class: 'tag',
      dataset: { event: String(index), kind: event.kind },
      'aria-pressed': state.selected === index ? 'true' : 'false',
      style: color ? { '--member': color } : undefined,
      'aria-label': t('editor.timeline.eventTime', {
        kind,
        text: spoken,
        start: at,
        end: formatTime(playbackTime(event.end)),
      }),
      onclick: () => select(index),
    },
    // The words and name are the file's cheer text, in its language; who sings and the sing-along's label are not.
    h('span', { class: 'kind' }, kind),
    cueFill.say(cue, onPage) || h('span', { lang: event.kind === 'part' || event.echo ? null : cheerLang(text) }, text),
    h('span', { class: 'when' }, at),
    name ? h('span', { class: 'name', lang: cheerLang(name) }, name) : null
  );
  // Deleted where it stands, one step that "撤销" takes back; shown on hover or focus, always on touch screens.
  const remove = h(
    'button',
    {
      class: 'tag-remove',
      'aria-label': t('editor.timeline.removeEvent', { kind, text: spoken }),
      title: t('editor.timeline.removeTitle'),
      onclick: e => {
        e.stopPropagation();
        removeEventAt(index, true);
      },
    },
    '×'
  );
  return h('span', { class: 'tag-wrap' }, tag, remove);
}
export function removeEventAt(index, fromTimeline = false) {
  if (fromTimeline && !chart().events[index]) return;
  cancelWordTap(null);
  state.ed.removeEvent(index);
  state.selected = null;
  notify.brief('editor.status.event.deleted');
  changed();
  if (!fromTimeline) return;
  // Keyboard users stay on the timeline: the next cheer, else the one before.
  const next =
    document.querySelector(`.tag[data-event="${index}"]`) || document.querySelector(`.tag[data-event="${index - 1}"]`);
  if (next) next.focus();
}
// Selection and the side panel's editor for one cheer.
function showSelectedTag() {
  // Keep the tag, keyboard focus and scroll position when the timeline can stay in place.
  for (const tag of $('timeline').querySelectorAll('.tag[data-event]'))
    tag.setAttribute('aria-pressed', String(Number(tag.dataset.event) === state.selected));
  renderSelected();
}
function select(index) {
  const event = chart().events[index],
    phone = root.dataset.phone;
  if (root.dataset.mode === 'watch') {
    if (event) seek(playbackTime(event.start));
    return;
  }
  if (!phone && !event) return;
  state.selected = phone && index === state.selected ? null : index;
  if (root.dataset.phone && root.dataset.phSeg) {
    showSelectedTag();
    if (!transport.paused || state.held.size || state.selected === null) return;
    phoneSeg('selected');
    $('timeline').querySelector(`[data-event="${index}"]`)?.closest('.row')?.scrollIntoView({ block: 'nearest' });
  } else if (phone) {
    renderTimeline();
    renderSelected();
    if (state.selected !== null) showTab('selected');
  } else {
    showSelectedTag();
    if (transport.paused && !state.held.size) {
      seek(Math.max(0, playbackTime(event.start) - 1));
      showTab('selected');
    }
  }
}
export function renderSelected(box = $('selected-editor')) {
  // Rebuild and refocus on selection or shape changes. Edit in place to preserve IME input.
  const panel = $('selected-panel'),
    focused = box.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
  clear(box);
  const index = state.selected,
    currentEvent = () => chart().events[index],
    event = index === null ? null : currentEvent();
  panel.hidden = !event;
  syncWordTapButton();
  if (event?.members?.length === 1)
    state.nameOwner = { index, member: event.members[0] }; // Remember the last sole member while this cue is selected.
  else if (!event || state.nameOwner?.index !== index) state.nameOwner = null;
  if (!event) return;
  const update = (patch, typing = null) => {
    const next = { ...currentEvent(), ...patch };
    for (const key of Object.keys(next)) if (next[key] === undefined || next[key] === '') delete next[key];
    state.ed.replaceEvent(index, next, typing ? typing + ':' + index : null);
    changed({ panel: !typing });
  };
  const kindSelect = h(
    'select',
    {
      class: 'field',
      id: 'sel-kind',
      dataset: { focus: 'kind' },
      onchange: e => update(E.kindPatch(currentEvent(), e.target.value, chart().members[0], defaultNote)),
    },
    [...lib.timeline.CUE_KINDS, 'part'].map(value =>
      h(
        'option',
        { value, selected: event.kind === value },
        value === 'part' ? t('editor.selected.singingPart') : E.eventLabel(value, t)
      )
    )
  );
  // Refresh word chips, attribution and the inferred name in place to preserve typing and composition.
  const chant = cheer.isChant(event.kind),
    wordy = chant && !event.echo,
    wordBox = wordy ? h('div', { class: 'word-edit' }) : null;
  let nameInput = null;
  const renderWords = () => {
    if (!wordBox) return;
    clear(wordBox);
    const current = currentEvent(),
      words = cheer.words(current.text || '');
    if (words.length) {
      wordBox.append(
        h(
          'div',
          { class: 'word-chips', role: 'group', 'aria-label': t('editor.selected.removeWords') },
          words.map((word, i) =>
            h(
              'span',
              { class: 'word-chip' },
              word,
              words.length > 1
                ? h(
                    'button',
                    {
                      dataset: { focus: 'word:' + i },
                      'aria-label': t('editor.selected.removeWord', { word }),
                      title: t('editor.selected.removeWordTitle'),
                      onclick: () => {
                        const patch = E.removeWordPatch(currentEvent(), i, state.library);
                        if (!patch) return;
                        update(patch);
                        notify.hint('editor.status.event.wordDeleted', { word });
                        // The rebuilt panel has no button for this word any more: focus the next word's, else the text box.
                        (
                          box.querySelector(`[data-focus="word:${Math.min(i, words.length - 2)}"]`) ||
                          box.querySelector('[data-focus="text"]')
                        )?.focus();
                      },
                    },
                    '×'
                  )
                : null
            )
          )
        )
      );
    }
    const origin = E.libraryOrigin(current, state.library);
    if (!origin?.edited) return;
    wordBox.append(
      h(
        'p',
        { class: 'meta word-origin' },
        t('editor.selected.editedFrom', { name: origin.entry.name }),
        h(
          'button',
          {
            dataset: { focus: 'restore' },
            onclick: () => {
              update(E.retextPatch(currentEvent(), origin.entry.text, state.library));
              notify.hint('editor.status.event.textRestored');
            },
          },
          t('editor.selected.restoreText')
        )
      )
    );
  };
  const retyped = text => {
    if (!wordy) return update({ text }, 'text');
    update(E.retextPatch(currentEvent(), text, state.library), 'text');
    if (nameInput && document.activeElement !== nameInput) nameInput.value = currentEvent().name || '';
    renderWords();
  };
  const textField =
    event.kind === 'part'
      ? null
      : h(
          'label',
          { class: 'ed-field block' },
          h('span', {}, t(event.kind === 'mix' ? 'editor.selected.chantText' : 'editor.selected.text')),
          editText(
            h(
              'textarea',
              { class: 'field', rows: '2', dataset: { focus: 'text' }, disabled: event.kind === 'call' && event.echo },
              event.text || ''
            ),
            retyped
          )
        );
  const echo =
    event.kind === 'call'
      ? h(
          'label',
          { class: 'check' },
          h('input', {
            type: 'checkbox',
            dataset: { focus: 'echo' },
            checked: !!event.echo,
            onchange: e =>
              update(
                e.target.checked
                  ? { echo: true, text: undefined, steps: undefined, readings: undefined }
                  : { echo: undefined, text: '' }
              ),
          }),
          t('editor.selected.echoLine')
        )
      : null;
  const name = chant
    ? h(
        'label',
        { class: 'ed-field' },
        h('span', {}, t('editor.selected.name')),
        (nameInput = editText(
          h('input', { class: 'field', maxlength: '32', dataset: { focus: 'name' }, value: event.name || '' }),
          name => update({ name }, 'name')
        ))
      )
    : null;
  renderWords();
  const picks = h(
    'div',
    { class: 'member-picks', role: 'group', 'aria-label': t('editor.members.title') },
    chart().members.map(member =>
      h(
        'label',
        { class: 'ph-pill' },
        h('input', {
          type: 'checkbox',
          dataset: { focus: 'member:' + member.id },
          checked: (event.members || []).includes(member.id),
          onchange: e => {
            const set = new Set(currentEvent().members || []);
            if (e.target.checked) set.add(member.id);
            else set.delete(member.id);
            const ordered = chart()
              .members.map(m => m.id)
              .filter(id => set.has(id));
            const from = state.nameOwner?.index === index ? state.nameOwner.member : null; // Only retarget direct one-member swaps. Keep timing.
            const renamed = ordered.length === 1 ? N.retargetChange(chart(), index, from, ordered[0]) : null; // Keep timing only for equal word counts.
            update({ members: ordered.length ? ordered : undefined, ...renamed });
          },
        }),
        h('span', { class: 'swatch', 'aria-hidden': 'true', style: { '--member': member.color } }),
        member.name,
        phoneCheck()
      )
    )
  );
  const time = (field, label) => {
    // Display playback time and restore the file offset only when committing an edit.
    const whole = field === 'whole',
      controls = E.edgeSteps(state.grid).map(({ seconds, beat }) => {
        const earlier = seconds < 0,
          title = t(
            beat
              ? earlier
                ? 'editor.selected.earlierBeat'
                : 'editor.selected.laterBeat'
              : earlier
                ? 'editor.selected.earlierTenth'
                : 'editor.selected.laterTenth',
            { label }
          );
        const focus = `${field}:${beat ? 'beat' : 'tenth'}:${earlier ? '-' : '+'}`;
        return h(
          'button',
          {
            class: 'step',
            dataset: { focus },
            'aria-label': title,
            title,
            onclick: () => {
              if (state.ed.shift(index, whole ? { start: seconds, end: seconds } : { [field]: seconds })) changed();
              else notify.action('editor.status.event.cannotMove');
            },
          },
          beat ? (earlier ? '«' : '»') : earlier ? '‹' : '›'
        );
      });
    if (!whole)
      controls.splice(
        controls.length / 2,
        0,
        h('input', {
          type: 'number',
          step: '0.05',
          min: '0',
          ...(root.dataset.phone ? { inputmode: 'decimal', enterkeyhint: 'done' } : {}),
          dataset: { focus: field },
          value: String(cheer.roundSeconds(playbackTime(event[field]))),
          'aria-label': t('editor.selected.timeInSeconds', { label }),
          class: 'field time-input',
          onchange: e => {
            const value = Number(e.target.value);
            if (Number.isFinite(value)) update({ [field]: cheer.roundSeconds(value + (chart().offset || 0)) });
          },
        })
      );
    return h(
      'div',
      { class: 'nudge', role: 'group', 'aria-label': label },
      h('span', { class: 'meta' }, label),
      controls
    );
  };
  // The arrows are named only on hover and for screen readers; touch screens get this key.
  const legend = h(
    'p',
    { class: 'meta legend', 'aria-hidden': 'true' },
    t(state.grid ? 'editor.selected.nudgeLegendBeat' : 'editor.selected.nudgeLegend')
  );
  const tapped = event.tapped === true,
    lyricSpans = spans();
  function fit(movingStart) {
    if (!lyricSpans.length) return notify.action('editor.status.mix.needLyricGap');
    if (movingStart && !confirm(t('editor.selected.confirmMoveStart'))) return;
    const fitted = state.ed.fitToLyricGap(index, lyricSpans, state.grid, { movingStart });
    if (!fitted && !movingStart) return notify.action('editor.status.mix.gapUnchanged');
    if (!fitted) notify.action('editor.status.mix.noRoom');
    else if (movingStart) notify.brief('editor.status.mix.startMoved');
    else notify.brief(tapped ? 'editor.status.mix.endTrimmed' : 'editor.status.mix.gapAligned');
    changed();
  }
  const timing = wordy
    ? h(
        'div',
        { class: 'timing', role: 'group', 'aria-label': t('editor.selected.timing') },
        E.wordTappable(event)
          ? h(
              'button',
              {
                dataset: { focus: 'word-tap' },
                'aria-keyshortcuts': 'T',
                onclick: startWordTap,
                title: t(root.dataset.phone ? 'editor.wordTap.markPhoneTitle' : 'editor.wordTap.markDesktopTitle'),
              },
              t(root.dataset.phone ? 'editor.wordTap.title' : 'editor.wordTap.titleWithKey')
            )
          : null,
        h(
          'button',
          {
            dataset: { focus: 'fit' },
            title: !lyricSpans.length
              ? t('editor.selected.needLyrics')
              : t(tapped ? 'editor.selected.fitEndTitle' : 'editor.selected.fitGapTitle'),
            onclick: () => fit(false),
          },
          t(tapped ? 'editor.selected.fitEnd' : 'editor.selected.fitGap')
        ),
        tapped
          ? h('button', { dataset: { focus: 'fit-start' }, onclick: () => fit(true) }, t('editor.selected.moveStart'))
          : null,
        tapped
          ? null
          : h(
              'p',
              { class: 'meta' },
              t(E.wordTappable(event) ? 'editor.selected.wordTapTip' : 'editor.selected.wordTapNeedText')
            )
      )
    : null;
  // Moves the audience makes without shouting are notes; these are the usual ones, one click each.
  const quick =
    event.kind === 'note'
      ? h(
          'div',
          { class: 'quick-notes', role: 'group', 'aria-label': t('editor.selected.quickNotes') },
          quickNotes().map((text, i) =>
            h('button', { dataset: { focus: 'quick:' + i }, onclick: () => update({ text: quickNotes()[i] }) }, text)
          )
        )
      : null;
  box.append(
    h(
      'div',
      { class: 'selected-grid' },
      h(
        'div',
        { class: 'row2' },
        h('label', { class: 'ed-field' }, h('span', {}, t('editor.selected.kind')), kindSelect),
        name
      ),
      textField,
      wordBox,
      quick,
      echo,
      chart().members.length ? picks : h('p', { class: 'meta' }, t('editor.selected.noMembers')),
      h(
        'div',
        { class: 'times' },
        time('start', t('editor.selected.start')),
        time('end', t('editor.selected.end')),
        time('whole', t('editor.selected.whole')),
        legend
      ),
      timing,
      h(
        'div',
        { class: 'row2' },
        h(
          'button',
          { dataset: { focus: 'play' }, onclick: () => seek(playbackTime(event.start) - 1) },
          t('editor.selected.playBefore')
        ),
        chant && event.text
          ? h(
              'button',
              {
                dataset: { focus: 'steps' },
                onclick: () => {
                  state.ed.redistributeSteps(index, state.grid, spans());
                  changed();
                },
              },
              t(state.grid ? 'editor.selected.alignWords' : 'editor.selected.spaceWords')
            )
          : null,
        h('button', { class: 'danger', onclick: () => removeEventAt(index) }, t('editor.selected.remove'))
      )
    )
  );
  if (focused) {
    const again = box.querySelector(`[data-focus="${CSS.escape(focused)}"]`);
    if (again) again.focus({ preventScroll: !!root.dataset.phSeg });
  }
}
// Suggestions: dashed ghosts in the timeline; only a click adopts one.
export function computeSuggestions() {
  if (!lyricLines().length) return notify.action('editor.status.mix.needTimedLyrics');
  if (!duration()) return notify.action('editor.status.song.needDuration');
  state.suggestions = S.suggestions(state.lyrics, duration(), state.grid, chart(), state.library, {
    extra: artistEntries(),
  });
  state.dismissed.clear();
  state.choices.clear();
  const count = state.suggestions.length;
  notify.action(
    count ? (state.grid ? 'editor.status.mix.gaps' : 'editor.status.mix.gapsWithoutBeat') : 'editor.status.mix.noGaps',
    { count }
  );
  syncSuggestLabel();
  renderTimeline();
}
export function syncSuggestLabel() {
  const count = state.suggestions ? state.suggestions.length : 0;
  $('suggest').textContent = count ? t('editor.toolbar.suggestCount', { count }) : t('editor.toolbar.suggest');
}
function suggestionGhosts() {
  if (!state.suggestions) return [];
  return state.suggestions
    .filter(item => !state.dismissed.has(item.id))
    .map(item => ({ suggestion: item, at: item.gap.start }));
}
function ghostTag({ suggestion }) {
  const choice = state.choices.get(suggestion.id) || 0,
    options = suggestion.candidates || [];
  const names = options.length ? options[choice % options.length].map(entry => entry.name).join(' + ') : '';
  const { bars, start, end } = suggestion.gap,
    title = gapTitle(suggestion.gap.kind);
  const description = bars
    ? names
      ? 'editor.mix.suggestBarsNamed'
      : 'editor.mix.suggestBars'
    : names
      ? 'editor.mix.suggestSecondsNamed'
      : 'editor.mix.suggestSeconds';
  return h(
    'span',
    {
      class: 'tag ghost',
      role: 'group',
      'aria-label': t('editor.mix.suggestionLabel', { summary: suggestionSummary(suggestion.gap) }),
    },
    h('span', { class: 'kind' }, t('editor.mix.suggestion')),
    h('span', {}, t(description, { title, count: bars || Math.round(end - start), names })),
    h(
      'span',
      { class: 'when' },
      Object.hasOwn(CONFIDENCE_WORDS, suggestion.confidence) ? t(CONFIDENCE_WORDS[suggestion.confidence]) : ''
    ),
    options.length
      ? h(
          'button',
          {
            onclick: () => {
              state.ed.acceptSuggestion(suggestion, choice % options.length, state.grid, state.member, {
                spans: spans(),
              });
              state.dismissed.add(suggestion.id);
              changed();
              notify.brief('editor.status.mix.adopted', { names });
            },
          },
          t('editor.mix.accept')
        )
      : null,
    options.length > 1
      ? h(
          'button',
          {
            onclick: () => {
              state.choices.set(suggestion.id, choice + 1);
              renderTimeline();
            },
          },
          t('editor.mix.tryAnother')
        )
      : null,
    h(
      'button',
      {
        onclick: () => {
          state.dismissed.add(suggestion.id);
          renderTimeline();
        },
      },
      t('editor.mix.dismiss')
    )
  );
}
// Issues panel.
export const issueText = issue => M.issueMessage(issue, t.locale, globalThis.CB_MESSAGES?.messages || null); // Translate issues and locations.
export const firstIssues = ({ errors }) => errors.slice(0, 2).map(issueText).join(' ');
export function renderIssues(list = $('issues')) {
  clear(list);
  const errors = state.issues.filter(found => found.error).length;
  const summary = errors
    ? t('editor.issues.errors', { count: errors })
    : state.issues.length
      ? t('editor.issues.warnings', { count: state.issues.length })
      : t('editor.issues.ok');
  setText($('issues-summary'), summary);
  Object.assign($('issues-line'), { textContent: summary, title: summary });
  $('issues-bar').dataset.state = errors ? 'error' : state.issues.length ? 'warning' : 'ok';
  if (!state.issues.length) {
    list.append(h('li', { class: 'ok' }, t('editor.issues.okLine')));
    return;
  }
  for (const found of state.issues) {
    const { index, where, sentence, detail } = issueParts(found, chart()),
      parts = [
        where ? h('span', { class: 'issue-where' }, where) : null,
        h('span', { class: 'issue-what' }, sentence),
        detail ? h('span', { class: 'issue-detail' }, detail) : null,
      ];
    list.append(
      h(
        'li',
        { class: found.error ? 'error' : 'warning' },
        index === null
          ? parts
          : h(
              'button',
              { class: 'issue-row', onclick: () => openIssue(index) },
              ...parts,
              h('span', { class: 'issue-go', 'aria-hidden': 'true' }, '›')
            )
      )
    );
  }
}
/** 提示像 IDE 的报错列表那样写明位置与内容——第几条、几分几秒、哪一段、写了什么、撞上哪句歌词， 点整行跳过去。 */
const clip = (text, limit = 40) => ([...text].length > limit ? [...text].slice(0, limit).join('') + '…' : text);
export function issueParts(found, source) {
  const catalog = globalThis.CB_MESSAGES?.messages || null,
    sentence = M.issueSentence(found, t.locale, catalog),
    place = M.placeOf(found);
  const index = place?.kind === 'event' ? place.n - 1 : null,
    event = index === null ? undefined : source.events[index];
  if (!event) {
    if (found.code === 'lyricOverlap' && (found.path || '').startsWith('credits.note'))
      return {
        index: null,
        where: t('editor.issues.creditsNote'),
        sentence,
        detail: lyricHit(source.credits.note, { literal: false }),
      };
    return { index: null, where: M.placeLabel(place, t.locale, catalog), sentence, detail: '' };
  }
  const near = playbackTime(event.start),
    where = t('editor.issues.where', { n: index + 1, time: formatTime(near), what: describe(event) });
  const shown = event.echo
    ? t('editor.issues.echo')
    : typeof event.text === 'string' && event.text
      ? t('editor.issues.quoted', { text: clip(event.text) })
      : '';
  const hit = found.code === 'lyricOverlap' && /\.text$/.test(found.path) ? lyricHit(event.text, undefined, near) : '';
  return { index, where, sentence, detail: [shown, hit].filter(Boolean).join(' · ') };
}
/** “撞上歌词 2:31.7「…」” for the loaded lyric line a text repeats (the one nearest `near`, a playback time like the lines'), or ''. */
function lyricHit(text, options, near) {
  const lines = state.lyrics?.lines || [],
    found = L.overlappingLines(text, lyricIndex(), options);
  if (!found.length) return '';
  const distance = i =>
    Number.isFinite(near) && Number.isFinite(lines[i].start) ? Math.abs(lines[i].start - near) : Infinity;
  const line = lines[found.reduce((best, next) => (distance(next) < distance(best) ? next : best))];
  return Number.isFinite(line.start)
    ? t('editor.issues.lyricHit', { time: formatTime(line.start), text: clip(line.text) })
    : t('editor.issues.lyricHitUntimed', { text: clip(line.text) });
}
function openIssue(index) {
  // Reveal the editor and scroll the selected cue into view.
  selectFresh(index);
  $('issues-bar').open = false;
  renderTimeline();
  renderSelected();
  revealSelectedTab({ focus: true });
  const box = lyricsBox(),
    tag = $('timeline').querySelector(`.tag[data-event="${index}"]`); // Scroll within lyrics and suspend automatic follow.
  if (box && tag && box.scrollHeight > box.clientHeight) {
    noteManualScroll();
    const outer = box.getBoundingClientRect(),
      inner = tag.getBoundingClientRect();
    box.scrollTop += inner.top - outer.top - (outer.height - inner.height) / 2;
  }
}
