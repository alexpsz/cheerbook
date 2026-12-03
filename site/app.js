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

// The page's words (/i18n/site.<locale>.js, loaded before this script). A plural message is chosen
// by `count` the way lib/i18n.js chooses it; this classic script has only `{name}` and `{{`/`}}` to fill.
function word(key, params = {}, words = globalThis.CB_MESSAGES) {
  const messages = (words && words.messages) || {};
  let text = Object.prototype.hasOwnProperty.call(messages, key) ? messages[key] : key;
  if (text && typeof text === 'object') {
    const form = new Intl.PluralRules(words.locale || 'zh-Hans').select(Number(params.count));
    text = typeof text[form] === 'string' ? text[form] : text.other;
  }
  return String(text).replace(/\{\{|\}\}|\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (whole, name) => {
    if (whole === '{{') return '{';
    if (whole === '}}') return '}';
    return Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole;
  });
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

  input.addEventListener('input', () => {
    const query = fold(input.value.trim());
    const matches = songs.filter((song, i) => keys[i].includes(query));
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
else if (globalThis.__cbRedirecting !== true) filterCatalog();
