// Where the controls beside the song's name sit. Making on a computer, they are on the song's line.
// Watching on a computer, that line is the song's alone: the switch back to making, the way into the
// timing bar and "看原版" are in the "更多" menu, in the order they are reached for (the switch, timing,
// the version, then what the menu held already). A phone keeps its own arrangement: its switch and its
// timing entry belong to its layout, and only "看原版" is in the menu, as it always was there.
//
// The mode and the layout are read from the editor root (data-mode, data-phone), which app.js alone
// writes; whenever either changes this module puts the controls in their places (app.js setMode also
// asks at once, `sync()`: a choice made inside the menu takes the menu away and is back on the line
// before the menu's own closing would start).
// Whether the line is folded is decided here and nowhere else: the root carries data-folded, and the
// stylesheet and the mode switch's keys (app.js wireModeSwitch) read that instead of working it out
// again from the mode and the layout.
//
// It owns where the controls sit and where the focus goes when that moves them: into the timing bar
// when the menu opens it, back onto a control that was moved while holding it (to the "更多" button
// when its new place does not show it, as when a window is narrowed to a phone), and on a computer to
// the "更多" button when the control holding it leaves the screen (anything on the song's line that
// watching hides, or in the timing bar, which watching hides when folded). Leaving the fold from the
// open menu, it closes that menu at once. What each control does stays in app.js; the line's own
// shortcuts, which only press the menu entry of the same name, are wired here.

import { closeMenuAtOnce } from '/editor/app-motion.js';

/** Whether watching folds the song's line into the menu: on a computer, not on a phone. */
const folds = root => root.dataset.mode === 'watch' && !root.dataset.phone;

const sits = {
  before: (node, at) => node.nextElementSibling === at,
  after: (node, at) => node.previousElementSibling === at,
  append: (node, at) => node.parentNode === at,
};
function put(node, how, at) {
  if (!sits[how](node, at)) at[how](node);
}

export function setupWatchToolbar({ $, root }) {
  const more = $('more-button'), menu = $('more-menu'), version = $('draft-toggle'), bar = $('timing-bar');
  const homes = [more.closest('.ed-toolbar'), bar];
  let timing = false; // the timing bar is open under a folded line

  function sync() {
    const folded = folds(root);
    const active = document.activeElement;
    const held = homes.some(home => home.contains(active)) ? active : null;
    // Unfolding from the open menu ("编辑" chosen in it): the menu goes at once, before its content
    // changes under it, instead of fading out with the making menu's entries in it.
    if (!folded && root.hasAttribute('data-folded')) closeMenuAtOnce(menu);
    root.toggleAttribute('data-folded', folded);
    put($('mode-switch'), folded ? 'append' : 'before', folded ? $('menu-mode') : $('phone-edit'));
    put($('phone-menu-timing'), folded ? 'after' : 'before', folded ? $('menu-mode') : menu.querySelector('.menu-display'));
    put(version, 'before', folded || root.dataset.phone ? $('my-drafts') : $('song-summary-hint'));
    // On the line "看原版" told at a glance that this song has another version here; folded away, a dot
    // on the button (and its description, for a screen reader) says the menu holds it, once it can be used.
    const noted = folded && !version.hidden && !version.disabled;
    more.toggleAttribute('data-noted', noted);
    if (noted) more.setAttribute('aria-describedby', version.id);
    else more.removeAttribute('aria-describedby');
    // The bar opened while the menu was open, so its timing entry opened it (the menu closes right after;
    // Safari gives a clicked button no focus, so the focus cannot tell): the focus goes into the bar, to
    // the button that folds it again.
    const opened = folded && !bar.hidden && !timing && menu.matches(':popover-open');
    timing = folded && !bar.hidden;
    if (opened) $('timing-toggle').focus();
    // A control that held the focus keeps it where it went (moving a node drops the focus); one that
    // left the screen hands it to the button that now holds everything, never to the top of the page.
    // A phone hides and shows its own controls as it always did: there only a control moved here counts.
    else if (held && (document.activeElement !== held || (!root.dataset.phone && !held.checkVisibility()))) (held.checkVisibility() ? held : more).focus();
  }

  // 顶栏的常用入口转给“更多”里的同名项，行为只有一处定义。
  for (const quick of homes[0].querySelectorAll('.quick-actions [data-proxy]')) quick.addEventListener('click', () => $(quick.dataset.proxy).click());

  const watcher = new MutationObserver(sync);
  watcher.observe(root, { attributes: true, attributeFilter: ['data-mode', 'data-phone'] });
  watcher.observe(version, { attributes: true, attributeFilter: ['hidden', 'disabled'] });
  watcher.observe(bar, { attributes: true, attributeFilter: ['hidden'] });
  sync();
  return { sync };
}
