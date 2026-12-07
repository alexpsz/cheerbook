// Phone and desktop layout, tabs, timing controls and the stick row.
import { root, $, t, state, hasAudio, transport, W, VD } from '/editor/app.js';
import { syncMixHint } from '/editor/app-beat.js';
import { storage } from '/editor/dom.js';
import { clamp, px, motionOptions, motionLib, closeMenu } from '/editor/app-motion.js';
import { status, statusWord } from '/editor/app-status.js';
import { wireMenu } from '/editor/app-menus.js';
import { setupWatchToolbar } from '/editor/watch-toolbar.js';
import { setupVideoChoices } from '/editor/video-choices.js';
import { formatSignedStart } from '/editor/videostart.js';
import { dropHeld } from '/editor/app-members.js';
import { videoFits, loadVideo, currentVideoChoice, closeVideo, fileVideos, preferredVideo, platformName, videoKinds, fileVideoChoice, songStartOf, setMode } from '/editor/app-video.js';

export let videoChoices = null;
export let watchToolbar = null;

// Phones: watching has a layout of its own (one screen: the player, what is shouted now, the lyrics and
// a bar of large buttons), and a phone opens the page for watching (lib/lyricsview.js entryMode).
// A computer's window made as narrow keeps the computer's. The mode a visitor picks is kept for the tab.
const PHONE_LAYOUT = '(max-width: 540px), (max-height: 500px) and (pointer: coarse)';
const MODE_KEY = 'cheerbook.editor.mode.v1';

const media = query => (typeof matchMedia === 'function' ? matchMedia(query) : null);
export const phoneLayout = media(PHONE_LAYOUT);
export function phoneDevice() {
  const touch = media('(pointer: coarse) and (hover: none)');
  const shortSide = typeof screen === 'object' && screen ? Math.min(screen.width, screen.height) : Infinity;
  return !!(touch && touch.matches) && shortSide <= 500;
}
const shortcutTitles = [['undo','editor.toolbar.undoTitle'], ['redo','editor.toolbar.redoTitle'], ['tap-tempo','editor.beat.tapTempoTitle']];

/** Focuses a dialog's text field as it opens, on a computer only (see syncPhone). */
export function focusField(input, { select = false } = {}) {
  if (root.dataset.phone || !input) return;
  input.focus();
  if (select) input.select();
}

/**
 * whether the page is wider than tall because the device is held sideways. On a touch device the
 * page's own shape cannot say: a keyboard (or a browser's bars) in a browser that shrinks the page leaves
 * a portrait phone with a page shorter than it is wide, and the landscape layout would take over mid-typing.
 * So there the device's orientation decides; a window on a computer goes by its shape as before.
 */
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
    const button = $(id);
    const touchTitle = button.id === 'tap-tempo' ? t('editor.beat.tapTempoPhoneTitle') : button.getAttribute('aria-label');
    button.title = root.dataset.phone ? touchTitle : t(title);
  }
  // A phone's dialog opens with focus on itself: a text field focused at once would raise the
  // on-screen keyboard over half the sheet before anything is chosen. A computer focuses the first field.
  // Not every browser honours autofocus on the dialog itself: whatever showModal focused gives way
  // to the dialog in the same task, before the keyboard comes up.
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.toggleAttribute('autofocus', !!value);
    if (value) dialog.tabIndex = -1; else dialog.removeAttribute('tabindex');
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

export const chosenMode = {
  get() { try { return sessionStorage.getItem(MODE_KEY); } catch { return null; } },
  set(mode) { try { sessionStorage.setItem(MODE_KEY, mode); } catch { /* kept for this page only */ } },
};

// Ratios refer to the space shared by the two panes, excluding the controls between them.
const STICKS_KEY = 'cheerbook.editor.sticks.v1';
const splitPrefs = {
  x: { key: 'cheerbook.editor.column-ratio.v2', initial: 0.46 },
  y: { key: 'cheerbook.editor.video-ratio.v2', initial: null },
};
function loadSplit(axis, space) {
  const pref = splitPrefs[axis];
  if (pref.ratio === undefined) {
    const saved = storage.get(pref.key);
    const old = Number(storage.get(axis === 'x' ? 'cheerbook.editor.split.v1' : 'cheerbook.editor.video-height.v1'));
    const legacy = old / (axis === 'x' ? 100 : space);
    pref.ratio = saved > 0 && saved <= 1 ? saved
      : saved == null && old > 0 ? Math.min(1, legacy) : pref.initial;
    // convert legacy pixels once, while the original usable height is known.
    if (axis === 'y' && saved == null && old > 0 && space > 0) storage.set(pref.key, pref.ratio);
  }
  return pref.ratio;
}
function showSplit(axis, space, min, max, autoSize) {
  const pref = splitPrefs[axis];
  const ratio = loadSplit(axis, space);
  const value = clamp(ratio === null ? autoSize : ratio * space, min, max);
  Object.assign(pref, { space, min, max, value });
  const handle = $(axis === 'x' ? 'splitter' : 'vsplitter');
  for (const [name, n] of Object.entries({ min, max, now: value })) handle.setAttribute('aria-value' + name, String(Math.round(n)));
  handle.setAttribute('aria-valuetext', t(axis === 'x' ? 'editor.layout.columnWidth' : 'editor.layout.videoHeight', { px: Math.round(value) }));
  return value;
}

