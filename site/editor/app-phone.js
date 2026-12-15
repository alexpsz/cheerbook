// Phone and desktop layout, tabs, timing controls and the stick row.
import { root, $, t, state, hasAudio, transport, W, VD, sessionValue } from '/editor/app.js';
import { syncMixHint } from '/editor/app-beat.js';
import { storage } from '/editor/dom.js';
import { takeKey, clamp, px, motionOptions, motionLib, closeMenu } from '/editor/app-motion.js';
import { notify } from '/editor/app-status.js';
import { wireMenu, moveChoice } from '/editor/app-menus.js';
import { setupWatchToolbar } from '/editor/watch-toolbar.js';
import { setupVideoChoices } from '/editor/video-choices.js';
import { formatSignedStart } from '/editor/videostart.js';
import { dropHeld } from '/editor/app-members.js';
import {
  videoFits,
  loadVideo,
  currentVideoChoice,
  closeVideo,
  fileVideos,
  preferredVideo,
  platformName,
  siteName,
  videoKinds,
  fileVideoChoice,
  songStartOf,
  setMode,
} from '/editor/app-video.js';
export let videoChoices = null,
  watchToolbar = null;
// Phones default to single-screen watching. Narrow desktop windows keep desktop mode. The tab remembers manual choices.
const PHONE_LAYOUT = '(max-width: 540px), (max-height: 500px) and (pointer: coarse)',
  MODE_KEY = 'cheerbook.editor.mode.v1';
