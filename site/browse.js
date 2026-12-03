// The home page's video cards (rules in lib/browse.js). Two things only:
// 1. A plain click on a card with videos records, in this tab's session storage, that the visitor
//    chose to load that video; the editor reads it once. The address stays a plain `?cheer=` link,
//    so a copied, shared or reopened link still asks before loading a video.
// 2. Covers: off unless this browser turned them on after the confirmation; while off, no image of
//    another site is in the page. Turning them off removes every cover image at once.
import lib from '/browse-lib.js';

const B = lib.browse;
// The page's words (/i18n/site.<locale>.js, loaded before this script).
const words = globalThis.CB_MESSAGES || { locale: 'zh-Hans', messages: {} };
const t = lib.i18n.translator({ locale: words.locale, messages: words.messages, warn: message => console.warn(message) });
const KINDS = { mv: t('site.video.kind.mv'), audio: t('site.video.kind.audio'), performance: t('site.video.kind.performance'), live: t('site.video.kind.live'), other: t('site.video.kind.other') };
const EDITOR_VIDEOS_KEY = 'cheerbook.editor.videos.v1';
const safely = (action, fallback = null) => { try { return action(); } catch { return fallback; } };
const local = {
  get: key => safely(() => localStorage.getItem(key)),
  set: (key, value) => safely(() => localStorage.setItem(key, value)),
  remove: key => safely(() => localStorage.removeItem(key)),
};

// Leaving for another language (/locale.js): the page the visitor lands on does everything, and this one
// nothing. No card is touched, no listener is added (Back, another tab's storage, a click would otherwise drop
// the video choice in session storage or fetch covers), and no image of another site is asked for.
const leaving = globalThis.__cbRedirecting === true;

const tiles = leaving ? [] : [...document.querySelectorAll('.tile[data-videos]')].map(element => {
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
  const labels = B.videoLabels(tile.videos, KINDS);
  const last = choice.own || choice.index > 0;
  const label = choice.own ? B.linkLabel(choice.link) : labels[choice.index];
  const title = tile.element.querySelector('h3')?.textContent || '';
  const cover = tile.element.querySelector('a.cover');
  cover.dataset.video = choice.own ? 'own' : String(choice.index);
  cover.setAttribute('aria-label', t(last ? 'site.tile.coverPlayLast' : 'site.tile.coverPlay', { title, video: label }));
  const chip = cover.querySelector('[data-chip]');
  if (chip) chip.textContent = last ? t('site.tile.chipLast', { video: label }) : label;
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

// The cover a click left for the editor (leaveByCover) goes with the choice it was made with.
const dropIntent = () => { safely(() => sessionStorage.removeItem(B.PLAY_KEY)); safely(() => sessionStorage.removeItem(B.COVER_KEY)); unname(); };

// A cover clicked to play becomes the editor's video (continuity): what it looks like is left in this
// tab's session storage for the editor, which draws it again where the video will be before its first frame
// (/editor/cover-sync.js), and this one cover is named for the browser's cross-page transition. No new image is
// ever asked for: with covers off the editor draws the same sleeve. Back finds no name left (dropIntent on
// pageshow), and only this click's navigation may run a transition (pageswap), so going back never morphs.
let named = null;
function unname() {
  named?.style.removeProperty('view-transition-name');
  named = null;
}
function leaveByCover(cover, tile, intent) {
  // A visitor who asked for less motion goes straight to the editor, with nothing drawn over its player; and only a
  // YouTube video has a cover to hand over. Both are known before anything of the page is measured.
  if (safely(() => matchMedia('(prefers-reduced-motion: reduce)').matches, true)) return;
  const own = tile.choice.own && tile.choice.link?.platform === 'youtube' ? tile.choice.link.id : null;
  if (intent.own === true ? !own : intent.platform !== 'youtube') return;
  const poster = cover.querySelector('.poster');
  const initial = poster?.querySelector('.initial');
  const img = cover.querySelector('img.thumb');
  const src = cover.classList.contains('has-thumb') && img ? img.currentSrc : null;
  // Measured even with an image: the editor draws the sleeve instead when covers were turned off meanwhile.
  const width = cover.getBoundingClientRect().width;
  const note = B.coverNote(intent, {
    id: own, palette: poster?.dataset.palette, initial: initial?.textContent,
    scale: width && initial ? parseFloat(getComputedStyle(initial).fontSize) / width : NaN, src,
  });
  if (!note || !safely(() => { sessionStorage.setItem(B.COVER_KEY, JSON.stringify(note)); return true; })) return;
  cover.style.setProperty('view-transition-name', 'cb-cover');
  named = cover;
}
if (!leaving) {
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
    if (intent && onCover) leaveByCover(link, tile, intent);
  }, true);
  // Only a cover's click goes to the editor by a transition; this page is never one's destination.
  // (A skipped transition rejects its `ready` promise; nothing waits on it.)
  const skip = transition => { transition?.ready.catch(() => {}); transition?.skipTransition(); };
  window.addEventListener('pageswap', event => { if (!named) skip(event.viewTransition); });
  window.addEventListener('pagereveal', event => skip(event.viewTransition));
  // Middle clicks open new tabs, which may copy this tab's session storage.
  document.addEventListener('auxclick', dropIntent, true);
  // Coming back to this page (Back, or a stopped navigation) drops a choice the editor did not take,
  // and shows what is remembered now.
  window.addEventListener('pageshow', event => {
    dropIntent();
    if (event.persisted) rechoose();
  });
  window.addEventListener('storage', event => { if (event.key === null || event.key === EDITOR_VIDEOS_KEY) rechoose(); });
}

