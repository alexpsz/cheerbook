'use strict';
// The home page's content-language filter (groups from lib/contentlang.js, written into the
// page by tools/build-site.js; `*` is "every language", lib/contentlang.js ALL). A card whose group is not the chosen one is marked `data-lang-out`; the
// search box (site/app.js) leaves marked cards out, so the two filters combine and its count and
// animation stay right. Without the search box the cards are hidden directly. Nothing is stored.
(function () {
  if (globalThis.__cbRedirecting === true) return;
  const select = document.getElementById('language-filter');
  if (!select) return;
  const cards = [...document.querySelectorAll('.tile[data-search]')];
  const search = document.getElementById('filter');
  select.closest('.language-filter').hidden = false;
  function apply() {
    const choice = select.value;
    for (const card of cards) {
      const out = choice !== '*' && (card.dataset.lang || '') !== choice;
      card.toggleAttribute('data-lang-out', out);
      if (!search) card.hidden = out;
    }
    if (search) search.dispatchEvent(new Event('input'));
  }
  select.addEventListener('change', apply);
  // A page restored with the select still set (Back, the back-forward cache) shows what it says.
  window.addEventListener('pageshow', () => { if (select.value !== '*') apply(); });
  if (select.value !== '*') apply();
})();