const media = query => (typeof matchMedia === 'function' ? matchMedia(query) : null);
export const phoneLayout = media(PHONE_LAYOUT);
export function phoneDevice() {
  const touch = media('(pointer: coarse) and (hover: none)'),
    shortSide = typeof screen === 'object' && screen ? Math.min(screen.width, screen.height) : Infinity;
  return !!(touch && touch.matches) && shortSide <= 500;
}
const shortcutTitles = [
  ['undo', 'editor.toolbar.undoTitle'],
  ['redo', 'editor.toolbar.redoTitle'],
  ['tap-tempo', 'editor.beat.tapTempoTitle'],
];
/** Focuses a dialog's text field as it opens, on a computer only (see syncPhone). */
export function focusField(input, { select = false } = {}) {
  if (root.dataset.phone || !input) return;
  input.focus();
  if (select) input.select();
}
/** Use device orientation on touch screens. The keyboard can make a portrait viewport wider than tall. */
function heldSideways() {
  if (window.innerWidth <= window.innerHeight) return false;
  if (!window.matchMedia?.('(pointer: coarse)').matches) return true;
  const type = window.screen?.orientation?.type;
  if (typeof type === 'string') return type.startsWith('landscape');
  return typeof window.orientation === 'number' ? Math.abs(window.orientation) === 90 : true;
}
/** data-phone: "tall" (portrait) or "wide" (landscape) on a phone-sized screen, absent otherwise. Whether it changed. */
export function syncPhone(force = false) {
  const value = phoneLayout && phoneLayout.matches ? (heldSideways() ? 'wide' : 'tall') : null;
  if (!force && (root.dataset.phone || null) === value) return false;
  if (value) root.dataset.phone = value;
  else delete root.dataset.phone;
  const startInput = $('video-start-edit');
  startInput.inputMode = root.dataset.phone ? 'text' : 'decimal';
  if (value) startInput.enterKeyHint = 'done';
  else startInput.removeAttribute('enterkeyhint');
  for (const [id, title] of shortcutTitles) {
    const button = $(id),
      touchTitle = button.id === 'tap-tempo' ? t('editor.beat.tapTempoPhoneTitle') : button.getAttribute('aria-label');
    button.title = root.dataset.phone ? touchTitle : t(title);
  }
  for (const dialog of document.querySelectorAll('dialog')) {
    // Focus immediately to keep the phone keyboard clear.
    dialog.toggleAttribute('autofocus', !!value);
    if (value) dialog.tabIndex = -1;
    else dialog.removeAttribute('tabindex');
    if (!value || dialog.showModal.phoneFocus) continue;
    const showModal = dialog.showModal;
    dialog.showModal = function () {
      showModal.call(this);
      if (root.dataset.phone) this.focus({ preventScroll: true });
    };
    dialog.showModal.phoneFocus = true;
  }
  $('paste-intro').textContent = root.dataset.phone ? t('editor.paste.phoneIntro') : t('editor.paste.desktopIntro');
  syncMixHint();
  return true;
}
export const chosenMode = { get: () => sessionValue(MODE_KEY), set: mode => sessionValue(MODE_KEY, mode) };
const STICKS_KEY = 'cheerbook.editor.sticks.v1'; // Use the space shared by both panes, excluding intervening controls.
const splitPrefs = {
  x: { key: 'cheerbook.editor.column-ratio.v2', initial: 0.46 },
  y: { key: 'cheerbook.editor.video-ratio.v2', initial: null },
};
function loadSplit(axis, space) {
  const pref = splitPrefs[axis];
  if (pref.ratio === undefined) {
    const saved = storage.get(pref.key),
      old = Number(storage.get(axis === 'x' ? 'cheerbook.editor.split.v1' : 'cheerbook.editor.video-height.v1'));
    const legacy = old / (axis === 'x' ? 100 : space);
    pref.ratio = saved > 0 && saved <= 1 ? saved : saved == null && old > 0 ? Math.min(1, legacy) : pref.initial;
    if (axis === 'y' && saved == null && old > 0 && space > 0) storage.set(pref.key, pref.ratio); // Convert once using the original usable height.
  }
  return pref.ratio;
}
function showSplit(axis, space, min, max, autoSize) {
  const pref = splitPrefs[axis],
    ratio = loadSplit(axis, space),
    value = clamp(ratio === null ? autoSize : ratio * space, min, max);
  Object.assign(pref, { space, min, max, value });
  const handle = $(axis === 'x' ? 'splitter' : 'vsplitter');
  for (const [name, n] of Object.entries({ min, max, now: value }))
    handle.setAttribute('aria-value' + name, String(Math.round(n)));
  handle.setAttribute(
    'aria-valuetext',
    t(axis === 'x' ? 'editor.layout.columnWidth' : 'editor.layout.videoHeight', { px: Math.round(value) })
  );
  return value;
}
function workRoom() {
  let above = $('workarea').previousElementSibling;
  while (above && !above.getClientRects().length) above = above.previousElementSibling;
  const top = above
    ? above.getBoundingClientRect().bottom + window.scrollY
    : root.getBoundingClientRect().top + window.scrollY;
  return (
    window.innerHeight -
    top -
    2 * px(root, 'rowGap') -
    document.querySelector('.ed-dock').offsetHeight -
    px(document.querySelector('main'), 'paddingBottom')
  );
}
/** A length editor.css gives a custom property, in pixels (it writes them in rem or px). */
function lengthVar(element, name) {
  const value = getComputedStyle(element).getPropertyValue(name).trim();
  return (parseFloat(value) || 0) * (value.endsWith('rem') ? px(document.documentElement, 'fontSize') : 1);
}
/** Measure the normal grid first, including wrapped timing controls. Undo compact placement once space returns. */
export function syncPhoneWatchRows(timingBar, player, watchBar) {
  root.removeAttribute('data-ph-bar-right');
  root.removeAttribute('data-ph-band-right');
  if (root.dataset.phone) root.style.setProperty('--ph-timing-h', timingBar.getBoundingClientRect().height + 'px');
  else root.style.removeProperty('--ph-timing-h');
  if (root.dataset.phone !== 'wide' || root.dataset.mode !== 'watch' || root.dataset.video !== 'frame') return;
  const height = player.getBoundingClientRect().height;
  if (!height) return;
  const available = root.clientHeight - px(root, 'paddingTop');
  const bar = watchBar.getBoundingClientRect().height,
    overflows = () => root.scrollHeight > root.clientHeight;
  if (height + lengthVar(root, '--ph-band-row') + bar <= available && !overflows()) return;
  root.setAttribute('data-ph-band-right', '');
  if (height + bar <= available && !overflows()) return;
  root.removeAttribute('data-ph-band-right');
  root.setAttribute('data-ph-bar-right', '');
}
export function sizeVideo() {
  const work = $('workarea'),
    left = $('left-column'),
    panel = $('video-panel'),
    bar = $('timing-bar');
  const hasPlayer = !panel.hidden && root.dataset.video === 'frame',
    watching = root.dataset.mode === 'watch';
  const watchPlayer = watching && hasPlayer; // A desktop player may widen the page beyond the usual limit. Measure again after wrapping.
  if (watchPlayer && !root.dataset.phone) {
    const wanted = (workRoom() * 16) / 9 + px(work, 'columnGap') + lengthVar(root, '--watch-list-w'),
      wrap = root.closest('.wrap');
    document.documentElement.style.setProperty(
      '--watch-page-want',
      Math.ceil(wanted + px(wrap, 'paddingLeft') + px(wrap, 'paddingRight')) + 'px'
    );
  } else document.documentElement.style.removeProperty('--watch-page-want');
  const width = root.clientWidth;
  if (state.deferredVideo && videoFits() && !hasAudio() && !state.audioURL) {
    const choice = state.deferredVideo;
    loadVideo(choice.link, choice);
    return;
  }
  if (hasPlayer && state.video && width > 0 && !videoFits()) {
    // Keep the alignment until the viewport can fit this player again.
    Object.assign(state, { deferredVideo: currentVideoChoice(state.video), notice: 'community' });
    const tapping = !!state.wordTap,
      wasPlaying = !transport.paused;
    if (wasPlaying) transport.pause();
    closeVideo({ quiet: true, keepWordTap: tapping });
    if (tapping && wasPlaying) transport.play().catch(() => notify.action('editor.status.video.resumeTapping'));
    notify.action(tapping ? 'editor.status.video.narrowKeepTaps' : 'editor.status.video.narrowClosed');
    return;
  }
  if (root.dataset.phone) {
    // Phone layouts size the player in the stylesheet.
    Object.assign(root.dataset, { layout: 'page', stacked: 'false' });
    bar.style.width = '';
    work.style.removeProperty('--left-w');
    panel.style.removeProperty('--video-w');
    return;
  }
  const stacked = root.dataset.stacked === 'true',
    previous = stacked ? 'bench' : root.dataset.layout,
    frame = $('video-frame');
  const rem = px(document.documentElement, 'fontSize'),
    room = workRoom(),
    minHeight = hasPlayer ? px(frame, 'minHeight') : 0,
    minPlayer = Math.ceil((minHeight * 16) / 9);
  const minLeft = Math.max(22 * rem, minPlayer),
    minLyrics = 24 * rem,
    gutter = watching ? px(work, 'columnGap') : px($('splitter'), 'width'),
    space = width - gutter;
  const required = minLeft + minLyrics + gutter,
    wide = W.fitsBench(width, Infinity, required, 0, previous),
    needsColumn = !watching || !panel.hidden;
  const cap =
    (watching && !panel.hidden ? lengthVar(root, '--watch-player-w') : hasPlayer && px(frame, 'maxWidth')) || Infinity;
  // Reserve a readable list beside the player. As the window grows the list stops growing first.
  const beside = watchPlayer && wide ? Math.max(cap, space - lengthVar(root, '--watch-list-w')) : cap,
    column =
      !wide || !needsColumn
        ? width
        : watching
          ? Math.min(beside, (room * 16) / 9, space - minLyrics)
          : showSplit('x', space, minLeft, space - minLyrics);
  bar.style.width = wide && !panel.hidden ? (watchPlayer ? minLeft : column) + 'px' : ''; // Set width before measuring wrapped height.
  const timing = panel.hidden || bar.hidden ? 0 : bar.offsetHeight + (hasPlayer ? px(panel, 'rowGap') : 0);
  const divider = () => px(left, 'rowGap') * 2 + px($('vsplitter'), 'height', 'marginTop', 'marginBottom');
  const between = watching || panel.hidden ? 0 : hasPlayer ? divider() : px(left, 'rowGap'),
    usable = room - timing - between;
  const sideRail = getComputedStyle(tabList).flexDirection === 'column';
  tabList.setAttribute('aria-orientation', sideRail ? 'vertical' : 'horizontal');
  let minPanel = 0,
    preferredPanel = 0;
  if (wide && !watching) {
    const border = px($('side-tabs'), 'borderTopWidth', 'borderBottomWidth');
    const controls =
      tabList.offsetHeight +
      document.querySelector('.issues-bar > summary').offsetHeight +
      px($('issues-bar'), 'borderTopWidth');
    const panelSpace = content => border + (sideRail ? Math.max(controls, content) : controls + content);
    minPanel = panelSpace(4 * rem);
    if (hasPlayer)
      preferredPanel = panelSpace(px(document.querySelector('.tab-panels'), 'paddingTop', 'paddingBottom') + 13 * rem);
  }
  const fits =
    wide &&
    W.fitsBench(width, room, required, Math.max(8 * rem, timing + between + minPanel + (minPlayer * 9) / 16), previous);
  const bench =
    fits &&
    !(watchPlayer && W.stacksPlayer({ full: Math.min(width, cap), beside: column, room, list: 16 * rem, stacked }));
  Object.assign(root.dataset, { layout: bench ? 'bench' : 'page', stacked: String(fits && !bench) });
  if (bench && needsColumn && !watchPlayer) work.style.setProperty('--left-w', column + 'px');
  if (!bench || !watchPlayer) bar.style.width = '';
  if (!hasPlayer) {
    panel.style.removeProperty('--video-w');
    return;
  }
  let videoWidth;
  if (bench) {
    const maxHeight = (Math.min(column, beside) * 9) / 16;
    const height = watching
      ? Math.min(maxHeight, usable)
      : showSplit('y', usable, (minPlayer * 9) / 16, Math.min(maxHeight, usable - minPanel), usable - preferredPanel);
    videoWidth = Math.min(column, (height * 16) / 9);
    if (watching) work.style.setProperty('--left-w', Math.max(minLeft, videoWidth) + 'px');
  } else {
    const gap = px(root, 'rowGap'),
      minLines = 6 * rem,
      atPageWidth = (bar.hidden ? 0 : bar.offsetHeight + px(panel, 'rowGap')) + px(panel, 'paddingBottom');
    const available = room - atPageWidth - (watching ? minLines + gap : 0),
      height = watching ? available : Math.min(window.innerHeight * 0.35, available);
    videoWidth = Math.min(width, cap, Math.max(minPlayer, (height * 16) / 9));
    const playerHeight = Math.max(minHeight, (videoWidth * 9) / 16); // Allow short viewports to scroll the player fully out of view.
    root.dataset.pinVideo = String(room >= atPageWidth + playerHeight + minLines + gap);
    if (watching)
      root.style.setProperty('--watch-lyrics-h', Math.max(minLines, room - atPageWidth - playerHeight - gap) + 'px');
  }
  panel.style.setProperty('--video-w', videoWidth + 'px');
}
const TABS = ['selected', 'members', 'mix'];
const desktopTabs = () => TABS.map(name => $('tab-' + name)); // Animate the transition only. At rest each tab draws its own border.
const phoneTabs = () => [...$('ph-seg').children],
  tabList = document.querySelector('.tab-list');