// Covers.
const toggle = document.getElementById('covers');
const dialog = document.getElementById('covers-dialog');

// Use the grid's actual slot as the fallback for browsers without auto sizes.
// A filtered-out card receives its correct width when it becomes visible again.
function sizeCover(cover, img) {
  const width = Math.ceil(cover.getBoundingClientRect().width);
  if (width) img.sizes = 'auto, ' + width + 'px';
}
const coverSizes = new ResizeObserver(entries => {
  for (const { target } of entries) {
    const img = target.querySelector('img.thumb');
    if (img) sizeCover(target, img);
  }
});

function showCovers(on) {
  toggle.setAttribute('aria-checked', String(on));
  for (const tile of tiles) {
    const cover = tile.element.querySelector('a.cover');
    const old = cover.querySelector('img.thumb');
    if (!on) {
      // Removed rather than hidden: no image of another site stays in the page.
      coverSizes.unobserve(cover);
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
    sizeCover(cover, img);
    coverSizes.observe(cover);
    let remaining = image.candidates;
    function unavailable() {
      if (!img.isConnected) return;
      cover.classList.remove('has-thumb');
      const index = remaining.findIndex(candidate => candidate.src === img.currentSrc);
      // Some engines clear currentSrc on a network error. Always drop at least one tier.
      remaining = remaining.slice(0, index < 0 ? -1 : index);
      if (remaining.length) {
        img.removeAttribute('srcset');
        img.src = remaining.at(-1).src;
      } else {
        coverSizes.unobserve(cover);
        img.remove();
      }
    }
    img.addEventListener('error', unavailable);
    img.addEventListener('load', () => {
      if (!img.isConnected) return;
      const src = img.currentSrc;
      const ready = () => cover.classList.add('has-thumb');
      if (!img.srcset) {
        if (img.naturalWidth <= 120) unavailable(); else ready();
        return;
      }
      // naturalWidth from a width-descriptor list is density-corrected. Only suspect
      // responses need their intrinsic width checked against YouTube's 120px stand-in.
      if (img.naturalWidth > 120 && img.naturalWidth >= img.clientWidth * .6) { ready(); return; }
      const raw = new Image();
      raw.referrerPolicy = 'no-referrer';
      raw.onload = raw.onerror = () => {
        if (!img.isConnected || img.currentSrc !== src) return;
        if (raw.naturalWidth <= 120) unavailable(); else ready();
      };
      raw.src = src;
    });
    img.srcset = image.srcset;
    img.src = image.src;
    cover.prepend(img);
  }
}

if (!leaving && toggle && dialog && tiles.length) {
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
