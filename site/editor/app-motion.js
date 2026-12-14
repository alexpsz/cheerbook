// Shared motion and layout helpers for the editor.
import lib from '/editor/lib.js';
export function px(element, ...properties) {
  const style = getComputedStyle(element);
  return properties.reduce((sum, property) => sum + (parseFloat(style[property]) || 0), 0);
}
export const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
export const motionLib = lib['editor-motion'];
export function motionOptions(speed = 'enter') {
  const style = getComputedStyle(document.documentElement);
  return {
    duration: motionLib.motionMilliseconds(style.getPropertyValue('--cb-motion-' + speed)),
    easing: style.getPropertyValue('--cb-ease').trim(),
  };
}
const menuClosings = new WeakMap(); // Safari 不支持 overlay，脚本关闭菜单时需先播完收起动画。点外部或开启减少动态时仍立即隐藏。
const scriptedMenuClose =
  typeof CSS !== 'undefined' && CSS.supports('transition-behavior: allow-discrete') && !CSS.supports('overlay: auto');
export function closeMenu(menu) {
  if (menuClosings.has(menu)) return;
  if (!scriptedMenuClose || !menu.animate || !menu.matches?.(':popover-open')) {
    menu.hidePopover();
    return;
  }
  const { duration, easing } = motionOptions('enter');
  if (!duration) {
    menu.hidePopover();
    return;
  }
  const closed = getComputedStyle(menu).getPropertyValue('--menu-closed').trim() || 'scale(.96)';
  menu.style.pointerEvents = 'none';
  const closing = menu.animate(
    [
      { transform: 'none', opacity: 1 },
      { transform: closed, opacity: 0 },
    ],
    { duration, easing, fill: 'forwards' }
  );
  menuClosings.set(menu, closing);
  menu.dispatchEvent(new Event('menuclosing'));
  closing.finished
    .then(
      () => {
        if (menuClosings.get(menu) === closing && menu.matches(':popover-open')) menu.hidePopover();
      },
      () => {}
    )
    .finally(() => {
      if (menuClosings.get(menu) === closing) endClosing(menu, closing);
    });
}
function endClosing(menu, closing) {
  // Forget before cancel so a late completion cannot hide a reopened menu.
  menuClosings.delete(menu);
  closing.cancel();
  menu.style.removeProperty('pointer-events');
}
export function finishClosing(menu) {
  // Cancel scripted closes. CSS transitions reverse on their own.
  const closing = menuClosings.get(menu);
  if (!closing) return;
  endClosing(menu, closing);
  if (menu.matches(':popover-open')) menu.hidePopover();
}
/** Finish both scripted and CSS closes before replacing the menu contents. */
export function closeMenuAtOnce(menu) {
  finishClosing(menu);
  if (menu.matches(':popover-open')) menu.hidePopover();
  for (const motion of menu.getAnimations()) motion.finish();
}
export function takeKey(event, { immediate = false } = {}) {
  event.preventDefault();
  if (immediate) event.stopImmediatePropagation();
  else event.stopPropagation();
}
export function dismissMenuOnEscape(event, menu, button) {
  takeKey(event);
  closeMenu(menu);
  button.focus({ preventScroll: true });
}
export const menuItems = menu =>
  [...menu.querySelectorAll('button, a[href], input')].filter(node => !node.disabled && node.checkVisibility());
/** A closed popover has no rendered size: its layout size with its actual visible items, measured before the first paint. */
export function menuSize(menu) {
  Object.assign(menu.style, { visibility: 'hidden', display: 'block', maxHeight: 'none' });
  const size = { width: menu.offsetWidth, height: menu.offsetHeight };
  Object.assign(menu.style, { visibility: '', display: '' });
  return size;
}
/** Keep repeatable actions open. Forwarded clicks on hidden menu items must leave focus alone. */
export function closeOnChoice(menu, button) {
  const chosen = event => {
    const choice = event.target.closest('button, a');
    return choice && !choice.hasAttribute('data-keep-open');
  };
  menu.addEventListener(
    'click',
    event => {
      if (chosen(event) && menu.matches(':popover-open')) button.focus({ preventScroll: true });
    },
    true
  );
  menu.addEventListener('click', event => {
    if (chosen(event)) closeMenu(menu);
  });
}
export const moves = new WeakMap(); // Batch positions. Cancel only this gesture's animations, keeping lyric follow.
export const positions = nodes => new Map(Array.from(nodes, node => [node, node.getBoundingClientRect().top]));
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
    if (delta && node.isConnected && node.animate) offsets.push([node, paintedShift(node), delta]);
  }
  for (const [node, target, delta] of offsets)
    moves.set(
      node,
      node.animate(
        [{ transform: `translateY(${target + delta}px)` }, { transform: `translateY(${target}px)` }],
        options
      )
    );
}
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
