'use strict';

// The lists are grids in document order. Find the first nearby row without measuring every
// card. Its preceding row can straddle the boundary, including a tall card beside a short one.
function nearbyCards(cards, height, rectOf) {
  const nearby = new Map();
  let low = 0;
  let high = cards.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (rectOf(cards[mid]).top < -height) low = mid + 1;
    else high = mid;
  }
  if (low > 0) {
    const previousTop = rectOf(cards[low - 1]).top;
    do { low--; } while (low > 0 && rectOf(cards[low - 1]).top === previousTop);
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

// The page's words (/i18n/site.<locale>.js, loaded before this script), formatted by lib/i18n.js
// (/i18n-lib.js, also loaded before it): plural forms by `count`, Korean particles, {{ and }}. A missing word
// shows its key, as lib/i18n.js does.
function word(key, params = {}, words = globalThis.CB_MESSAGES, format = globalThis.CB_I18N && globalThis.CB_I18N.format) {
  const messages = (words && words.messages) || {};
  if (typeof format !== 'function') return Object.prototype.hasOwnProperty.call(messages, key) && typeof messages[key] === 'string' ? messages[key] : key;
  return format(messages, key, params, { locale: (words && words.locale) || 'zh-Hans' });
}

function filterCatalog() {
  const input = document.getElementById('filter');
  if (!input) return;
  input.closest('.filter').hidden = false;
  const songs = [...document.querySelectorAll('[data-search]')];
  const artists = [...document.querySelectorAll('[data-artist]')];
  const status = document.getElementById('filter-status');
  const fold = text => text.normalize('NFKC').toLowerCase();
  const keys = songs.map(song => fold(song.dataset.search));
  const moves = new Map();
  const fades = new Map();
  const rectOf = song => song.getBoundingClientRect();
  let visible = songs.filter(song => !song.hidden);

  function cancel(map, song) {
    map.get(song).cancel();
    map.delete(song);
  }
  function play(map, song, frames, duration, easing) {
    const animation = song.animate(frames, { duration, easing });
    map.set(song, animation);
    animation.onfinish = () => {
      if (map.get(song) === animation) map.delete(song);
    };
  }
  function stopMotion() {
    for (const song of moves.keys()) cancel(moves, song);
    for (const song of fades.keys()) cancel(fades, song);
  }
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', event => {
    if (event.matches) stopMotion();
  });

  document.addEventListener('cb-locale-change', () => input.dispatchEvent(new Event('input')));
  input.addEventListener('input', () => {
    const query = fold(input.value.trim());
    // Cards the content-language filter left out (/langfilter.js) stay out.
    const matches = songs.filter((song, i) => keys[i].includes(query) && !song.hasAttribute('data-lang-out'));
    // The input names its own count message (data-found), so each page counts what it lists.
    const message = query === '' ? '' : matches.length ? word(input.dataset.found, { count: matches.length }) : word('site.filter.none');
    if (matches.length === visible.length && matches.every((song, i) => song === visible[i]) && status.textContent === message) return;

    const style = getComputedStyle(document.documentElement);
    const enter = durationMs(style.getPropertyValue('--cb-motion-enter'));
    const fast = durationMs(style.getPropertyValue('--cb-motion-fast'));
    const ease = style.getPropertyValue('--cb-ease').trim();
    const motion = (enter || fast) && ease && typeof Element.prototype.animate === 'function';
    const height = window.innerHeight;

    // Sample any moving cards before cancelling. The range lookup itself needs the grid's
    // untransformed row order, which the cards can cross while they're animating.
    const moving = new Map();
    for (const song of moves.keys()) moving.set(song, rectOf(song));
    for (const song of moves.keys()) cancel(moves, song);
    const before = motion && enter ? nearbyCards(visible, height, rectOf) : new Map();
    for (const [song, rect] of moving) {
      if (rect.bottom > -height && rect.top < 2 * height) before.set(song, rect);
      else before.delete(song);
    }

    const added = new Set(matches.filter(song => song.hidden));
    const selected = new Set(matches);
    for (const song of visible) if (!selected.has(song)) song.hidden = true;
    for (const song of added) song.hidden = false;
    visible = matches;
    for (const artist of artists) artist.hidden = !artist.querySelector('[data-search]:not([hidden])');
    if (status.textContent !== message) status.textContent = message;

    const after = motion ? nearbyCards(visible, height, rectOf) : new Map();
    // A surviving fade keeps its current opacity and its original finish time.
    for (const song of fades.keys()) if (!after.has(song)) cancel(fades, song);
    for (const [song, rect] of after) {
      if (added.has(song) && fast) {
        play(fades, song, [{ opacity: 0 }, { opacity: 1 }], fast, ease);
      } else if (before.has(song)) {
        const old = before.get(song);
        const dx = old.left - rect.left;
        const dy = old.top - rect.top;
        if (dx || dy) play(moves, song, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], enter, ease);
      }
    }
  });
}

// Keep the geometry used by the classic browser script directly testable without another asset.
if (typeof module !== 'undefined' && module.exports) module.exports = { nearbyCards, durationMs, word };
// Not while /locale.js is moving the visitor to this page in their language.
else if (globalThis.CBLocale) globalThis.CBLocale.ready.then(filterCatalog);
else filterCatalog();
