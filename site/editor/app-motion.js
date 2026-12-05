// Shared motion and layout helpers for the editor.
import lib from '/editor/lib.js';

export const px = (element, property) => parseFloat(getComputedStyle(element)[property]) || 0;
export const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

export const motionLib = lib['editor-motion'];
export function motionOptions(speed = 'enter') {
  const style = getComputedStyle(document.documentElement);
  return { duration: motionLib.motionMilliseconds(style.getPropertyValue('--cb-motion-' + speed)),
    easing: style.getPropertyValue('--cb-ease').trim() };
}

// Safari 支持开合用的离散过渡，却不支持 overlay，弹出层一隐藏就离开顶层，CSS 的收起过渡播不出来。
// 在这类浏览器里，页面自己发起的关闭（选项、Esc、滚动、避让）先用脚本播放收起再真正隐藏；
// 点外面的原生关闭拦不住，仍是瞬间消失。减少动态效果时令牌为 0，直接隐藏。
const menuClosings = new WeakMap();
const scriptedMenuClose = typeof CSS !== 'undefined' && CSS.supports('transition-behavior: allow-discrete') && !CSS.supports('overlay: auto');
export function closeMenu(menu) {
  if (menuClosings.has(menu)) return;
  if (!scriptedMenuClose || !menu.animate || !menu.matches?.(':popover-open')) { menu.hidePopover(); return; }
  const { duration, easing } = motionOptions('enter');
  if (!duration) { menu.hidePopover(); return; }
  const closed = getComputedStyle(menu).getPropertyValue('--menu-closed').trim() || 'scale(.96)';
  menu.style.pointerEvents = 'none';
  const closing = menu.animate([{ transform: 'none', opacity: 1 }, { transform: closed, opacity: 0 }], { duration, easing, fill: 'forwards' });
  menuClosings.set(menu, closing);
  menu.dispatchEvent(new Event('menuclosing'));
  closing.finished.then(() => { if (menuClosings.get(menu) === closing && menu.matches(':popover-open')) menu.hidePopover(); }, () => {})
    .finally(() => { if (menuClosings.get(menu) === closing) endClosing(menu, closing); });
}
// Undo what closeMenu set up for one closing. Taken out of menuClosings before it is cancelled, so the
// cancelled closing's own clean-up above finds it is no longer the current one and leaves the menu alone.
function endClosing(menu, closing) {
  menuClosings.delete(menu);
  closing.cancel();
  menu.style.removeProperty('pointer-events');
}
// Take back a closing closeMenu is still playing (Safari only, see above), at once and with no motion:
// for a menu whose button is pressed again meanwhile. Only that closing: a closing played by the
// stylesheet's transition is left to the button's native toggle, which turns it round.
export function finishClosing(menu) {
  const closing = menuClosings.get(menu);
  if (!closing) return;
  endClosing(menu, closing);
  if (menu.matches(':popover-open')) menu.hidePopover();
}

// Close a menu with no motion at all: for one whose content is about to change under it. Whichever
// closing is being played ends here too: closeMenu's scripted one is taken back, the stylesheet's
// transition (transition-behavior: allow-discrete) is finished. A closeMenu that follows finds the menu closed.
export function closeMenuAtOnce(menu) {
  finishClosing(menu);
  if (menu.matches(':popover-open')) menu.hidePopover();
  for (const motion of menu.getAnimations()) motion.finish();
}

export function dismissMenuOnEscape(event, menu, button) {
  event.preventDefault();
  event.stopPropagation();
  closeMenu(menu);
  button.focus({ preventScroll: true });
}

export const menuItems = menu => [...menu.querySelectorAll('button, a[href], input')].filter(node => !node.disabled && node.checkVisibility());

/** A closed popover has no rendered size: its layout size with its actual visible items, measured before the first paint. */
export function menuSize(menu) {
  Object.assign(menu.style, { visibility: 'hidden', display: 'block', maxHeight: 'none' });
  const size = { width: menu.offsetWidth, height: menu.offsetHeight };
  Object.assign(menu.style, { visibility: '', display: '' });
  return size;
}

// A choice closes the menu; tools used several times in a row (data-keep-open: tapping a tempo)
// leave it open. Before the choice acts, the focus goes back to the menu's button: a dialog the
// choice opens remembers where the focus was, and by the time it closes the menu item is hidden
// (in Safari a mouse click leaves the focus on the page instead). Only while the menu is open:
// a click passed on to a hidden menu item by another control leaves the focus where it is.
export function closeOnChoice(menu, button) {
  const chosen = event => { const choice = event.target.closest('button, a'); return choice && !choice.hasAttribute('data-keep-open'); };
  menu.addEventListener('click', event => { if (chosen(event) && menu.matches(':popover-open')) button.focus({ preventScroll: true }); }, true);
  menu.addEventListener('click', event => { if (chosen(event)) closeMenu(menu); });
}

// Read the painted positions together, including any unfinished move. Cancel only
// animations owned by this interaction; the lyric-follow spring runs on a separate node.
export const moves = new WeakMap();
export function positions(nodes) {
  return new Map(Array.from(nodes, node => [node, node.getBoundingClientRect().top]));
}
export function paintedShift(node) {
  const value = getComputedStyle(node).transform;
  return value && value !== 'none' ? new DOMMatrixReadOnly(value).m42 : 0;
}
export function moveFrom(before, speed = 'enter') {
  if (!before.size || !before.keys().next().value.animate) return;
  const options = motionOptions(speed);
  for (const node of before.keys()) moves.get(node)?.cancel();
  if (!options.duration) return;
  const offsets = [];
  for (const [node, oldTop] of before) {
    const delta = oldTop - node.getBoundingClientRect().top;
    if (delta && node.isConnected && node.animate) {
      offsets.push([node, paintedShift(node), delta]);
    }
  }
  for (const [node, target, delta] of offsets) {
    moves.set(node, node.animate([{ transform: `translateY(${target + delta}px)` }, { transform: `translateY(${target}px)` }], options));
  }
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
