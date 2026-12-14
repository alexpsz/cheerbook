// The home page passes an explicit video choice or a cover transition to the editor.
import lib from '/browse-lib.js';
await globalThis.CBLocale?.ready;
const B = lib.browse;
const t = lib.i18n.liveTranslator(() => globalThis.CB_MESSAGES); // /i18n/site.<locale>.js loads before this script.
const safely = (action, fallback = null) => {
  try {
    return action();
  } catch {
    return fallback;
  }
};
const readHistory = () => safely(() => JSON.parse(localStorage.getItem(B.HISTORY_KEY)));
const tiles = [...document.querySelectorAll('.tile[data-videos]')]
  .map(element => {
    const videos = B.cardVideos(safely(() => JSON.parse(element.dataset.videos), []));
    return { element, videos, key: element.dataset.key || '', songKey: element.dataset.songKey, choice: { index: 0 } };
  })
  .filter(tile => tile.videos.length);
/** Choose the same first video as the editor, including the listener's playback history. */ function applyChoice(
  tile,
  history = readHistory()
) {
  const choice = B.cardChoice(tile.videos, B.savedRecord(history, tile.key, tile.songKey));
  tile.choice = choice;
  const also = tile.element.querySelector('.also'),
    entries = [...also.querySelectorAll('a[data-video]')]; // The list localizes names and numbers.
  const last = choice.own || choice.index > 0,
    label = choice.own ? B.linkLabel(choice.link) : entries[choice.index].textContent;
  const title = tile.element.querySelector('h3')?.textContent || '',
    cover = tile.element.querySelector('a.cover');
  cover.dataset.video = choice.own ? 'own' : String(choice.index);
  cover.setAttribute(
    'aria-label',
    t(last ? 'site.tile.coverPlayLast' : 'site.tile.coverPlay', { title, video: label })
  );
  updateCover(cover, choice.own ? choice.link : tile.videos[choice.index]);
  const chip = cover.querySelector('[data-chip]');
  if (chip) chip.textContent = last ? t('site.tile.chipLast', { video: label }) : label;
  for (const other of entries) other.hidden = !choice.own && Number(other.dataset.video) === choice.index; // Exclude the clip on the cover.
  const shown = entries.filter(other => !other.hidden);
  for (const sep of also.querySelectorAll('.sep'))
    sep.hidden = !shown.includes(sep.previousElementSibling) || sep.previousElementSibling === shown.at(-1);
  also.hidden = !shown.length;
}
// The cover a click left for the editor (leaveByCover) goes with the choice it was made with.
const dropIntent = () => {
  safely(() => sessionStorage.removeItem(B.PLAY_KEY));
  safely(() => sessionStorage.removeItem(B.COVER_KEY));
  unname();
};
let named = null; // Only the clicked cover may participate in pageswap. Clear its transition state on pageshow, including Back.
function unname() {
  named?.style.removeProperty('view-transition-name');
  named = null;
}
function leaveByCover(cover, tile, intent) {
  // Before measuring, skip transitions for reduced motion or videos without a YouTube cover.
  if (safely(() => matchMedia('(prefers-reduced-motion: reduce)').matches, true)) return;
  const own = tile.choice.own && tile.choice.link?.platform === 'youtube' ? tile.choice.link.id : null;
  if (intent.own === true ? !own : intent.platform !== 'youtube') return;
  const poster = cover.querySelector('.poster'),
    initial = poster?.querySelector('.initial'),
    img = cover.querySelector('img.thumb');
  const src = cover.classList.contains('has-thumb') && img ? img.currentSrc : null,
    width = cover.getBoundingClientRect().width;
  const note = B.coverNote(intent, {
    id: own,
    palette: poster?.dataset.palette,
    initial: initial?.textContent,
    scale: width && initial ? parseFloat(getComputedStyle(initial).fontSize) / width : NaN,
    src,
  });
  if (
    !note ||
    !safely(() => {
      sessionStorage.setItem(B.COVER_KEY, JSON.stringify(note));
      return true;
    })
  )
    return;
  cover.style.setProperty('view-transition-name', 'cb-cover');
  named = cover;
  return true;
}
{
  document.addEventListener(
    'click',
    event => {
      dropIntent(); // Only plain clicks and Enter in this tab can set a new choice.
      const link = event.target instanceof Element ? event.target.closest('a[data-video]') : null;
      if (
        !link ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const tile = tiles.find(item => item.element.contains(link));
      if (!tile) return;
      const onCover = link.classList.contains('cover');
      if (onCover) applyChoice(tile); // The cover plays what is remembered now, not when this page was opened.
      const target = link.dataset.video === 'own' ? 'own' : tile.videos[Number(link.dataset.video)];
      const path = safely(() => B.editorLocation(new URL(link.href).search).wanted),
        intent = target && path ? B.playIntent(path, target, Date.now(), !onCover) : null;
      if (intent && (intent.explicit || (onCover && leaveByCover(link, tile, intent))))
        safely(() => sessionStorage.setItem(B.PLAY_KEY, JSON.stringify(intent)));
    },
    true
  );
  // Only outgoing cover clicks animate. Stop even that transition if the page leaves mid-flight.
  window.addEventListener('pageswap', event => {
    if (named) B.quietTransition(event.viewTransition);
    else B.skipTransition(event.viewTransition);
  });
  window.addEventListener('pagereveal', event => B.skipTransition(event.viewTransition));
  document.addEventListener('auxclick', dropIntent, true); // Middle clicks open new tabs, which may copy this tab's session storage.
  window.addEventListener('pageshow', event => {
    // On Back or cancelled navigation drop the unclaimed choice and reload stored choices.
    dropIntent();
    if (event.persisted) refreshCards();
  });
  window.addEventListener('storage', event => {
    if (event.key === null || event.key === B.HISTORY_KEY) refreshCards();
  });
}
function sizeCover(cover, img = cover.querySelector('img.thumb')) {
  // Without auto sizing, measure even cards returning after a filter.
  if (!img) return;
  const width = Math.ceil(cover.getBoundingClientRect().width);
  if (width) img.sizes = 'auto, ' + width + 'px';
}
const coverSizes = new ResizeObserver(entries => {
  for (const { target } of entries) sizeCover(target);
});
function updateCover(cover, video) {
  const image = B.coverImage(video),
    old = cover.querySelector('img.thumb');
  if (image && cover.dataset.thumbId === video.id) return;
  if (old) {
    coverSizes.unobserve(cover);
    old.remove();
    cover.classList.remove('has-thumb');
  }
  if (!image) {
    delete cover.dataset.thumbId;
    return;
  }
  cover.dataset.thumbId = video.id;
  const img = Object.assign(document.createElement('img'), {
    className: 'thumb',
    alt: '',
    decoding: 'async',
    loading: 'lazy',
    width: 320,
    height: 180,
    referrerPolicy: 'no-referrer',
  });
  sizeCover(cover, img);
  coverSizes.observe(cover);
  let remaining = image.candidates;
  function unavailable() {
    if (!img.isConnected) return;
    cover.classList.remove('has-thumb');
    const index = remaining.findIndex(candidate => candidate.src === img.currentSrc);
    remaining = remaining.slice(0, index < 0 ? -1 : index); // Some engines clear currentSrc on a network error. Always drop at least one tier.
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
    const src = img.currentSrc,
      ready = () => cover.classList.add('has-thumb');
    if (!img.srcset) {
      if (img.naturalWidth <= 120) unavailable();
      else ready();
      return;
    }
    // A width list density-corrects naturalWidth. Check intrinsic width only for suspected YouTube 120px placeholders.
    if (img.naturalWidth > 120 && img.naturalWidth >= img.clientWidth * 0.6) {
      ready();
      return;
    }
    const raw = new Image();
    raw.referrerPolicy = 'no-referrer';
    raw.onload = raw.onerror = () => {
      if (!img.isConnected || img.currentSrc !== src) return;
      if (raw.naturalWidth <= 120) unavailable();
      else ready();
    };
    raw.src = src;
  });
  Object.assign(img, { srcset: image.srcset, src: image.src });
  cover.prepend(img);
}
function refreshCards() {
  if (!tiles.length) return;
  const history = readHistory();
  tiles.forEach(tile => applyChoice(tile, history));
}
refreshCards();
document.addEventListener('cb-locale-change', refreshCards);