function workRoom() {
  let above = $('workarea').previousElementSibling;
  while (above && !above.getClientRects().length) above = above.previousElementSibling;
  const top = above ? above.getBoundingClientRect().bottom + window.scrollY : root.getBoundingClientRect().top + window.scrollY;
  return window.innerHeight - top - 2 * px(root, 'rowGap') - document.querySelector('.ed-dock').offsetHeight
    - px(document.querySelector('main'), 'paddingBottom');
}
/** A length editor.css gives a custom property, in pixels (it writes them in rem or px). */
function lengthVar(element, name) {
  const value = getComputedStyle(element).getPropertyValue(name).trim();
  return (parseFloat(value) || 0) * (value.endsWith('rem') ? px(document.documentElement, 'fontSize') : 1);
}

// Measure the normal grid before paint, even after a previous resize moved the band or the bar to
// the right. Its scroll height includes wrapped timing controls and other grid rows.
// Short of room under the player (Safari on an iPhone held sideways, its toolbar and tab bar showing), what
// is shouted now moves to the head of the lyrics' column first. The bar leaves the foot for that column only
// when the page would still run over: the player, at the least height its platform takes, and the bar cannot
// stack, or the timing tools left open fill the lyrics' column above the bar; it comes back as they close.
export function syncPhoneWatchRows(timingBar, player, watchBar) {
  root.removeAttribute('data-ph-bar-right');
  root.removeAttribute('data-ph-band-right');
  if (root.dataset.phone) root.style.setProperty('--ph-timing-h', timingBar.getBoundingClientRect().height + 'px');
  else root.style.removeProperty('--ph-timing-h');
  if (root.dataset.phone !== 'wide' || root.dataset.mode !== 'watch' || root.dataset.video !== 'frame') return;
  const height = player.getBoundingClientRect().height;
  if (!height) return;
  const available = root.clientHeight - px(root, 'paddingTop');
  const bar = watchBar.getBoundingClientRect().height;
  const overflows = () => root.scrollHeight > root.clientHeight;
  if (height + lengthVar(root, '--ph-band-row') + bar <= available && !overflows()) return;
  root.setAttribute('data-ph-band-right', '');
  if (height + bar <= available && !overflows()) return;
  root.removeAttribute('data-ph-band-right');
  root.setAttribute('data-ph-bar-right', '');
}

