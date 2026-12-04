// The home page passes an explicit video choice or a cover transition to the editor.
import lib from '/browse-lib.js';

await globalThis.CBLocale?.ready;

const B = lib.browse;
// The page's words (/i18n/site.<locale>.js, loaded before this script).
const t = lib.i18n.liveTranslator(() => globalThis.CB_MESSAGES);
const kinds = () => ({ mv: t('site.video.kind.mv'), audio: t('site.video.kind.audio'), performance: t('site.video.kind.performance'), live: t('site.video.kind.live'), other: t('site.video.kind.other') });
const EDITOR_VIDEOS_KEY = 'cheerbook.editor.videos.v1';
const safely = (action, fallback = null) => { try { return action(); } catch { return fallback; } };
const tiles = [...document.querySelectorAll('.tile[data-videos]')].map(element => {
  const videos = B.cardVideos(safely(() => JSON.parse(element.dataset.videos), []));
  return { element, videos, key: element.dataset.key || '', songKey: element.dataset.songKey, choice: { index: 0 } };
}).filter(tile => tile.videos.length);

/**
 * What the cover plays: what the editor would offer first for this cheer in this browser (lib/browse.js
 * `cardChoice`), read again whenever it may have changed (another tab, the back-forward cache, a click).
 */
function applyChoice(tile) {
  const history = safely(() => JSON.parse(localStorage.getItem(EDITOR_VIDEOS_KEY)));
  const choice = B.cardChoice(tile.videos, B.savedRecord(history, tile.key, tile.songKey)) || { index: 0 };
  tile.choice = choice;
  const labels = B.videoLabels(tile.videos, kinds());
  const last = choice.own || choice.index > 0;
  const label = choice.own ? B.linkLabel(choice.link) : labels[choice.index];
  const title = tile.element.querySelector('h3')?.textContent || '';
  const cover = tile.element.querySelector('a.cover');
  cover.dataset.video = choice.own ? 'own' : String(choice.index);
  cover.setAttribute('aria-label', t(last ? 'site.tile.coverPlayLast' : 'site.tile.coverPlay', { title, video: label }));
  updateCover(cover, choice.own ? choice.link : tile.videos[choice.index]);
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
// The cover a click left for the editor (leaveByCover) goes with the choice it was made with.
const dropIntent = () => { safely(() => sessionStorage.removeItem(B.PLAY_KEY)); safely(() => sessionStorage.removeItem(B.COVER_KEY)); unname(); };

// A cover clicked to play becomes the editor's video (continuity): what it looks like is left in this
// tab's session storage for the editor, which draws it again where the video will be before its first frame
// (/editor/cover-sync.js), and this one cover is named for the browser's cross-page transition. No new image is
// ever asked for during the handoff. Back finds no name left (dropIntent on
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
  const width = cover.getBoundingClientRect().width;
  const note = B.coverNote(intent, {
    id: own, palette: poster?.dataset.palette, initial: initial?.textContent,
    scale: width && initial ? parseFloat(getComputedStyle(initial).fontSize) / width : NaN, src,
  });
  if (!note || !safely(() => { sessionStorage.setItem(B.COVER_KEY, JSON.stringify(note)); return true; })) return;
  cover.style.setProperty('view-transition-name', 'cb-cover');
  named = cover;
  return true;
}
{
  // A plain click (or Enter) on a card opens the editor with that video loaded. Any other click first drops a
  // choice an earlier click left behind (a navigation that was stopped), so only this click's link can use one;
  // a click that opens a new tab or window is left a plain link.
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
    const path = safely(() => B.editorLocation(new URL(link.href).search).wanted);
    const intent = target && path ? B.playIntent(path, target, Date.now(), !onCover) : null;
    if (intent && (intent.explicit || (onCover && leaveByCover(link, tile, intent)))) safely(() => sessionStorage.setItem(B.PLAY_KEY, JSON.stringify(intent)));
  }, true);
  // Only a cover's click goes to the editor by a transition; this page is never one's destination.
  // The clicked cover's transition runs on; it is interrupted too when this page is put away mid-way.
  const skip = transition => { B.quietTransition(transition); transition?.skipTransition(); };
  window.addEventListener('pageswap', event => { if (named) B.quietTransition(event.viewTransition); else skip(event.viewTransition); });
  window.addEventListener('pagereveal', event => skip(event.viewTransition));
  // Middle clicks open new tabs, which may copy this tab's session storage.
  document.addEventListener('auxclick', dropIntent, true);
  // Coming back to this page (Back, or a stopped navigation) drops a choice the editor did not take,
  // and shows what is remembered now.
  window.addEventListener('pageshow', event => {
    dropIntent();
    if (event.persisted) refreshCards();
  });
  window.addEventListener('storage', event => { if (event.key === null || event.key === EDITOR_VIDEOS_KEY) refreshCards(); });
}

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

function updateCover(cover, video) {
  const image = B.coverImage(video);
  const old = cover.querySelector('img.thumb');
  if (image && cover.dataset.thumbId === video.id) return;
  if (old) {
    coverSizes.unobserve(cover);
    old.remove();
    cover.classList.remove('has-thumb');
  }
  if (!image) { delete cover.dataset.thumbId; return; }
  cover.dataset.thumbId = video.id;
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

const refreshCards = () => tiles.forEach(applyChoice);
refreshCards();
document.addEventListener('cb-locale-change', refreshCards);
