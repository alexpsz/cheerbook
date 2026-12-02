// The home page's video cards (rules in lib/browse.js). Two things only:
// 1. A plain click on a card with videos records, in this tab's session storage, that the visitor
//    chose to load that video; the editor reads it once. The address stays a plain `?cheer=` link,
//    so a copied, shared or reopened link still asks before loading a video.
// 2. Covers: off unless this browser turned them on after the confirmation; while off, no image of
//    another site is in the page. Turning them off removes every cover image at once.
import lib from '/browse-lib.js';

const B = lib.browse;
const EDITOR_VIDEOS_KEY = 'cheerbook.editor.videos.v1';
const safely = (action, fallback = null) => { try { return action(); } catch { return fallback; } };
const local = {
  get: key => safely(() => localStorage.getItem(key)),
  set: (key, value) => safely(() => localStorage.setItem(key, value)),
  remove: key => safely(() => localStorage.removeItem(key)),
};

const tiles = [...document.querySelectorAll('.tile[data-videos]')].map(element => {
  const videos = B.cardVideos(safely(() => JSON.parse(element.dataset.videos), []));
  return { element, videos, key: element.dataset.key || '', choice: { index: 0 } };
}).filter(tile => tile.videos.length);

/**
 * What the cover plays: what the editor would offer first for this cheer in this browser (lib/browse.js
 * `cardChoice`), read again whenever it may have changed (another tab, the back-forward cache, a click).
 */
function applyChoice(tile) {
  const history = safely(() => JSON.parse(local.get(EDITOR_VIDEOS_KEY)));
  const choice = B.cardChoice(tile.videos, B.savedRecord(history, tile.key)) || { index: 0 };
  tile.choice = choice;
  const labels = B.videoLabels(tile.videos);
  const last = choice.own || choice.index > 0;
  const label = choice.own ? B.linkLabel(choice.link) : labels[choice.index];
  const title = tile.element.querySelector('h3')?.textContent || '';
  const cover = tile.element.querySelector('a.cover');
  cover.dataset.video = choice.own ? 'own' : String(choice.index);
  cover.setAttribute('aria-label', last ? `${title}，播放上次看的 ${label}` : `${title}，播放 ${label}`);
  const chip = cover.querySelector('[data-chip]');
  if (chip) chip.textContent = last ? `上次 · ${label}` : label;
  // The other videos: all of the file's but the one on the cover.
  const also = tile.element.querySelector('.also');
  if (!also) return;
  for (const other of also.querySelectorAll('a[data-video]')) other.hidden = !choice.own && Number(other.dataset.video) === choice.index;
  const shown = [...also.querySelectorAll('a[data-video]:not([hidden])')];
  for (const sep of also.querySelectorAll('.sep')) sep.hidden = !shown.includes(sep.previousElementSibling) || sep.previousElementSibling === shown.at(-1);
  also.hidden = !shown.length;
}
tiles.forEach(applyChoice);
// Set below once the covers switch is wired: shows the covers again for what each card now plays.
let refreshCovers = () => {};
const rechoose = () => { tiles.forEach(applyChoice); refreshCovers(); };

const dropIntent = () => safely(() => sessionStorage.removeItem(B.PLAY_KEY));
// A plain click (or Enter) on a card opens the editor with that video loaded. Any other click first drops a
// choice an earlier click left behind (a navigation that was stopped), so only this click's link can use one;
// a click that opens a new tab or window is left a plain link, which asks first.
document.addEventListener('click', event => {
  dropIntent();
  const link = event.target instanceof Element ? event.target.closest('a[data-video]') : null;
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const tile = tiles.find(item => item.element.contains(link));
  if (!tile) return;
  const onCover = link.classList.contains('cover');
  // The cover plays what is remembered now, not when this page was opened.
  if (onCover) applyChoice(tile);
  const target = link.dataset.video === 'own' ? 'own' : tile.videos[Number(link.dataset.video)];
  const path = safely(() => new URL(link.href).searchParams.get('cheer'));
  const intent = target && path ? B.playIntent(path, target, Date.now(), !onCover) : null;
  if (intent) safely(() => sessionStorage.setItem(B.PLAY_KEY, JSON.stringify(intent)));
}, true);
// Middle clicks open new tabs, which may copy this tab's session storage.
document.addEventListener('auxclick', dropIntent, true);
// Coming back to this page (Back, or a stopped navigation) drops a choice the editor did not take,
// and shows what is remembered now.
window.addEventListener('pageshow', event => {
  dropIntent();
  if (event.persisted) rechoose();
});
window.addEventListener('storage', event => { if (event.key === null || event.key === EDITOR_VIDEOS_KEY) rechoose(); });

// Covers.
const toggle = document.getElementById('covers');
const dialog = document.getElementById('covers-dialog');

function showCovers(on) {
  toggle.setAttribute('aria-checked', String(on));
  for (const tile of tiles) {
    const cover = tile.element.querySelector('a.cover');
    const old = cover.querySelector('img.thumb');
    if (!on) {
      // Removed rather than hidden: no image of another site stays in the page.
      old?.remove();
      cover.classList.remove('has-thumb');
      continue;
    }
    const choice = tile.choice;
    const image = B.coverImage(choice.own ? (choice.link.platform === 'youtube' ? { platform: 'youtube', id: choice.link.id } : null) : tile.videos[choice.index]);
    if (!image || old) continue;
    const img = document.createElement('img');
    img.className = 'thumb';
    img.alt = '';
    img.decoding = 'async';
    img.loading = 'lazy';
    img.width = 320;
    img.height = 180;
    img.referrerPolicy = 'no-referrer';
    // The lazy image uses the rendered 16:9 cover width, even after resizing or rotating.
    // Older browsers get an estimate for the one-, two- and multi-column layouts.
    img.sizes = 'auto, (max-width: 540px) 100vw, (max-width: 900px) 50vw, 33vw';
    // A video without a cover gets YouTube's small grey stand-in (120 px wide): keep the placeholder instead.
    img.addEventListener('load', () => {
      if (!img.isConnected) return; // A request can finish after the visitor switches covers off.
      if (img.naturalWidth < 160) img.remove();
      else cover.classList.add('has-thumb');
    });
    img.addEventListener('error', () => {
      if (!img.isConnected) return;
      img.remove();
      cover.classList.remove('has-thumb');
    });
    img.srcset = image.srcset;
    img.src = image.src;
    cover.prepend(img);
  }
}

if (toggle && dialog && tiles.length) {
  showCovers(B.coversOn(local.get(B.COVERS_KEY)));
  toggle.hidden = false;
  const chooseCovers = on => {
    const stored = B.coverPreference(on);
    if (stored === null) local.remove(B.COVERS_KEY);
    else local.set(B.COVERS_KEY, stored);
    showCovers(on);
  };
  toggle.addEventListener('click', () => {
    if (toggle.getAttribute('aria-checked') === 'true') chooseCovers(false);
    else dialog.showModal();
  });
  document.getElementById('covers-confirm').addEventListener('click', () => {
    dialog.close();
    chooseCovers(true);
  });
  document.getElementById('covers-cancel').addEventListener('click', () => dialog.close());
  // Escape closes it too; either way the focus goes back to the switch.
  dialog.addEventListener('close', () => toggle.focus());
  // Turned off (or the site's data cleared) in another tab, or this page restored from the back-forward
  // cache: follow what is stored now, so no page keeps showing covers the visitor turned off.
  refreshCovers = () => { showCovers(false); showCovers(B.coversOn(local.get(B.COVERS_KEY))); };
  window.addEventListener('storage', event => { if (event.key === B.COVERS_KEY) refreshCovers(); });
}