export function sizeVideo() {
  const work = $('workarea'), left = $('left-column'), panel = $('video-panel'), bar = $('timing-bar');
  const hasPlayer = !panel.hidden && root.dataset.video === 'frame';
  const watching = root.dataset.mode === 'watch';
  // Watching with a player, the page may grow past its usual measure (editor.css) to what the player at the full
  // height of its row, the gap and the list at its own width (--watch-list-w) need, so a big monitor leaves no
  // band of blank under the player. Editing and the phone layouts keep the measure.
  const wrap = root.closest('.wrap');
  if (watching && hasPlayer && !root.dataset.phone) {
    document.documentElement.style.setProperty('--watch-page-want', Math.ceil(workRoom() * 16 / 9 + px(work, 'columnGap')
      + lengthVar(root, '--watch-list-w') + px(wrap, 'paddingLeft') + px(wrap, 'paddingRight')) + 'px');
  } else document.documentElement.style.removeProperty('--watch-page-want');
  const width = root.clientWidth;
  const frame = $('video-frame');
  if (state.deferredVideo && videoFits() && !hasAudio() && !state.audioURL) {
    const choice = state.deferredVideo;
    loadVideo(choice.link, choice);
    return;
  }
  // Keep the alignment until the viewport can fit this player again.
  if (hasPlayer && state.video && width > 0 && !videoFits()) {
    const video = state.video;
    state.deferredVideo = currentVideoChoice(video);
    state.notice = 'community';
    const tapping = !!state.wordTap;
    const wasPlaying = !transport.paused;
    if (wasPlaying) transport.pause();
    closeVideo({ quiet: true, keepWordTap: tapping });
    if (tapping && wasPlaying) transport.play().catch(() => status(statusWord('editor.status.video.resumeTapping'), true));
    status(statusWord(tapping ? 'editor.status.video.narrowKeepTaps' : 'editor.status.video.narrowClosed'), true);
    return;
  }
  // Phone layouts size the player in the stylesheet.
  if (root.dataset.phone) {
    Object.assign(root.dataset, { layout: 'page', stacked: 'false' });
    bar.style.width = '';
    work.style.removeProperty('--left-w');
    panel.style.removeProperty('--video-w');
    return;
  }
  const previous = root.dataset.stacked === 'true' ? 'bench' : root.dataset.layout; // a page chosen for the player (below) still fits the bench
  const rem = px(document.documentElement, 'fontSize');
  const room = workRoom();
  // Watching, the player has a measure of its own (--watch-player-w; the frame itself has max-width: none).
  const minHeight = px(frame, 'minHeight'), cap = (watching ? lengthVar(root, '--watch-player-w') : px(frame, 'maxWidth')) || Infinity;
  const minPlayer = Math.ceil(minHeight * 16 / 9);
  const minLeft = Math.max(22 * rem, hasPlayer ? minPlayer : 0), minLyrics = 24 * rem;
  const gutter = watching ? px(work, 'columnGap') : px($('splitter'), 'width');
  const space = width - gutter;
  // Beside the list, up to its measure the player comes first and the list gives way down to its minimum; past it
  // the list keeps its own width (--watch-list-w) and the player takes the rest, as tall as its row allows.
  const beside = watching && hasPlayer ? Math.max(cap, space - lengthVar(root, '--watch-list-w')) : cap;
  const wide = W.fitsBench(width, Infinity, minLeft + minLyrics + gutter, 0, previous);
  const hasPanel = !watching || !panel.hidden;
  let column = width;
  if (wide && hasPanel) {
    column = watching ? Math.min(beside, room * 16 / 9, space - minLyrics) : showSplit('x', space, minLeft, space - minLyrics);
  }

  // Wrap controls before allocating height. In watch mode the controls keep this compact width
  // even as the video grows, so assigning the rest to lyrics cannot wrap the controls again.
  bar.style.width = wide && !panel.hidden ? (watching && hasPlayer ? minLeft : column) + 'px' : '';
  const timing = panel.hidden || bar.hidden ? 0 : bar.offsetHeight + (hasPlayer ? px(panel, 'rowGap') : 0);
  const split = $('vsplitter');
  const splitHeight = px(split, 'height') + px(split, 'marginTop') + px(split, 'marginBottom');
  const between = watching || panel.hidden ? 0 : px(left, 'rowGap') * (hasPlayer ? 2 : 1) + (hasPlayer ? splitHeight : 0);
  const usable = room - timing - between;
  const tabs = $('side-tabs');
  const tabList = document.querySelector('.tab-list');
  const sideRail = getComputedStyle(tabList).flexDirection === 'column';
  tabList.setAttribute('aria-orientation', sideRail ? 'vertical' : 'horizontal');
  const panelBorder = px(tabs, 'borderTopWidth') + px(tabs, 'borderBottomWidth');
  const controls = tabList.offsetHeight + document.querySelector('.issues-bar > summary').offsetHeight + px($('issues-bar'), 'borderTopWidth');
  const pages = document.querySelector('.tab-panels');
  const panelPadding = px(pages, 'paddingTop') + px(pages, 'paddingBottom');
  const panelSpace = content => panelBorder + (sideRail ? Math.max(controls, content) : controls + content);
  const minPanel = watching ? 0 : panelSpace(4 * rem);
  const preferredPanel = panelSpace(panelPadding + 13 * rem);
  const fits = wide && W.fitsBench(width, room, minLeft + minLyrics + gutter,
    Math.max(8 * rem, timing + between + minPanel + (hasPlayer ? minPlayer * 9 / 16 : 0)), previous);
  const bench = fits && !(watching && hasPlayer && W.stacksPlayer({ full: Math.min(width, cap), beside: column, room, list: 16 * rem, stacked: root.dataset.stacked === 'true' }));
  Object.assign(root.dataset, { layout: bench ? 'bench' : 'page', stacked: String(fits && !bench) });
  if (bench && hasPanel && !(watching && hasPlayer)) work.style.setProperty('--left-w', column + 'px');
  if (!bench || !watching || !hasPlayer) bar.style.width = '';
  if (!hasPlayer) { panel.style.removeProperty('--video-w'); return; }

  let videoWidth;
  if (bench) {
    const maxHeight = Math.min(column, beside) * 9 / 16;
    const height = watching ? Math.min(maxHeight, usable) : showSplit('y', usable, minPlayer * 9 / 16, Math.min(maxHeight, usable - minPanel), usable - preferredPanel);
    videoWidth = Math.min(column, height * 16 / 9);
    if (watching) work.style.setProperty('--left-w', Math.max(minLeft, videoWidth) + 'px');
  } else {
    const gap = px(root, 'rowGap');
    const minLines = 6 * rem;
    const atPageWidth = (bar.hidden ? 0 : bar.offsetHeight + px(panel, 'rowGap')) + px(panel, 'paddingBottom');
    const available = room - atPageWidth - (watching ? minLines + gap : 0);
    const height = watching ? available : Math.min(window.innerHeight * 0.35, available);
    videoWidth = Math.min(width, cap, Math.max(minPlayer, height * 16 / 9));
    // A short viewport must be able to scroll the entire player away to reach the controls.
    root.dataset.pinVideo = String(room >= atPageWidth + Math.max(minHeight, videoWidth * 9 / 16) + minLines + gap);
    if (watching) root.style.setProperty('--watch-lyrics-h', Math.max(minLines,
      room - atPageWidth - Math.max(minHeight, videoWidth * 9 / 16) - gap) + 'px');
  }
  panel.style.setProperty('--video-w', videoWidth + 'px');
}

