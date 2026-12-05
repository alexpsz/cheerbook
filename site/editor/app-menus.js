// Popover menus: where one opens by its button (never over the player), how it closes, and what a modal does to the page.
import { $, root, state, position, transport, V, W } from '/editor/app.js';
import { closeMenu, finishClosing, clamp, motionLib, menuSize, px, closeOnChoice, dismissMenuOnEscape, menuItems } from '/editor/app-motion.js';
import { follow, syncFocus } from '/editor/app-lyrics.js';
import { cancelWordTap } from '/editor/app-wordtap.js';

function overlaps(a, b) {
  return b.width > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}
// A modal pauses the player. Dismiss a menu if a layout change puts it over the video.
export function syncModal() {
  const dialog = !!document.querySelector('dialog[open]');
  const frame = $('video-frame').getBoundingClientRect();
  for (const menu of document.querySelectorAll('.menu:popover-open')) {
    // The protected area is the final menu box, even during a sheet's entrance.
    const box = { left: menu.offsetLeft, top: menu.offsetTop, right: menu.offsetLeft + menu.offsetWidth, bottom: menu.offsetTop + menu.offsetHeight };
    if (overlaps(box, frame)) closeMenu(menu);
  }
  const closed = root.dataset.modal === 'open' && !dialog;
  root.dataset.modal = dialog ? 'open' : 'none';
  // On a phone the player's room comes back with the dialog gone: the list returns to the current line.
  if (closed && root.dataset.phone && state.ed) requestAnimationFrame(() => { follow.manualAt = -Infinity; syncFocus(position(), { force: true }); });
  if (dialog && transport.kind === 'video' && !transport.paused) transport.pause();
  if (dialog) cancelWordTap();
}

// The video's menu opens against its button, like every other menu: below it, or above when that is
// where the room is. It keeps off the video (the choices act on what is playing) but may lie over the
// panels and the transport beneath, and scrolls when the window is too short for all of it.
function videoMenuPosition(anchor, frame, viewport, width, height) {
  const gap = 8;
  let left = clamp(anchor.right - width, gap, Math.max(gap, viewport.width - width - gap));
  // Beside the player (a phone on its side) it keeps to its button's side of it, where there is the width.
  if (frame.width > 0 && anchor.left >= frame.right && left < frame.right + gap && frame.right + gap + width <= viewport.width - gap) left = frame.right + gap;
  const across = frame.width > 0 && left < frame.right && left + width > frame.left;
  let lo = anchor.bottom + gap, hi = viewport.height - gap;
  if (across && frame.top >= anchor.bottom) hi = Math.min(hi, frame.top - gap);
  const below = { left, top: lo, height: Math.max(0, hi - lo) };
  if (below.height >= height) return below;
  hi = anchor.top - gap; lo = gap;
  if (across && frame.bottom <= anchor.top) lo = Math.max(lo, frame.bottom + gap);
  const room = Math.max(0, hi - lo);
  const above = { left, top: hi - Math.min(room, height), height: Math.min(room, height) };
  if (room >= height) return above;
  return below.height >= above.height ? below : above;
}
// A menu too tall for its room scrolls, and what shows of it ends between two of its rows, never through a
// line of text: the height for `room`. It ends at the row itself, since a scrolling menu shows the
// next row in its bottom padding. Measured as menuSize() measures, by layout offsets: a closed menu is
// scaled down for its opening motion.
function wholeRows(menu, room) {
  Object.assign(menu.style, { visibility: 'hidden', display: 'block', maxHeight: 'none' });
  const end = px(menu, 'borderBottomWidth');
  let fits = 0;
  for (const row of menu.querySelectorAll(':scope > .menu-group > *')) {
    if (!row.offsetHeight) continue;
    let bottom = px(menu, 'borderTopWidth') + row.offsetHeight;
    for (let at = row; at && at !== menu; at = at.offsetParent) bottom += at.offsetTop;
    if (bottom + end <= room) fits = Math.max(fits, bottom);
  }
  Object.assign(menu.style, { visibility: '', display: '' });
  return fits ? fits + end : room;
}

/**
 * A menu (a popover) by its button, right-aligned to it, closed by any choice in it (except tools used
 * several times in a row), by Esc, a scroll or a resize. Keep all menus clear of the player, including on a single-column page.
 */