let tabSlider;
function wireTabSlider() {
  tabSlider = document.createElement('span');
  tabSlider.className = 'tab-slider';
  tabSlider.setAttribute('aria-hidden', 'true');
  tabList.prepend(tabSlider);
  // Keep the rounded clip. If scrolling or resizing moves the target, yield from the viewport slider to the real button.
  window.addEventListener(
    'scroll',
    event => {
      if (tabMove && (event.target === document || event.target.contains?.(tabList))) stopTabMove();
    },
    true
  );
  window.addEventListener('resize', stopTabMove);
  const observer = new ResizeObserver(stopTabMove);
  for (const node of [tabList, ...tabList.querySelectorAll('[role="tab"]')]) observer.observe(node);
}
let tabMove;
function stopTabMove() {
  tabMove?.cancel();
  tabMove = null;
  delete tabList.dataset.sliding;
}
function moveTab(from, selected) {
  stopTabMove();
  const options = motionOptions('fast');
  if (!from || !options.duration || !tabSlider.animate || matchMedia('(forced-colors: active)').matches) return;
  const target = selected.getBoundingClientRect(),
    delta = motionLib.tabTransform(from, target);
  if (!delta) return;
  Object.assign(tabSlider.style, {
    left: target.left + 'px',
    top: target.top + 'px',
    width: target.width + 'px',
    height: target.height + 'px',
  });
  tabList.dataset.sliding = '';
  tabMove = tabSlider.animate(
    [
      { transform: `translate(${delta.x}px, ${delta.y}px) scale(${delta.scaleX}, ${delta.scaleY})` },
      { transform: 'none' },
    ],
    options
  );
  const move = tabMove;
  move.onfinish = () => {
    if (move === tabMove) stopTabMove();
  };
}
/** One of a group is the chosen one (`attribute`: aria-selected or aria-checked), and Tab reaches only it. */
export function chooseOne(nodes, chosen, attribute) {
  for (const node of nodes) {
    node.setAttribute(attribute, String(node === chosen));
    node.tabIndex = node === chosen ? 0 : -1;
  }
}
/** The left column's panel: "这一条", "成员" or "MIX". */
export function showTab(name, { focus = false } = {}) {
  const previous = tabSlider && tabList.querySelector('[aria-selected="true"]'),
    next = $('tab-' + name);
  const from =
    previous && previous !== next && !root.dataset.phone
      ? (tabMove ? tabSlider : previous).getBoundingClientRect()
      : null;
  chooseOne(desktopTabs(), next, 'aria-selected');
  for (const tab of TABS) $(`panel-${tab}`).hidden = tab !== name;
  if (from) moveTab(from, next);
  if (focus) next.focus();
}
export function revealSelectedTab(options) {
  if (root.dataset.phone && root.dataset.phSeg) phoneSeg('selected', options);
  else showTab('selected', options);
}
export function phoneSeg(name, { expand = true, focus = false } = {}) {
  if (!root.dataset.phone || root.dataset.mode !== 'edit') return;
  if (root.dataset.phSeg !== name) finishPhoneFold();
  root.dataset.phSeg = name;
  syncPhoneFold();
  if (expand && !sticksOpen()) $('sticks-toggle').click();
  const tabs = phoneTabs(),
    chosen = tabs.find(tab => tab.dataset.seg === name);
  chooseOne(tabs, chosen, 'aria-selected');
  if (focus) chosen?.focus();
  if (name === 'sticks') return;
  $('issues-bar').open = false;
  showTab(name);
  $('panel-' + name).parentElement.scrollTop = 0;
}
const phoneHomes = new Map(); // Leave markers for the desktop positions. Rotation keeps live controls, listeners and selection.
export function syncPhoneMaking({ layoutChanged = false } = {}) {
  const making = !!root.dataset.phone && root.dataset.mode === 'edit' && !root.dataset.empty,
    moveControls = making !== !!root.dataset.phSeg;
  if (!layoutChanged && !moveControls) return;
  if (state.held.size) dropHeld(t('editor.status.recording.cancelled'), 'done');
  finishPhoneFold();
  if (!moveControls) {
    if (making) syncPhoneFold();
    return;
  }
  if (!making) {
    for (const [node, slot] of phoneHomes) slot.replaceWith(node);
    phoneHomes.clear();
    delete root.dataset.phSeg;
    syncPhoneFold();
    return;
  }
  function moveBefore(node, anchor) {
    const slot = document.createComment(node.id || node.dataset.start);
    node.before(slot);
    phoneHomes.set(node, slot);
    anchor.before(node);
  }
  for (const id of ['song-fields', 'submission-history', 'welcome', 'notice']) moveBefore($(id), $('timeline-title'));
  const steps = $('welcome').querySelector('.steps');
  for (const button of steps.querySelectorAll('[data-start]')) moveBefore(button, steps);
  moveBefore($('word-tap-prompt'), $('sticks'));
  moveBefore($('beat-button'), $('phone-suggest'));
  moveBefore($('video-no-anchor'), $('video-mark-here'));
  phoneSeg('sticks', { expand: false });
}
let foldMove;
export const sticksOpen = () => $('sticks-toggle').getAttribute('aria-expanded') !== 'false';
function finishPhoneFold() {
  foldMove?.cancel();
  foldMove = null;
  root.dataset.sticks = sticksOpen() ? 'open' : 'collapsed';
  syncPhoneFold();
}
export function syncPhoneFold() {
  const expanded = sticksOpen();
  for (const panel of [$('stick-row'), $('side-tabs')]) panel.inert = !!root.dataset.phSeg && !expanded;
  const rail =
    root.dataset.sticks !== 'collapsed' &&
    root.dataset.phone === 'wide' &&
    !!root.dataset.phSeg &&
    root.dataset.phSeg !== 'sticks';
  const seg = $('ph-seg'),
    orientation = rail ? 'vertical' : 'horizontal';
  if (seg.getAttribute('aria-orientation') !== orientation) {
    seg.dataset.segFlip = ''; // 换方向时先关掉滑块过渡，读一次样式让新位置生效，下一帧再恢复同方向内的滑动。
    seg.setAttribute('aria-orientation', orientation);
    getComputedStyle(seg, '::before').transform;
    requestAnimationFrame(() => delete seg.dataset.segFlip);
  }
  $('ph-fold').setAttribute('aria-expanded', String(expanded));
  $('ph-fold').setAttribute('aria-label', t(expanded ? 'editor.phone.foldClose' : 'editor.phone.foldOpen'));
}
/** Borrow the header's live locale menu, then return it when the phone sheet closes. */
function wirePhoneLanguage() {
  const menu = document.querySelector('[data-locale-menu]');
  if (!menu || menu.hidden || !globalThis.CBLocale?.choose) return;
  const button = $('phone-language'),
    sheet = $('phone-language-menu'),
    home = document.createComment('locale-menu');
  menu.before(home);
  button.hidden = false;
  wireMenu(sheet, button);
  let field = null,
    range = null,
    held = null; // Capture selection before pointer focus moves. Keyboard users return to the globe.
  const away = () => button.focus({ preventScroll: true });
  button.addEventListener('pointerdown', () => {
    const el = document.activeElement;
    field = el && el.matches('input, textarea, select') ? el : null;
    range =
      field && typeof field.selectionStart === 'number'
        ? [field.selectionStart, field.selectionEnd, field.selectionDirection]
        : null;
  });
  sheet.addEventListener('beforetoggle', event => {
    if (event.newState === 'closed') {
      // A quick reopen coalesces toggle events, so clear the previous selection here.
      held?.removeEventListener('focus', away);
      field = range = held = null;
    }
    if (event.newState !== 'open' || event.defaultPrevented) return;
    sheet.append(menu);
    menu.open = true;
    if (!field) return; // iOS may refocus the input while committing a word. Keep the keyboard off the sheet.
    held = field;
    held.addEventListener('focus', away);
    // Blur can commit the last word without a compositionend event.
    held.addEventListener('blur', event => event.target.dispatchEvent(new Event('compositionend', { bubbles: true })), {
      once: true,
    });
    away();
  });
  sheet.addEventListener('toggle', event => {
    if (event.newState === 'closed' && menu.parentElement === sheet) {
      menu.open = false;
      home.after(menu);
    }
  });
  function finish() {
    const to = field,
      select = range;
    field = range = null;
    sheet.hidePopover();
    const target = to?.isConnected && to.checkVisibility() && !to.disabled ? to : button;
    target.focus({ preventScroll: true });
    if (target === to && select) to.setSelectionRange(...select);
  }
  function accept(event, choice) {
    takeKey(event, { immediate: true });
    if (choice) globalThis.CBLocale.choose(choice.dataset.localeChoice);
    finish();
  }
  root.addEventListener(
    'keydown',
    event => {
      if (event.key === 'Escape' && sheet.matches(':popover-open')) accept(event);
    },
    true
  );
  sheet.addEventListener(
    'click',
    event => {
      const choice = event.target.closest('[data-locale-choice]');
      if (choice) accept(event, choice);
    },
    true
  );
}
function wireTabs(list, tabs, name, activate) {
  for (const tab of tabs()) tab.addEventListener('click', () => activate(name(tab)));
  list.addEventListener('keydown', event => {
    const vertical = list.getAttribute('aria-orientation') === 'vertical';
    const next = moveChoice(event, tabs, list === tabList ? document.activeElement : event.target, { vertical });
    if (next) activate(name(next), { focus: true });
  });
}
/** Open or close the song line. Opening focuses `field` (the title unless a starter names another); closing returns to the summary. */
export function showSongFields(open, field = 'song-title') {
  $('song-fields').hidden = !open;
  $('song-summary').setAttribute('aria-expanded', String(open));
  $(open ? field : 'song-summary').focus();
}
/** The song line, the "更多" menu, the panel tabs, the column divider and the timing bar's button. */
export function wireLayout() {
  const fields = $('song-fields');
  $('song-summary').addEventListener('click', () => showSongFields(fields.hidden));
  $('song-done').addEventListener('click', () => showSongFields(false));
  fields.addEventListener('keydown', event => {
    if (event.key === 'Escape' || (event.key === 'Enter' && event.target.tagName === 'INPUT')) {
      takeKey(event);
      showSongFields(false);
    }
  });
  wirePhoneLanguage();
  wireMenu($('more-menu'), $('more-button'));
  watchToolbar = setupWatchToolbar({ $, root });
  wireMenu($('video-more'), $('video-more-button'));
  for (const [menu, opener] of [
    ['beat-menu', 'beat-button'],
    ['rate-menu', 'rate'],
  ])
    wireMenu($(menu), $(opener), { up: true });
  videoChoices = setupVideoChoices({
    $,
    t,
    root,
    state,
    VD,
    W,
    fileVideos,
    preferredVideo,
    platformName,
    siteName,
    videoKinds,
    fileVideoChoice,
    loadVideo,
    wireMenu,
  });
  wireTabSlider();
  wireSticksRow();
  if (root.dataset.phone) syncPhoneMaking();
  wireTabs($('ph-seg'), phoneTabs, tab => tab.dataset.seg, phoneSeg);
  for (const axis of ['x', 'y']) wireDivider(axis);
  wireTabs(tabList, desktopTabs, tab => tab.id.slice('tab-'.length), showTab);
  wireTiming();
  // The menu was placed for the window as it was; a resize closes it rather than leave it anywhere (over the player).
  for (const type of ['resize', 'scroll'])
    window.addEventListener(
      type,
      () => {
        for (const menu of document.querySelectorAll('.menu:popover-open')) closeMenu(menu);
      },
      { passive: true }
    );
}
const TIMING_WATCH_KEY = 'cheerbook.editor.timing-watch.v1'; // Persist across visits only in watch mode.
let timingEditOpen = true,
  timingWatchOpen = storage.get(TIMING_WATCH_KEY) === true;