const TABS = ['selected', 'members', 'mix'];
// Between selections a single paper surface moves beneath the labels. At rest the actual
// button paints its original border radius at the native subpixel position.
const tabList = document.querySelector('.tab-list');
let tabSlider;
function wireTabSlider() {
  tabSlider = document.createElement('span');
  tabSlider.className = 'tab-slider';
  tabSlider.setAttribute('aria-hidden', 'true');
  tabList.prepend(tabSlider);
  // Keep the rounded panel's original clipping layer. A viewport-positioned slider yields
  // to the real button if scrolling or resizing moves its destination during the short trip.
  window.addEventListener('scroll', event => {
    if (tabMove && (event.target === document || event.target.contains?.(tabList))) stopTabMove();
  }, true);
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
  const target = selected.getBoundingClientRect();
  const delta = motionLib.tabTransform(from, target);
  if (!delta) return;
  Object.assign(tabSlider.style, { left: target.left + 'px', top: target.top + 'px',
    width: target.width + 'px', height: target.height + 'px' });
  tabList.dataset.sliding = '';
  tabMove = tabSlider.animate([{ transform: `translate(${delta.x}px, ${delta.y}px) scale(${delta.scaleX}, ${delta.scaleY})` },
    { transform: 'none' }], options);
  const move = tabMove;
  move.onfinish = () => { if (move === tabMove) stopTabMove(); };
}
/** The left column's panel: "这一条", "成员" or "MIX". */
export function showTab(name, { focus = false } = {}) {
  const previous = tabSlider && tabList.querySelector('[aria-selected="true"]');
  const next = $('tab-' + name);
  const from = previous && previous !== next && !root.dataset.phone
    ? (tabMove ? tabSlider : previous).getBoundingClientRect() : null;
  for (const tab of TABS) {
    const on = tab === name;
    $(`tab-${tab}`).setAttribute('aria-selected', String(on));
    $(`tab-${tab}`).tabIndex = on ? 0 : -1;
    $(`panel-${tab}`).hidden = !on;
  }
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
  for (const tab of $('ph-seg').children) {
    const selected = tab.dataset.seg === name;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (selected && focus) tab.focus();
  }
  if (name !== 'sticks') {
    $('issues-bar').open = false;
    showTab(name);
    $('panel-' + name).parentElement.scrollTop = 0;
  }
}

// Move the live controls (including their event listeners) and put them back in exactly the
// original order when leaving phone making. Rotation changes only the grid, so the
// active segment, controls and their listeners stay in place.
const phoneHomes = new Map();
export function syncPhoneMaking({ layoutChanged = false } = {}) {
  const making = !!root.dataset.phone && root.dataset.mode === 'edit' && !root.dataset.empty;
  const moveControls = making !== !!root.dataset.phSeg;
  if ((layoutChanged || moveControls) && state.held.size) dropHeld(t('editor.status.recording.cancelled'), 'done');
  if (layoutChanged || moveControls) finishPhoneFold();
  if (!moveControls) {
    if (making && layoutChanged) syncPhoneFold();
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
  for (const id of ['song-fields', 'submission-history', 'welcome', 'notice']) {
    moveBefore($(id), $('timeline-title'));
  }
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
  const rail = root.dataset.sticks !== 'collapsed' && root.dataset.phone === 'wide' && !!root.dataset.phSeg && root.dataset.phSeg !== 'sticks';
  const seg = $('ph-seg'), orientation = rail ? 'vertical' : 'horizontal';
  if (seg.getAttribute('aria-orientation') !== orientation) {
    // 换方向时先关掉滑块过渡，读一次样式让新位置生效，下一帧再恢复同方向内的滑动。
    seg.dataset.segFlip = '';
    seg.setAttribute('aria-orientation', orientation);
    getComputedStyle(seg, '::before').transform;
    requestAnimationFrame(() => delete seg.dataset.segFlip);
  }
  $('ph-fold').setAttribute('aria-expanded', String(expanded));
  $('ph-fold').setAttribute('aria-label', t(expanded ? 'editor.phone.foldClose' : 'editor.phone.foldOpen'));
}

// The phone header is hidden. Lend its actual menu to the editor sheet while it
// is open so locale bindings, available choices and the Auto note stay live.
function wirePhoneLanguage() {
  const menu = document.querySelector('[data-locale-menu]');
  if (!menu || menu.hidden || !globalThis.CBLocale?.choose) return;
  const button = $('phone-language'), sheet = $('phone-language-menu');
  const home = document.createComment('locale-menu');
  menu.before(home);
  button.hidden = false;
  wireMenu(sheet, button);
  // Only the field being edited when the globe is pressed is returned to. Pressing comes before
  // the focus moves, so the field and its selection are read here; arriving from any other
  // control, or by keyboard, leaves nothing to restore.
  let field = null, range = null, held = null;
  const away = () => button.focus({ preventScroll: true });
  button.addEventListener('pointerdown', () => {
    const el = document.activeElement;
    field = el && el.matches('input, textarea, select') ? el : null;
    range = field && typeof field.selectionStart === 'number' ? [field.selectionStart, field.selectionEnd, field.selectionDirection] : null;
  });
  sheet.addEventListener('beforetoggle', event => {
    // Closed any way (a choice, Esc, a tap outside): the next opening starts from nothing.
    // Said here, not on "toggle", which arrives later and merges a quick close and reopen.
    if (event.newState === 'closed') {
      held?.removeEventListener('focus', away);
      field = range = held = null;
    }
    if (event.newState !== 'open' || event.defaultPrevented) return;
    sheet.append(menu);
    menu.open = true;
    // Safari on a phone leaves the field focused when a button is tapped, so its keyboard stays
    // up and covers this sheet. The globe takes the focus while the sheet is open; a keyboard
    // that was mid-word hands the focus back as it commits the word, so that is turned away too.
    if (!field) return;
    held = field;
    held.addEventListener('focus', away);
    // That keyboard commits the word as the field is left, without ending the composition: the
    // field's own "compositionend" handler is what takes its text, so it is told here.
    held.addEventListener('blur', event => event.target.dispatchEvent(new Event('compositionend', { bubbles: true })), { once: true });
    away();
  });
  sheet.addEventListener('toggle', event => {
    if (event.newState === 'closed' && menu.parentElement === sheet) {
      menu.open = false;
      home.after(menu);
    }
  });
  function finish() {
    const to = field, select = range;
    field = range = null;
    sheet.hidePopover();
    const target = to?.isConnected && to.checkVisibility() && !to.disabled ? to : button;
    target.focus({ preventScroll: true });
    if (target === to && select) to.setSelectionRange(...select);
  }
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !sheet.matches(':popover-open')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    finish();
  }, true);
  sheet.addEventListener('click', event => {
    const choice = event.target.closest('[data-locale-choice]');
    if (!choice) return;
    // The public chooser owns persistence and in-place switching. The editor
    // owns dismissal and focus here, including when the pack loads asynchronously.
    event.preventDefault();
    event.stopImmediatePropagation();
    globalThis.CBLocale.choose(choice.dataset.localeChoice);
    finish();
  }, true);
}

