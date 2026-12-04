// Where the controls beside the song's name sit. Making on a computer, they are on the song's line.
// Watching on a computer, that line is the song's alone: the switch back to making, the way into the
// timing bar and "看原版" are in the "更多" menu, in the order they are reached for (the switch, timing,
// the version, then what the menu held already). A phone keeps its own arrangement: its switch and its
// timing entry belong to its layout, and only "看原版" is in the menu, as it always was there.
//
// The mode and the layout are read from the editor root (data-mode, data-phone), which app.js alone
// writes; whenever either changes this module puts the controls in their places (app.js setMode also
// asks at once, `sync()`, so a choice made inside the menu is back on the line before the menu closes).
// Whether the line is folded is decided here and nowhere else: the root carries data-folded, and the
// stylesheet reads that instead of working it out again from the mode and the layout.
//
// It owns where the controls sit and, on a computer, where the focus goes when that moves them: into
// the timing bar when the menu opens it, back onto a control that was moved while holding it, and to
// the "更多" button when the control holding it leaves the screen (anything on the song's line that
// watching hides, or in the timing bar, which watching hides when folded). A phone's focus is left as
// it was. What each control does stays in app.js.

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
    const held = !root.dataset.phone && homes.some(home => home.contains(active)) ? active : null;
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
    // A control that held the focus keeps it where it went; one that left the screen hands it to the
    // button that now holds everything, never to the top of the page.
    else if (held && (document.activeElement !== held || !held.checkVisibility())) (held.checkVisibility() ? held : more).focus();
  }

  const watcher = new MutationObserver(sync);
  watcher.observe(root, { attributes: true, attributeFilter: ['data-mode', 'data-phone'] });
  watcher.observe(version, { attributes: true, attributeFilter: ['hidden', 'disabled'] });
  watcher.observe(bar, { attributes: true, attributeFilter: ['hidden'] });
  sync();
  return { sync };
}
