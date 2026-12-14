// Popover menus: where one opens by its button (never over the player), how it closes, and what a modal does to the page.
import { $, root, state, position, transport, V, W } from '/editor/app.js';
import {
  takeKey,
  closeMenu,
  finishClosing,
  clamp,
  motionLib,
  menuSize,
  px,
  closeOnChoice,
  dismissMenuOnEscape,
  menuItems,
} from '/editor/app-motion.js';
import { follow, syncFocus } from '/editor/app-lyrics.js';
import { cancelWordTap } from '/editor/app-wordtap.js';
const overlaps = (a, b) => b.width > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
export function syncModal() {
  // Pause for modals. Close menus moved over video by layout changes.
  const dialog = !!document.querySelector('dialog[open]'),
    frame = $('video-frame').getBoundingClientRect();
  for (const menu of document.querySelectorAll('.menu:popover-open')) {
    // The protected area is the final menu box, even during a sheet's entrance.
    const box = {
      left: menu.offsetLeft,
      top: menu.offsetTop,
      right: menu.offsetLeft + menu.offsetWidth,
      bottom: menu.offsetTop + menu.offsetHeight,
    };
    if (overlaps(box, frame)) closeMenu(menu);
  }
  const closed = root.dataset.modal === 'open' && !dialog;
  root.dataset.modal = dialog ? 'open' : 'none';
  // On a phone the player's room comes back with the dialog gone: the list returns to the current line.
  if (closed && root.dataset.phone && state.ed)
    requestAnimationFrame(() => {
      follow.manualAt = -Infinity;
      syncFocus(position(), { force: true });
    });
  if (dialog && transport.kind === 'video' && !transport.paused) transport.pause();
  if (dialog) cancelWordTap();
}
/** Prefer the space below the video button. Keep the player clear even on a landscape phone. */
function videoMenuPosition(anchor, frame, viewport, width, height) {
  const gap = 8;
  let left = clamp(anchor.right - width, gap, Math.max(gap, viewport.width - width - gap));
  // Beside the player (a phone on its side) it keeps to its button's side of it, where there is the width.
  if (
    frame.width > 0 &&
    anchor.left >= frame.right &&
    left < frame.right + gap &&
    frame.right + gap + width <= viewport.width - gap
  )
    left = frame.right + gap;
  const across = frame.width > 0 && left < frame.right && left + width > frame.left,
    top = anchor.bottom + gap,
    bottom = anchor.top - gap;
  const floor = across && frame.top >= anchor.bottom ? Math.min(viewport.height, frame.top) : viewport.height;
  const ceiling = across && frame.bottom <= anchor.top ? Math.max(0, frame.bottom) : 0;
  const below = Math.max(0, floor - gap - top),
    above = Math.max(0, bottom - (ceiling + gap));
  if (below >= height || below >= above) return { left, top, height: below };
  const size = Math.min(above, height);
  return { left, top: bottom - size, height: size };
}
function wholeRows(menu, room) {
  // Measure before animation and clip scrolling menus between whole rows.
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
/** Tabs, radio groups and menus wrap. Only consume keys owned by this group. */
export function moveChoice(
  event,
  nodes,
  current,
  { horizontal = true, vertical = false, edges = true, menu = false } = {}
) {
  const { key } = event,
    forward = (horizontal && key === 'ArrowRight') || (vertical && key === 'ArrowDown');
  const back = (horizontal && key === 'ArrowLeft') || (vertical && key === 'ArrowUp');
  if (!forward && !back && !(edges && (key === 'Home' || key === 'End'))) return;
  const items = nodes(),
    count = items.length,
    at = items.indexOf(current);
  if (!count || (at < 0 && !menu)) return;
  takeKey(event);
  return items[key === 'Home' ? 0 : key === 'End' ? count - 1 : (at + count + (forward ? 1 : -1)) % count];
}
/** Keep popovers clear of the player. Close on selection, Escape, scroll or resize unless the action repeats. */
export function wireMenu(menu, button, { up = false, start = false, stay = false } = {}) {
  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', () => finishClosing(menu)); // Finish Safari's pending close before the native toggle decides which way to go.
  button.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    takeKey(event);
    finishClosing(menu);
    menu.showPopover();
  });
  function place() {
    // Position and limit height. Return false if there is no room.
    const at = button.getBoundingClientRect(),
      viewport = { width: document.documentElement.clientWidth, height: window.innerHeight };
    if (menu.dataset.sheet) {
      delete menu.dataset.sheet;
      menu.style.right = '';
    }
    const menuWidth = parseFloat(getComputedStyle(menu).width);
    const setOrigin = (left, edge) => {
      if (menu.animate) menu.style.setProperty('--menu-origin', motionLib.menuOrigin(at, left, menuWidth, edge));
    };
    const frame = $('video-frame').getBoundingClientRect();
    if (root.dataset.phone && ['more-menu', 'phone-language-menu', 'beat-menu', 'rate-menu'].includes(menu.id)) {
      const sheet = V.sheetBox(viewport, frame);
      if (sheet) {
        menu.dataset.sheet = 'on';
        Object.assign(menu.style, {
          left: sheet.left + 'px',
          right: sheet.right + 'px',
          top: 'auto',
          bottom: '0px',
          maxHeight: sheet.maxHeight + 'px',
        });
        return true;
      }
    }
    const wanted = menuSize(menu).height; // A phone sheet must start at the bottom without first being measured as a floating menu.
    const chrome =
      px(menu, 'paddingTop') + px(menu, 'paddingBottom') + px(menu, 'borderTopWidth') + px(menu, 'borderBottomWidth');
    const fitRows = height => (wanted > height ? wholeRows(menu, height) : height);
    if (menu.id === 'video-more') {
      const fit = videoMenuPosition(at, frame, viewport, menuWidth, wanted);
      if (fit.height <= chrome) return false;
      setOrigin(fit.left, fit.top + Math.min(wanted, fit.height) / 2 < (at.top + at.bottom) / 2 ? 'bottom' : 'top');
      const height = fitRows(fit.height),
        top = fit.top + fit.height <= at.top ? fit.top + fit.height - height : fit.top;
      Object.assign(menu.style, { left: fit.left + 'px', top: top + 'px', bottom: 'auto', maxHeight: height + 'px' });
      return true;
    }
    const room = W.menuRoom({ anchor: at, frame, viewport, width: menuWidth, start, up, needs: stay ? 0 : wanted });
    menu.style.left = room.left + 'px';
    if (room.floor - room.ceiling <= chrome) return false;
    setOrigin(room.left, up ? (room.bottom <= at.bottom ? 'bottom' : 'top') : room.top >= at.top ? 'top' : 'bottom');
    Object.assign(
      menu.style,
      up ? { top: 'auto', bottom: window.innerHeight - room.bottom + 'px' } : { bottom: 'auto', top: room.top + 'px' }
    );
    menu.style.maxHeight = fitRows(room.height) + 'px';
    return true;
  }
  menu.addEventListener('beforetoggle', event => {
    if (event.newState === 'open' && !place()) event.preventDefault();
  });
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape') return dismissMenuOnEscape(event, menu, button);
    moveChoice(event, () => menuItems(menu), document.activeElement, {
      horizontal: false,
      vertical: true,
      menu: true,
    })?.focus();
  });
  let grown;
  menu.addEventListener('toggle', event => {
    const open = event.newState === 'open';
    grown?.disconnect();
    if (open && !menu.dataset.sheet) {
      grown ??= new ResizeObserver(() => {
        if (menu.matches(':popover-open')) place();
      });
      for (const group of menu.children) grown.observe(group);
    }
    button.setAttribute('aria-expanded', String(open));
    if (open && !menu.contains(document.activeElement)) {
      const choices = menuItems(menu);
      const selected =
        menu.popover === 'auto' &&
        choices.find(
          choice => choice.getAttribute('aria-checked') === 'true' || choice.getAttribute('aria-current') === 'true'
        );
      (selected || choices[0])?.focus();
    }
    syncModal();
  });
  closeOnChoice(menu, button);
}