/** The song line, the "更多" menu, the panel tabs, the column divider and the timing bar's button. */
export function wireLayout() {
  const fields = $('song-fields'), summary = $('song-summary');
  const showFields = open => {
    fields.hidden = !open;
    summary.setAttribute('aria-expanded', String(open));
    if (open) $('song-title').focus(); else summary.focus();
  };
  summary.addEventListener('click', () => showFields(fields.hidden));
  $('song-done').addEventListener('click', () => showFields(false));
  fields.addEventListener('keydown', event => { if (event.key === 'Escape' || (event.key === 'Enter' && event.target.tagName === 'INPUT')) { event.preventDefault(); event.stopPropagation(); showFields(false); } });

  wirePhoneLanguage();
  wireMenu($('more-menu'), $('more-button'));
  watchToolbar = setupWatchToolbar({ $, root });
  wireMenu($('video-more'), $('video-more-button'));
  wireMenu($('beat-menu'), $('beat-button'), { up: true });
  wireMenu($('rate-menu'), $('rate'), { up: true });
  videoChoices = setupVideoChoices({ $, t, root, state, VD, W, fileVideos, preferredVideo, platformName, videoKinds, fileVideoChoice, loadVideo, wireMenu });
  wireTabSlider();
  wireSticksRow();
  if (root.dataset.phone) syncPhoneMaking();
  $('ph-fold').addEventListener('click', () => $('sticks-toggle').click());
  for (const tab of $('ph-seg').children) tab.addEventListener('click', () => phoneSeg(tab.dataset.seg));
  $('ph-seg').addEventListener('keydown', event => {
    const tabs = [...event.currentTarget.children], at = tabs.indexOf(event.target);
    if (at < 0) return;
    const vertical = event.currentTarget.getAttribute('aria-orientation') === 'vertical';
    const next = event.key === 'ArrowRight' || (vertical && event.key === 'ArrowDown');
    const prev = event.key === 'ArrowLeft' || (vertical && event.key === 'ArrowUp');
    const to = next ? (at + 1) % tabs.length : prev ? (at + tabs.length - 1) % tabs.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
    if (to === null) return;
    event.preventDefault();
    event.stopPropagation();
    phoneSeg(tabs[to].dataset.seg, { focus: true });
  });
  wireDivider('x');
  wireDivider('y');

  for (const name of TABS) $(`tab-${name}`).addEventListener('click', () => showTab(name));
  document.querySelector('.tab-list').addEventListener('keydown', event => {
    const at = TABS.findIndex(name => $(`tab-${name}`) === document.activeElement);
    if (at < 0) return;
    const vertical = event.currentTarget.getAttribute('aria-orientation') === 'vertical';
    const next = event.key === 'ArrowRight' || (vertical && event.key === 'ArrowDown');
    const prev = event.key === 'ArrowLeft' || (vertical && event.key === 'ArrowUp');
    const to = next ? (at + 1) % TABS.length : prev ? (at + TABS.length - 1) % TABS.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : null;
    if (to === null) return;
    // Handled here: the editor's own arrow keys (seek) must not also run.
    event.preventDefault();
    event.stopPropagation();
    showTab(TABS[to], { focus: true });
  });

  wireTiming();
  // The menu was placed for the window as it was; a resize closes it rather than leave it anywhere (over the player).
  for (const type of ['resize', 'scroll']) window.addEventListener(type, () => { for (const menu of document.querySelectorAll('.menu:popover-open')) closeMenu(menu); }, { passive: true });
}