export function syncTiming() {
  const video = state.video,
    hasFrame = root.dataset.video === 'frame',
    watching = root.dataset.mode === 'watch';
  // A phone watching keeps it in "⋯", except while the video loads or a YouTube video has no start yet.
  const settling =
    watching &&
    !!root.dataset.phone &&
    hasFrame &&
    !!video &&
    video.timingOpen !== false &&
    (video.loading === true || (VD.followsByAPI({ platform: video.mode }) && video.marked !== true));
  const open =
    !hasFrame ||
    settling ||
    (video?.mode === 'bilibili' && !video.synced
      ? video.timingOpen !== false
      : watching
        ? timingWatchOpen
        : timingEditOpen);
  root.dataset.timing = open ? 'open' : 'collapsed';
  $('video-timing').hidden = !open;
  videoChoices?.place(open);
  const toggle = $('timing-toggle');
  $('timing-bar').hidden = watching && !open;
  toggle.hidden = !hasFrame; // When folded in watch mode, reopen from 更多.
  toggle.setAttribute('aria-expanded', String(open));
  const start = songStartOf(video),
    value = start === null ? '' : formatSignedStart(start);
  const caption = value ? t('editor.timing.captionWithStart', { start: value }) : t('editor.timing.label');
  $('timing-caption').textContent = open ? t('editor.timing.fold') : caption;
  const action = t(open ? 'editor.timing.collapse' : 'editor.timing.expand'),
    phone = $('phone-timing');
  toggle.title = action;
  toggle.setAttribute(
    'aria-label',
    value
      ? t(open ? 'editor.timing.expandedFrom' : 'editor.timing.collapsedFrom', { start: value })
      : t(open ? 'editor.timing.expanded' : 'editor.timing.collapsed')
  );
  $('phone-menu-timing').hidden = !hasFrame;
  phone.textContent = open ? action : caption;
  phone.setAttribute('aria-expanded', String(open));
}
function wireTiming() {
  const toggle = $('timing-toggle');
  toggle.addEventListener('click', () => {
    const open = $('video-timing').hidden;
    if (state.video?.mode === 'bilibili' && !state.video.synced) state.video.timingOpen = open;
    else if (root.dataset.mode === 'watch') {
      if (state.video && root.dataset.phone) state.video.timingOpen = open; // Auto-open for an unset YouTube start on phones until folded by hand.
      timingWatchOpen = open;
      storage.set(TIMING_WATCH_KEY, open);
    } else timingEditOpen = open;
    syncTiming();
    sizeVideo();
  });
  $('timing-bar').addEventListener('keydown', event => {
    if (event.key !== 'Escape' || toggle.hidden || $('video-timing').hidden) return;
    takeKey(event);
    toggle.click();
    toggle.focus();
  });
}
export function wireModeSwitch() {
  const modes = () => [$('mode-edit'), $('mode-watch')];
  for (const mode of ['edit', 'watch']) {
    const button = $('mode-' + mode);
    const choose = force => {
      chosenMode.set(mode);
      if (force || root.dataset.mode !== mode) setMode(mode === 'watch');
    };
    button.addEventListener('click', () => choose(false));
    $('phone-' + mode).addEventListener('click', () => choose(true));
    button.addEventListener('keydown', event => {
      // When folded, Home and End belong to the surrounding menu.
      const target = moveChoice(event, modes, button, { edges: root.dataset.folded === undefined });
      if (!target) return;
      target.focus();
      target.click();
    });
  }
}
/** Pack natural button widths in DOM order, just as flex-wrap starts a new line. */
function sticksFitRows(widths, gap, available, maxRows) {
  let rows = 0,
    used = 0;
  for (const width of widths) {
    if (width > available) return false;
    if (!rows || used + gap + width > available) {
      if (++rows > maxRows) return false;
      used = width;
    } else used += gap + width;
  }
  return true;
}
function sticksGridColumns(widths, gap, available) {
  // Use two equal rows if the widest key fits. Otherwise wrap at natural widths.
  const columns = Math.ceil(widths.length / 2);
  if (columns < 2) return null;
  return columns * Math.max(...widths) + (columns - 1) * gap <= available ? columns : null;
}
function sticksPerPage(widths, gap, available, rem) {
  if (!widths.length) return 0;
  const widest = clamp(Math.max(...widths), 5.5 * rem, 10 * rem);
  return Math.max(1, Math.min(widths.length, Math.floor((available + gap) / (widest + gap))));
}
const lastStickPage = box => box.scrollLeft + box.clientWidth >= box.scrollWidth - 1,
  stickPage = (box, stride) => Math.ceil((box.scrollLeft - 0.5) / stride);
