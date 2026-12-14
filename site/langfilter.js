'use strict'; // Use the search filter when present so counts and animation agree. Never persist the language filter.
(function () {
  const select = document.getElementById('language-filter');
  if (!select) return;
  const cards = document.querySelectorAll('.tile[data-search]'),
    search = document.getElementById('filter');
  select.closest('.language-filter').hidden = false;
  function apply() {
    const choice = select.value;
    for (const card of cards) {
      const out = choice !== '*' && (card.dataset.lang || '') !== choice;
      card.toggleAttribute('data-lang-out', out);
      if (!search) card.hidden = out;
    }
    if (search) search.dispatchEvent(new Event('change'));
  }
  select.addEventListener('change', apply);
  window.addEventListener('pageshow', apply);
  if (select.value !== '*') apply();
})();