// The timing bar is each mode's own: making, it is open until closed for the
// visit; watching, it is folded away so the player can grow, unless the viewer opened it there once
// (remembered in this browser).
const TIMING_WATCH_KEY = 'cheerbook.editor.timing-watch.v1';
let timingEditOpen = true;
let timingWatchOpen = storage.get(TIMING_WATCH_KEY) === true;

export function syncTiming() {
  const video = state.video;
  const hasFrame = root.dataset.video === 'frame';
  const watching = root.dataset.mode === 'watch';
  // A phone watching keeps it in "⋯", except while the video loads or a YouTube video has no start yet.
  const settling = watching && !!root.dataset.phone && hasFrame && !!video && video.timingOpen !== false
    && (video.loading === true || (VD.followsByAPI({ platform: video.mode }) && video.marked !== true));
  const open = !hasFrame || settling || (video?.mode === 'bilibili' && !video.synced ? video.timingOpen !== false
    : watching ? timingWatchOpen : timingEditOpen);
  root.dataset.timing = open ? 'open' : 'collapsed';
  $('video-timing').hidden = !open;
  videoChoices?.place(open);
  const toggle = $('timing-toggle');
  // Watching, a folded bar is gone altogether: the "更多" menu's timing entry (below) opens it again.
  $('timing-bar').hidden = watching && !open;
  toggle.hidden = !hasFrame;
  toggle.setAttribute('aria-expanded', String(open));
  const start = songStartOf(video);
  const value = start === null ? '' : formatSignedStart(start);
  const caption = value ? t('editor.timing.captionWithStart', { start: value }) : t('editor.timing.label');
  $('timing-caption').textContent = open ? t('editor.timing.fold') : caption;
  toggle.title = t(open ? 'editor.timing.collapse' : 'editor.timing.expand');
  toggle.setAttribute('aria-label', value
    ? t(open ? 'editor.timing.expandedFrom' : 'editor.timing.collapsedFrom', { start: value })
    : t(open ? 'editor.timing.expanded' : 'editor.timing.collapsed'));
  $('phone-menu-timing').hidden = !hasFrame;
  $('phone-timing').textContent = open ? t('editor.timing.collapse') : caption;
  $('phone-timing').setAttribute('aria-expanded', String(open));
}

function wireTiming() {
  const toggle = $('timing-toggle');
  toggle.addEventListener('click', () => {
    const open = $('video-timing').hidden;
    if (state.video?.mode === 'bilibili' && !state.video.synced) state.video.timingOpen = open;
    else if (root.dataset.mode === 'watch') {
      // A phone opens it by itself while a YouTube start is unset; folded by hand, it stays folded.
      if (state.video && root.dataset.phone) state.video.timingOpen = open;
      timingWatchOpen = open;
      storage.set(TIMING_WATCH_KEY, open);
    } else timingEditOpen = open;
    syncTiming();
    sizeVideo();
  });
  function foldOnEscape(event) {
    if (event.key !== 'Escape' || toggle.hidden || $('video-timing').hidden) return;
    event.preventDefault();
    event.stopPropagation();
    toggle.click();
    toggle.focus();
  }
  $('timing-bar').addEventListener('keydown', foldOnEscape);
  toggle.addEventListener('keydown', foldOnEscape);
}

