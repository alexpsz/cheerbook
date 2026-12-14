'use strict';
function nearbyCards(cards, height, rectOf) {
  // Scan in document order. A tall card from the preceding row can cross the boundary.
  const nearby = new Map();
  let low = 0,
    high = cards.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (rectOf(cards[mid]).top < -height) low = mid + 1;
    else high = mid;
  }
  if (low > 0) {
    const previousTop = rectOf(cards[low - 1]).top;
    do {
      low--;
    } while (low > 0 && rectOf(cards[low - 1]).top === previousTop);
  }
  for (let i = low; i < cards.length; i++) {
    const rect = rectOf(cards[i]);
    if (rect.top >= 2 * height) break;
    if (rect.bottom > -height) nearby.set(cards[i], rect);
  }
  return nearby;
}
function durationMs(token) {
  const value = token.trim().match(/^(\d*\.?\d+)(ms|s)$/);
  return value ? Number(value[1]) * (value[2] === 's' ? 1000 : 1) : 0;
}
/** Use the page's localized formatter when ready. A missing message displays its key. */
function word(key, params = {}, words = globalThis.CB_MESSAGES, format = globalThis.CB_I18N?.format) {
  const messages = words?.messages || {};
  if (typeof format === 'function') return format(messages, key, params, { locale: words?.locale || 'zh-Hans' });
  return Object.hasOwn(messages, key) && typeof messages[key] === 'string' ? messages[key] : key;
}
function filterCatalog() {
  const input = document.getElementById('filter');
  if (!input) return;
  input.closest('.filter').hidden = false;
  const songs = [...document.querySelectorAll('[data-search]')],
    artists = [...document.querySelectorAll('[data-artist]')];
  const status = document.getElementById('filter-status'),
    fold = text => text.normalize('NFKC').toLowerCase();
  const language = document.getElementById('language-filter'),
    keys = new Map(songs.map(song => [song, fold(song.dataset.search)]));
  const moves = new Map(),
    fades = new Map(),
    rectOf = song => song.getBoundingClientRect();
  let visible = songs.filter(song => !song.hidden);
  function stop(map, keep) {
    for (const [song, animation] of map)
      if (!keep?.has(song)) {
        animation.cancel();
        map.delete(song);
      }
  }
  function play(map, song, frames, duration, easing) {
    const animation = song.animate(frames, { duration, easing });
    map.set(song, animation);
    animation.onfinish = () => {
      if (map.get(song) === animation) map.delete(song);
    };
  }
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', event => {
    if (event.matches) for (const map of [moves, fades]) stop(map);
  });
  let previous;
  function apply(event) {
    const query = fold(input.value.trim());
    const pool = event?.type === 'input' && previous && query.includes(previous) ? visible : songs; // Only typing can narrow the last result.
    const matches = pool.filter(song => keys.get(song).includes(query) && !song.hasAttribute('data-lang-out'));
    previous = query;
    // The input names its own count message (data-found), so each page counts what it lists.
    const message =
      query === ''
        ? ''
        : matches.length
          ? word(input.dataset.found, { count: matches.length })
          : word('site.filter.none');
    if (
      matches.length === visible.length &&
      matches.every((song, i) => song === visible[i]) &&
      status.textContent === message
    )
      return;
    const style = getComputedStyle(document.documentElement),
      enter = durationMs(style.getPropertyValue('--cb-motion-enter'));
    const fast = durationMs(style.getPropertyValue('--cb-motion-fast')),
      ease = style.getPropertyValue('--cb-ease').trim();
    const motion = (enter || fast) && ease && typeof Element.prototype.animate === 'function',
      height = window.innerHeight;
    const moving = Array.from(moves.keys(), song => [song, rectOf(song)]); // Sample before cancelling so the search sees untransformed rows.
    stop(moves);
    const before = motion && enter ? nearbyCards(visible, height, rectOf) : new Map();
    for (const [song, rect] of moving) {
      if (rect.bottom > -height && rect.top < 2 * height) before.set(song, rect);
      else before.delete(song);
    }
    const added = new Set(matches);
    for (const song of visible) if (!added.delete(song)) song.hidden = true;
    for (const song of added) song.hidden = false;
    visible = matches;
    for (const artist of artists) artist.hidden = !artist.querySelector('[data-search]:not([hidden])');
    if (status.textContent !== message) status.textContent = message;
    const after = motion ? nearbyCards(visible, height, rectOf) : new Map();
    stop(fades, after); // A surviving fade keeps its current opacity and its original finish time.
    for (const [song, rect] of after) {
      if (added.has(song) && fast) {
        play(fades, song, [{ opacity: 0 }, { opacity: 1 }], fast, ease);
      } else if (before.has(song)) {
        const { left, top } = before.get(song),
          dx = left - rect.left,
          dy = top - rect.top;
        if (dx || dy)
          play(moves, song, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], enter, ease);
      }
    }
  }
  for (const type of ['input', 'change']) input.addEventListener(type, apply);
  document.addEventListener('cb-locale-change', apply);
  if (!language) window.addEventListener('pageshow', apply);
  if (input.value || (language && language.value !== '*')) apply();
}
if (typeof module !== 'undefined' && module.exports)
  module.exports = { nearbyCards, durationMs, word }; // Test the same geometry this script uses.
else if (globalThis.CBLocale)
  globalThis.CBLocale.ready.then(filterCatalog); // Wait for locale.js to redirect.
else filterCatalog();