export function wireMenu(menu, button, { up = false, start = false, stay = false } = {}) {
  button.setAttribute('aria-expanded', 'false');
  // Safari keeps the closing menu in the top layer until its animation finishes.
  // Finish that close before the button's native toggle decides which way to go.
  button.addEventListener('click', () => finishClosing(menu));
  button.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    event.stopPropagation();
    finishClosing(menu);
    menu.showPopover();
  });
  // Where the menu goes and how tall it may be: false where there is no room for it at all.
  function place() {
    const at = button.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    if (menu.dataset.sheet) {
      delete menu.dataset.sheet;
      menu.style.right = '';
    }
    const menuWidth = parseFloat(getComputedStyle(menu).width);
    const setOrigin = (left, edge) => {
      if (menu.animate) menu.style.setProperty('--menu-origin', motionLib.menuOrigin(at, left, menuWidth, edge));
    };
    if (menu.id === 'video-more') {
      const wanted = menuSize(menu).height;
      const frame = $('video-frame').getBoundingClientRect();
      const fit = videoMenuPosition(at, frame, { width, height: window.innerHeight }, menuWidth, wanted);
      const chrome = px(menu, 'paddingTop') + px(menu, 'paddingBottom') + px(menu, 'borderTopWidth') + px(menu, 'borderBottomWidth');
      if (fit.height <= chrome) return false;
      setOrigin(fit.left,
        fit.top + Math.min(wanted, fit.height) / 2 < (at.top + at.bottom) / 2 ? 'bottom' : 'top');
      const height = wanted > fit.height ? wholeRows(menu, fit.height) : fit.height;
      // Above its button, cut to whole rows, it still ends by the button: the cut comes off its top.
      const top = fit.top + fit.height <= at.top ? fit.top + fit.height - height : fit.top;
      Object.assign(menu.style, { left: fit.left + 'px', top: top + 'px', bottom: 'auto', maxHeight: height + 'px' });
      return true;
    }
    // Phone menus rise from the bottom, clear of the player.
    const sheet = root.dataset.phone && ['more-menu', 'phone-language-menu', 'beat-menu', 'rate-menu'].includes(menu.id) ? V.sheetBox({ width, height: window.innerHeight }, $('video-frame').getBoundingClientRect()) : null;
    if (sheet) {
      menu.dataset.sheet = 'on';
      Object.assign(menu.style, { left: sheet.left + 'px', right: sheet.right + 'px', top: 'auto', bottom: '0px', maxHeight: sheet.maxHeight + 'px' });
      return true;
    }
    // A sheet is not measured: styling it once as a menu would start its entrance from the wrong place.
    const wanted = menuSize(menu).height;
    const room = W.menuRoom({ anchor: at, frame: $('video-frame').getBoundingClientRect(), viewport: { width, height: window.innerHeight }, width: menuWidth, start, up, needs: stay ? 0 : wanted });
    menu.style.left = room.left + 'px';
    if (room.floor - room.ceiling <= px(menu, 'paddingTop') + px(menu, 'paddingBottom') + px(menu, 'borderTopWidth') + px(menu, 'borderBottomWidth')) return false;
    setOrigin(room.left, up ? (room.bottom <= at.bottom ? 'bottom' : 'top') : room.top >= at.top ? 'top' : 'bottom');
    Object.assign(menu.style, up ? { top: 'auto', bottom: (window.innerHeight - room.bottom) + 'px' } : { bottom: 'auto', top: room.top + 'px' });
    menu.style.maxHeight = (wanted > room.height ? wholeRows(menu, room.height) : room.height) + 'px';
    return true;
  }
  menu.addEventListener('beforetoggle', event => {
    if (event.newState === 'open' && !place()) event.preventDefault();
  });
  // What an open menu holds can change under it (a video finishes loading while its menu is open): it is
  // placed again, so it still fits and is still cut between rows. A sheet from the bottom edge just scrolls.
  let grown = null;
  menu.addEventListener('toggle', event => {
    grown?.disconnect();
    if (event.newState !== 'open' || menu.dataset.sheet) return;
    grown = new ResizeObserver(() => { if (menu.matches(':popover-open')) place(); });
    for (const group of menu.children) grown.observe(group);
  });
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      dismissMenuOnEscape(event, menu, button);
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const choices = menuItems(menu);
    if (!choices.length) return;
    const index = choices.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
    event.preventDefault();
    event.stopPropagation();
    choices[next].focus();
  });
  menu.addEventListener('toggle', event => {
    const open = event.newState === 'open';
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      const choices = menuItems(menu);
      const selected = menu.popover === 'auto' && choices.find(choice => choice.getAttribute('aria-checked') === 'true' || choice.getAttribute('aria-current') === 'true');
      const first = selected || choices[0];
      if (first) first.focus();
    }
    syncModal();
  });
  closeOnChoice(menu, button);
}