export function wireModeSwitch() {
  for (const mode of ['edit', 'watch']) {
    const button = $('mode-' + mode);
    button.addEventListener('click', () => {
      chosenMode.set(mode);
      if (root.dataset.mode !== mode) setMode(mode === 'watch');
    });
    button.addEventListener('keydown', event => {
      const keys = root.dataset.folded === undefined ? ['ArrowLeft', 'ArrowRight', 'Home', 'End'] : ['ArrowLeft', 'ArrowRight']; // folded into the "更多" menu, Home and End are the menu's own
      if (!keys.includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation(); // The same arrows seek from the editor surface.
      const next = event.key === 'Home' ? 'edit' : event.key === 'End' ? 'watch' : mode === 'edit' ? 'watch' : 'edit';
      const target = $('mode-' + next);
      target.focus();
      target.click();
    });
  }
}

// Pack natural button widths in DOM order, just as flex-wrap starts a new line.
function sticksFitRows(widths, gap, available, maxRows) {
  let rows = 0, used = 0;
  for (const width of widths) {
    if (width > available) return false;
    if (!rows || used + gap + width > available) {
      if (++rows > maxRows) return false;
      used = width;
    } else used += gap + width;
  }
  return true;
}

// Two even rows of equal columns, when the widest key fits a column; null otherwise (then the keys
// wrap in order, each at least its natural width).
function sticksGridColumns(widths, gap, available) {
  const columns = Math.ceil(widths.length / 2);
  if (columns < 2) return null;
  return columns * Math.max(...widths) + (columns - 1) * gap <= available ? columns : null;
}

function sticksPerPage(widths, gap, available, rem) {
  if (!widths.length) return 0;
  const widest = clamp(Math.max(...widths), 5.5 * rem, 10 * rem);
  return Math.max(1, Math.min(widths.length, Math.floor((available + gap) / (widest + gap))));
}

const stickPageStride = box => box.getBoundingClientRect().width + px(box, 'columnGap');
function scrollStickPage(box, page) {
  // The scrollport clamps the last, possibly overlapping page against its right edge.
  box.scrollTo({ left: page * stickPageStride(box), behavior: 'instant' });
}

// Keep the Tab stops even for clipped keys. A focused key reveals itself synchronously.
function syncStickEdge(box, focused) {
  const bounds = box.getBoundingClientRect();
  if (box.dataset.layout === 'pages') {
    if (focused) {
      const rect = focused.getBoundingClientRect();
      // Some browsers have already scrolled the focused key into view at a partial-page offset.
      const stride = stickPageStride(box);
      const aligned = Math.abs(box.scrollLeft - Math.round(box.scrollLeft / stride) * stride) <= 0.5
        || box.scrollLeft + box.clientWidth >= box.scrollWidth - 1;
      if (!aligned || rect.left < bounds.left - 0.5 || rect.right > bounds.right + 0.5) {
        const index = Array.prototype.indexOf.call(box.children, focused);
        if (index >= 0) scrollStickPage(box, Math.floor(index / Number(box.dataset.pageSize)));
      }
    }
    return;
  }
  if (focused) {
    const rect = focused.getBoundingClientRect();
    if (rect.left < bounds.left || rect.right > bounds.right) box.scrollBy({ left: rect.left - bounds.left, behavior: 'instant' });
  }
  for (const key of box.querySelectorAll('.stick')) {
    const rect = key.getBoundingClientRect();
    key.classList.toggle('clipped', rect.left < bounds.left - 0.5 || rect.right > bounds.right + 0.5);
  }
}
function pageSticks(box, forward) {
  if (box.dataset.layout === 'pages') {
    const page = Math.ceil((box.scrollLeft - 0.5) / stickPageStride(box));
    scrollStickPage(box, page + (forward ? 1 : -1));
    return;
  }
  const keys = [...box.querySelectorAll('.stick')];
  const { left, right } = box.getBoundingClientRect();
  // Start the next page at the first unseen key; end the previous one immediately before this page.
  const rects = keys.map(key => key.getBoundingClientRect());
  const previous = rects.findLast(rect => rect.left < left - 0.5);
  const target = forward ? rects.find(rect => rect.right > right + 0.5)
    : previous && rects.find(rect => rect.left >= previous.right - (right - left) - 0.5);
  if (target) box.scrollBy({ left: target.left - left, behavior: 'instant' });
}
// Measure against the space the row would have with both arrows folded. Otherwise the
// arrows' own width can keep them visible after the last key already fits.
function needsStickPages(portWidth, contentWidth, arrowSpace) {
  return contentWidth > portWidth + arrowSpace + 1;
}
function layoutMemberSticks(members, prev, next, recovered) {
  const gap = px(members, 'columnGap');
  const available = members.getBoundingClientRect().width + recovered;
  const previousPage = members.dataset.layout === 'pages'
    ? Math.ceil((members.scrollLeft - 0.5) / stickPageStride(members)) : 0;
  const firstKey = previousPage * (Number(members.dataset.pageSize) || 0);
  // Measure the original max-content buttons, even after a wrapped or equal-width layout.
  delete members.dataset.layout;
  const keys = [...members.children];
  const widths = keys.map(key => px(key, 'width'));
  const oneRow = sticksFitRows(widths, gap, available, 1);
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
    const port = members.getBoundingClientRect().width;
    const n = sticksPerPage(widths, gap, port, px(document.documentElement, 'fontSize'));
    members.style.setProperty('--stick-width', `calc((100% - ${(n - 1) * gap}px) / ${n})`);
    members.dataset.pageSize = String(n);
    members.dataset.layout = 'pages';
    scrollStickPage(members, Math.floor(firstKey / n));
  }
}