const scrollStickPage = (box, stride, page) => box.scrollTo({ left: page * stride, behavior: 'instant' });
/** A browser may scroll only part of a page before focusin. Reveal the whole key without changing Tab order. */
function syncStickEdge(box, focused) {
  if (!box.contains(focused)) return;
  const { left, right, width } = box.getBoundingClientRect(),
    rect = focused.getBoundingClientRect();
  if (box.dataset.layout !== 'pages') {
    if (rect.left < left || rect.right > right) box.scrollBy({ left: rect.left - left, behavior: 'instant' });
    return;
  }
  const stride = width + px(box, 'columnGap'),
    aligned = Math.abs(box.scrollLeft - Math.round(box.scrollLeft / stride) * stride) <= 0.5 || lastStickPage(box);
  if (aligned && rect.left >= left - 0.5 && rect.right <= right + 0.5) return;
  const index = Array.prototype.indexOf.call(box.children, focused);
  if (index >= 0) scrollStickPage(box, stride, Math.floor(index / Number(box.dataset.pageSize)));
}
function pageSticks(box, forward) {
  const { left, right, width } = box.getBoundingClientRect();
  if (box.dataset.layout === 'pages') {
    const stride = width + px(box, 'columnGap');
    return scrollStickPage(box, stride, stickPage(box, stride) + (forward ? 1 : -1));
  }
  const rects = Array.from(box.querySelectorAll('.stick'), key => key.getBoundingClientRect()); // Turn either way without repeating visible keys.
  const previous = rects.findLast(rect => rect.left < left - 0.5),
    target = forward
      ? rects.find(rect => rect.right > right + 0.5)
      : previous && rects.find(rect => rect.left >= previous.right - (right - left) - 0.5);
  if (target) box.scrollBy({ left: target.left - left, behavior: 'instant' });
}
const needsStickPages = (portWidth, contentWidth, arrowSpace) => contentWidth > portWidth + arrowSpace + 1; // Measure with both arrows folded.
function layoutMemberSticks(members, prev, next, recovered) {
  const gap = px(members, 'columnGap'),
    width = members.getBoundingClientRect().width,
    available = width + recovered;
  const firstKey =
    members.dataset.layout === 'pages' ? stickPage(members, width + gap) * (Number(members.dataset.pageSize) || 0) : 0;
  delete members.dataset.layout; // Measure the original max-content buttons, even after a wrapped or equal-width layout.
  const keys = [...members.children],
    widths = keys.map(key => px(key, 'width')),
    oneRow = sticksFitRows(widths, gap, available, 1);
  const wrap = !oneRow && keys.length <= 12 && sticksFitRows(widths, gap, available, 2);
  prev.hidden = next.hidden = oneRow || wrap;
  const columns = wrap ? sticksGridColumns(widths, gap, available) : null;
  if (columns) {
    members.style.setProperty('--stick-columns', String(columns));
    members.dataset.layout = 'grid';
  } else if (wrap) {
    keys.forEach((key, i) => key.style.setProperty('--stick-natural', widths[i] + 'px'));
    members.dataset.layout = 'wrap';
  } else if (!oneRow) {
    // Arrows are in place now. Size a page to the actual scrollport they leave.
    const port = members.getBoundingClientRect().width,
      n = sticksPerPage(widths, gap, port, px(document.documentElement, 'fontSize'));
    members.style.setProperty('--stick-width', `calc((100% - ${(n - 1) * gap}px) / ${n})`);
    Object.assign(members.dataset, { pageSize: String(n), layout: 'pages' });
    scrollStickPage(members, port + gap, Math.floor(firstKey / n));
  }
}
function wireSticksRow() {
  const row = $('stick-row'),
    all = $('sticks'),
    members = $('member-sticks'),
    prev = $('sticks-prev'),
    next = $('sticks-next'),
    toggle = $('sticks-toggle');
  const scroller = () => (getComputedStyle(members).display === 'contents' ? all : members); // Phones scroll all keys. Wider layouts pin three kinds.
  const syncEdges = () => {
    const box = scroller();
    prev.disabled = box.scrollLeft <= 0.5;
    next.disabled = lastStickPage(box);
  };
  const sync = () => {
    const box = scroller();
    if (!box.clientWidth) {
      prev.hidden = next.hidden = true;
      return;
    }
    const beside = !prev.hidden && getComputedStyle(row).display === 'flex',
      recovered = beside ? prev.offsetWidth + next.offsetWidth + 2 * px(row, 'columnGap') : 0;
    if (box === members && !root.dataset.phone && root.dataset.mode === 'edit')
      layoutMemberSticks(members, prev, next, recovered);
    else {
      delete members.dataset.layout;
      prev.hidden = next.hidden = !needsStickPages(box.clientWidth, box.scrollWidth, recovered);
    }
    syncEdges();
  };
  prev.addEventListener('click', () => pageSticks(scroller(), false));
  next.addEventListener('click', () => pageSticks(scroller(), true));
  for (const box of [all, members]) box.addEventListener('scroll', syncEdges, { passive: true });
  all.addEventListener('focusin', event => syncStickEdge(scroller(), event.target));
  const observer = new ResizeObserver(() => {
    sync();
    syncStickEdge(scroller(), document.activeElement);
  });
  for (const box of [all, members, row]) observer.observe(box);
  document.fonts?.addEventListener('loadingdone', () => {
    if (!root.dataset.phone) sync();
  });
  new MutationObserver(sync).observe(all, { childList: true, subtree: true });
  const show = (open, save = true) => {
    const phone = !!root.dataset.phone && !!root.dataset.phSeg,
      panel = root.dataset.phSeg === 'sticks' ? row : $('side-tabs');
    if (phone && !open && panel.contains(document.activeElement)) $('ph-fold').focus();
    toggle.setAttribute('aria-expanded', String(open));
    if (open) root.dataset.sticks = 'open';
    syncPhoneFold();
    const options = phone && save && panel.animate ? motionOptions('enter') : null;
    if (!options?.duration || !panel.clientHeight) finishPhoneFold();
    else {
      if (foldMove) foldMove.reverse();
      else {
        const frames = [
          { transform: 'translateY(40%)', opacity: 0 },
          { transform: 'none', opacity: 1 },
        ];
        foldMove = panel.animate(open ? frames : frames.reverse(), { ...options, fill: 'both' });
        const move = foldMove;
        move.onfinish = () => {
          if (move === foldMove) finishPhoneFold();
        };
      }
    }
    toggle.textContent = t(open ? 'editor.sticks.collapse' : 'editor.sticks.expand');
    if (save) storage.set(STICKS_KEY, open ? 'open' : 'collapsed');
    requestAnimationFrame(sync);
  };
  show(storage.get(STICKS_KEY) !== 'collapsed', false);
  toggle.addEventListener('click', () => show(!sticksOpen()));
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', event => {
    if (event.matches) {
      finishPhoneFold();
      stopTabMove();
    }
  });
}
/** A resize only changes the displayed value. Commit a preference at the end of a user gesture. */
function wireDivider(axis) {
  const horizontal = axis === 'x',
    pref = splitPrefs[axis],
    split = $(horizontal ? 'splitter' : 'vsplitter');
  let dirty = false,
    drag = null;
  const adjust = value => {
    if (!(pref.space > 0)) return;
    pref.ratio = clamp(value, pref.min, pref.max) / pref.space;
    dirty = true;
    sizeVideo();
  };
  const finish = () => {
    if (dirty) storage.set(pref.key, pref.ratio ?? 'auto');
    dirty = false;
  };
  const reset = () => {
    pref.ratio = pref.initial;
    dirty = true;
    sizeVideo();
  };
  const coord = event => (horizontal ? event.clientX : event.clientY);
  split.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    split.focus();
    drag = { start: coord(event), value: pref.value, ratio: pref.ratio };
    split.setPointerCapture(event.pointerId);
  });
  split.addEventListener('pointermove', event => {
    if (drag && event.isPrimary) adjust(drag.value + coord(event) - drag.start);
  });
  split.addEventListener('pointercancel', () => {
    if (drag) {
      pref.ratio = drag.ratio;
      dirty = false;
      drag = null;
      sizeVideo();
    }
  });
  split.addEventListener('lostpointercapture', () => {
    drag = null;
    finish();
  });
  split.addEventListener('dblclick', () => {
    reset();
    finish();
  });
  const before = horizontal ? 'ArrowLeft' : 'ArrowUp',
    after = horizontal ? 'ArrowRight' : 'ArrowDown',
    keys = [before, after, 'Home', 'End', 'Enter'];
  split.addEventListener('keydown', event => {
    if (!keys.includes(event.key)) return;
    takeKey(event);
    if (event.key === 'Enter') {
      if (!event.repeat) reset();
      return;
    }
    const step = px(document.documentElement, 'fontSize');
    adjust(
      event.key === 'Home'
        ? pref.min
        : event.key === 'End'
          ? pref.max
          : pref.value + (event.key === before ? -step : step)
    );
  });
  split.addEventListener('keyup', event => {
    if (keys.includes(event.key)) finish();
  });
  split.addEventListener('blur', finish);
}
