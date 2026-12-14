// On desktop fold watch controls into 更多. Transfer focus first and dismiss the menu and row together.
import { closeMenu, closeMenuAtOnce, dismissMenuOnEscape, menuItems } from '/editor/app-motion.js';
import { optionalAttribute } from '/editor/dom.js';
function putBefore(node, sibling) {
  if (node.nextElementSibling !== sibling) sibling.before(node);
}
export function setupWatchToolbar({ $, root }) {
  const more = $('more-button'),
    menu = $('more-menu'),
    version = $('draft-toggle'),
    toolbar = more.closest('.ed-toolbar'),
    reveal = $('watch-reveal');
  const controls = $('watch-controls'),
    mode = $('mode-switch'),
    timing = $('phone-timing'),
    bar = $('timing-bar'),
    toggle = $('timing-toggle');
  const timingGroup = $('phone-menu-timing'),
    folded = () => root.hasAttribute('data-folded'),
    timingOpen = () => !toggle.hidden && !bar.hidden;
  let menuOpen = false,
    hadTiming = false;
  function updateReveal() {
    const hide = !folded() || !(menuOpen || timingOpen());
    // Return focus from a folding row to its “⋯” trigger, including on resize and scroll.
    if (hide && !reveal.inert && folded() && root.dataset.mode === 'watch' && reveal.contains(document.activeElement))
      more.focus({ preventScroll: true });
    reveal.inert = hide;
  }

  function sync() {
    const watching = root.dataset.mode === 'watch' && !root.dataset.phone,
      entering = watching && !folded();
    const active = document.activeElement,
      hadFocus = toolbar.contains(active) || bar.contains(active);
    if (!watching && folded()) closeMenuAtOnce(menu);
    root.toggleAttribute('data-folded', watching);
    const popover = watching ? 'manual' : 'auto';
    if (menu.popover !== popover) menu.popover = popover;
    if (watching) {
      if (mode.parentElement !== controls) controls.append(version, timing, mode);
    } else {
      putBefore(mode, $('phone-edit'));
      if (timing.parentElement !== timingGroup) timingGroup.append(timing);
      putBefore(version, root.dataset.phone ? $('my-drafts') : $('song-summary-hint'));
    }
    timing.hidden = watching && toggle.hidden;
    if (entering)
      queueMicrotask(updateReveal); // Wait for the final mode and focus before painting to avoid flashing the outgoing row.
    else updateReveal();
    const noted = watching && !version.hidden && !version.disabled;
    more.toggleAttribute('data-noted', noted);
    optionalAttribute(more, 'aria-describedby', noted ? version.id : null);
    const open = watching && timingOpen(),
      timingJustClosed = watching && hadTiming && !open;
    hadTiming = open;
    // Moving a node drops its focus. A hidden control hands focus to the way back to it.
    if (timingJustClosed && (bar.contains(active) || controls.contains(active) || active === document.body))
      more.focus({ preventScroll: true });
    else if (
      hadFocus &&
      (active !== document.activeElement ||
        (!root.dataset.phone && (!active.checkVisibility() || active.closest('[inert]'))))
    )
      (active.checkVisibility() && !active.closest('[inert]') ? active : more).focus({ preventScroll: true });
  }

  const inside = node => more.contains(node) || reveal.contains(node) || menu.contains(node); // Native dismissal hides controls before clicks land.
  function dismissOutside(event) {
    if (folded() && menuOpen && !inside(event.target)) closeMenu(menu);
  }
  document.addEventListener('click', dismissOutside, true);
  document.addEventListener('focusin', dismissOutside);
  window.addEventListener('blur', () => {
    if (document.activeElement?.tagName === 'IFRAME') dismissOutside({ target: document.activeElement });
  });
  document.addEventListener(
    'keydown',
    event => {
      if (!folded() || reveal.inert) return;
      if (event.key === 'Escape' && menuOpen && !menu.contains(event.target)) dismissMenuOnEscape(event, menu, more);
      if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return; // Join Tab in both directions at the trigger only.
      const first = menuOpen ? menuItems(menu)[0] : null;
      const row = [...controls.querySelectorAll('button')].filter(
        button => button.tabIndex >= 0 && !button.disabled && !button.hidden
      );
      const at = row.indexOf(event.target);
      let next;
      if (event.target === more) next = event.shiftKey ? row.at(-1) : first;
      else if (event.shiftKey && event.target === first) next = more;
      else if (at >= 0) next = event.shiftKey ? row[at - 1] : row[at + 1] || more;
      if (next) {
        event.preventDefault();
        next.focus({ preventScroll: true });
      }
    },
    true
  );

  function setMenuOpen(open) {
    menuOpen = open;
    updateReveal();
  }
  menu.addEventListener('beforetoggle', event => {
    if (!event.defaultPrevented) setMenuOpen(event.newState === 'open');
  });
  menu.addEventListener('menuclosing', () => setMenuOpen(false)); // Safari's scripted exit runs before the popover's native close event.
  // Safari mouse clicks leave buttons unfocused. Focus before moving the button to editing mode.
  $('mode-edit').addEventListener(
    'click',
    event => {
      if (folded()) event.currentTarget.focus({ preventScroll: true });
    },
    true
  );
  timing.addEventListener('click', () => {
    if (!folded()) return;
    closeMenu(menu);
    (timingOpen() ? toggle : more).focus({ preventScroll: true });
  });
  const watcher = new MutationObserver(sync);
  watcher.observe(root, { attributes: true, attributeFilter: ['data-mode', 'data-phone'] });
  watcher.observe(version, { attributes: true, attributeFilter: ['hidden', 'disabled'] });
  watcher.observe(bar, { attributes: true, attributeFilter: ['hidden'] });
  watcher.observe(toggle, { attributes: true, attributeFilter: ['hidden'] });
  sync();
  return { sync };
}