function wireSticksRow() {
  const row = $('stick-row'), all = $('sticks'), members = $('member-sticks'), prev = $('sticks-prev'), next = $('sticks-next'), toggle = $('sticks-toggle');
  // CSS pins the three kind keys in their own column where there is room. On a phone all keys scroll together.
  const scroller = () => getComputedStyle(members).display === 'contents' ? all : members;
  const syncEdges = () => {
    const box = scroller();
    prev.disabled = box.scrollLeft <= 0.5;
    next.disabled = box.scrollLeft + box.clientWidth >= box.scrollWidth - 1;
    syncStickEdge(box);
  };
  const sync = () => {
    const box = scroller();
    if (!box.clientWidth) {
      prev.hidden = true; next.hidden = true;
      if (box === members) for (const key of all.querySelectorAll('.clipped')) key.classList.remove('clipped');
      return;
    }
    const beside = !prev.hidden && getComputedStyle(row).display === 'flex';
    const recovered = beside ? prev.offsetWidth + next.offsetWidth + 2 * px(row, 'columnGap') : 0;
    if (box === members && !root.dataset.phone && root.dataset.mode === 'edit') {
      layoutMemberSticks(members, prev, next, recovered);
      for (const key of all.querySelectorAll('.clipped')) key.classList.remove('clipped');
    } else {
      delete members.dataset.layout;
      const over = needsStickPages(box.clientWidth, box.scrollWidth, recovered);
      prev.hidden = !over; next.hidden = !over;
      if (box === members) {
        for (const key of $('kind-sticks').children) key.classList.remove('clipped');
        $('word-tap').classList.remove('clipped');
      }
    }
    syncEdges();
  };
  prev.addEventListener('click', () => pageSticks(scroller(), false));
  next.addEventListener('click', () => pageSticks(scroller(), true));
  for (const box of [all, members]) box.addEventListener('scroll', syncEdges, { passive: true });
  all.addEventListener('focusin', event => {
    const box = scroller();
    if (box.contains(event.target)) syncStickEdge(box, event.target);
  });
  const observer = new ResizeObserver(() => {
    sync();
    const box = scroller();
    if (box.contains(document.activeElement)) syncStickEdge(box, document.activeElement);
  });
  for (const box of [all, members, row]) observer.observe(box);
  document.fonts?.addEventListener('loadingdone', () => { if (!root.dataset.phone) sync(); });
  new MutationObserver(sync).observe(all, { childList: true, subtree: true });
  const show = (open, save = true) => {
    const phone = !!root.dataset.phone && !!root.dataset.phSeg;
    const panel = root.dataset.phSeg === 'sticks' ? row : $('side-tabs');
    if (phone && !open && panel.contains(document.activeElement)) $('ph-fold').focus();
    toggle.setAttribute('aria-expanded', String(open));
    if (open) root.dataset.sticks = 'open';
    syncPhoneFold();
    const options = phone && save && panel.animate ? motionOptions('enter') : null;
    if (!options?.duration || !panel.clientHeight) finishPhoneFold();
    else {
      if (foldMove) foldMove.reverse();
      else {
        const frames = [{ transform: 'translateY(40%)', opacity: 0 }, { transform: 'none', opacity: 1 }];
        foldMove = panel.animate(open ? frames : frames.reverse(), { ...options, fill: 'both' });
        const move = foldMove;
        move.onfinish = () => { if (move === foldMove) finishPhoneFold(); };
      }
    }
    toggle.textContent = t(open ? 'editor.sticks.collapse' : 'editor.sticks.expand');
    if (save) storage.set(STICKS_KEY, open ? 'open' : 'collapsed');
    requestAnimationFrame(sync);
  };
  show(storage.get(STICKS_KEY) !== 'collapsed', false);
  toggle.addEventListener('click', () => show(!sticksOpen()));
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', event => {
    if (event.matches) { finishPhoneFold(); stopTabMove(); }
  });
}

/** A resize only changes the displayed value. Commit a preference at the end of a user gesture. */
function wireDivider(axis) {
  const horizontal = axis === 'x', pref = splitPrefs[axis];
  const split = $(horizontal ? 'splitter' : 'vsplitter');
  let dirty = false, drag = null;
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
  const reset = () => { pref.ratio = pref.initial; dirty = true; sizeVideo(); };
  const coord = event => horizontal ? event.clientX : event.clientY;
  split.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    split.focus();
    drag = { start: coord(event), value: pref.value, ratio: pref.ratio };
    split.setPointerCapture(event.pointerId);
  });
  split.addEventListener('pointermove', event => { if (drag && event.isPrimary) adjust(drag.value + coord(event) - drag.start); });
  split.addEventListener('pointercancel', () => {
    if (drag) { pref.ratio = drag.ratio; dirty = false; drag = null; sizeVideo(); }
  });
  split.addEventListener('lostpointercapture', () => { drag = null; finish(); });
  split.addEventListener('dblclick', () => { reset(); finish(); });
  const before = horizontal ? 'ArrowLeft' : 'ArrowUp', after = horizontal ? 'ArrowRight' : 'ArrowDown';
  const keys = [before, after, 'Home', 'End', 'Enter'];
  split.addEventListener('keydown', event => {
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Enter') { if (!event.repeat) reset(); return; }
    const step = px(document.documentElement, 'fontSize');
    adjust(event.key === 'Home' ? pref.min : event.key === 'End' ? pref.max : pref.value + (event.key === before ? -step : step));
  });
  split.addEventListener('keyup', event => { if (keys.includes(event.key)) finish(); });
  split.addEventListener('blur', finish);
}
