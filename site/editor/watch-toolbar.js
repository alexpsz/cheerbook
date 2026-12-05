// Watching on a computer, the song's line keeps only the name and "⋯": the controls it had while making
// (the mode switch, timing, "看原版") wait folded to the left of "⋯" and slide out while its menu is open,
// or while the timing bar they open is. A phone keeps its own arrangement. The root's data-folded is
// written here and nowhere else; the stylesheet reads it. This module also owns where the focus goes
// when folding hides the control that held it, and the one dismissal boundary for the menu and the row.
import { closeMenu, closeMenuAtOnce, dismissMenuOnEscape, menuItems } from '/editor/app-motion.js';

function putBefore(node, sibling) {
  if (node.nextElementSibling !== sibling) sibling.before(node);
}

export function setupWatchToolbar({ $, root }) {
  const more = $('more-button'), menu = $('more-menu'), version = $('draft-toggle');
  const toolbar = more.closest('.ed-toolbar'), reveal = $('watch-reveal'), controls = $('watch-controls');
  const mode = $('mode-switch'), timing = $('phone-timing'), bar = $('timing-bar'), toggle = $('timing-toggle');
  const timingGroup = $('phone-menu-timing');
  const folded = () => root.hasAttribute('data-folded');
  const timingOpen = () => !toggle.hidden && !bar.hidden;
  let menuOpen = false, hadTiming = false;

  function updateReveal() {
    const hide = !folded() || !(menuOpen || timingOpen());
    // Folding the row away while one of its controls holds the focus (the menu closed by a resize, a
    // scroll, the player's room) hands the focus to "⋯", the way back to it, not to the page.
    if (hide && !reveal.inert && folded() && root.dataset.mode === 'watch' && reveal.contains(document.activeElement)) {
      more.focus({ preventScroll: true });
    }
    reveal.inert = hide;
  }

  function sync() {
    const watching = root.dataset.mode === 'watch' && !root.dataset.phone;
    const entering = watching && !folded();
    const active = document.activeElement;
    const hadFocus = toolbar.contains(active) || bar.contains(active);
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
    // setMode sets the mode and moves focus before updating the bar for that mode. Read
    // its final state before painting, so the outgoing bar cannot reveal the row briefly.
    if (entering) queueMicrotask(updateReveal);
    else updateReveal();

    const noted = watching && !version.hidden && !version.disabled;
    more.toggleAttribute('data-noted', noted);
    if (noted) more.setAttribute('aria-describedby', version.id);
    else more.removeAttribute('aria-describedby');

    const open = watching && timingOpen();
    const timingJustClosed = watching && hadTiming && !open;
    hadTiming = open;
    // Moving a node drops its focus. A hidden control hands focus to the way back to it.
    if (timingJustClosed && (bar.contains(active) || controls.contains(active) || active === document.body)) {
      more.focus({ preventScroll: true });
    } else if (hadFocus && (active !== document.activeElement || (!root.dataset.phone && (!active.checkVisibility() || active.closest('[inert]'))))) {
      (active.checkVisibility() && !active.closest('[inert]') ? active : more).focus({ preventScroll: true });
    }
  }

  // Use one dismissal boundary for this popover and the controls that share its trigger.
  // Native light dismiss would hide the row before the pointer could click one of its controls.
  const inside = node => more.contains(node) || reveal.contains(node) || menu.contains(node);
  function dismissOutside(event) {
    if (folded() && menuOpen && !inside(event.target)) closeMenu(menu);
  }
  document.addEventListener('click', dismissOutside, true);
  document.addEventListener('focusin', dismissOutside);
  window.addEventListener('blur', () => {
    if (document.activeElement?.tagName === 'IFRAME') dismissOutside({ target: document.activeElement });
  });
  document.addEventListener('keydown', event => {
    if (!folded() || reveal.inert) return;
    if (event.key === 'Escape' && menuOpen && !menu.contains(event.target)) {
      dismissMenuOnEscape(event, menu, more);
    }
    // Browsers place a top-layer popover differently in the tab order. Join it to the
    // toolbar at its trigger in both directions, and leave the outside ends to normal Tab.
    if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
    const first = menuOpen ? menuItems(menu)[0] : null;
    const row = [...controls.querySelectorAll('button')].filter(button => button.tabIndex >= 0 && !button.disabled && !button.hidden);
    const at = row.indexOf(event.target);
    let next;
    if (event.target === more) next = event.shiftKey ? row.at(-1) : first;
    else if (event.shiftKey && event.target === first) next = more;
    else if (at >= 0) next = event.shiftKey ? row[at - 1] : row[at + 1] || more;
    if (next) { event.preventDefault(); next.focus({ preventScroll: true }); }
  }, true);

  function setMenuOpen(open) {
    menuOpen = open;
    updateReveal();
  }
  menu.addEventListener('beforetoggle', event => {
    if (!event.defaultPrevented) setMenuOpen(event.newState === 'open');
  });
  // Safari's scripted exit runs before the popover's native close event.
  menu.addEventListener('menuclosing', () => setMenuOpen(false));

  // Safari does not focus a button on mouse click. Take focus before switching to making,
  // so the same button can keep it while it moves to its usual place.
  $('mode-edit').addEventListener('click', event => {
    if (folded()) event.currentTarget.focus({ preventScroll: true });
  }, true);
  timing.addEventListener('click', () => {
    if (!folded()) return;
    closeMenu(menu);
    (timingOpen() ? toggle : more).focus({ preventScroll: true });
  });

  for (const quick of toolbar.querySelectorAll('.quick-actions [data-proxy]')) {
    quick.addEventListener('click', () => $(quick.dataset.proxy).click());
  }

  const watcher = new MutationObserver(sync);
  watcher.observe(root, { attributes: true, attributeFilter: ['data-mode', 'data-phone'] });
  watcher.observe(version, { attributes: true, attributeFilter: ['hidden', 'disabled'] });
  watcher.observe(bar, { attributes: true, attributeFilter: ['hidden'] });
  watcher.observe(toggle, { attributes: true, attributeFilter: ['hidden'] });
  sync();
  return { sync };
}
