// Choosing among the videos a cheer file carries: the group of them in the menus (the video's own while its
// timing bar is open, "⋯" otherwise, and "⋯" before any video is loaded), and the picker on the dock's source
// label, shown only when the file carries two or more. Both list the videos by the same names and mark the
// one now playing; the share dialog says when those names cannot tell two videos apart. app.js hands over what it knows through the names below and calls `render()` when the
// choices may have changed, `place()` when the timing bar opens or folds or the layout changes, `key()` and
// `label()` from its source label's own refresh.
import { h, clear, setText } from '/editor/dom.js';

export function setupVideoChoices({ $, t, root, state, VD, W, fileVideos, preferredVideo, platformName, videoKinds, fileVideoChoice, loadVideo, wireMenu }) {
  const loaded = kind => kind === 'video' ? fileVideos() : [];
  const index = files => files.findIndex(entry => VD.sameVideo(entry, state.video.link));
  // What tells the file's videos apart for someone choosing one: the type its maker gave it ("YouTube · MV").
  // Where two would read the same (no type, or the same one), the place in the file is added ("YouTube 2").
  function names(files) {
    const kinds = videoKinds();
    const plain = files.map(entry => {
      const link = VD.linkFromFile(entry), platform = platformName(link);
      const site = link.platform === 'bilibili' && link.page > 1 ? t('editor.video.platformPage', { platform, page: link.page }) : platform;
      return { site, kind: kinds[entry.kind] };
    });
    return plain.map(({ site, kind }, at) => {
      const name = kind ? `${site} · ${kind}` : site;
      const alone = plain.filter(other => other.site === site && other.kind === kind).length === 1;
      return { name, alone, site, typed: !!kind, text: alone ? name : `${name} ${at + 1}` };
    });
  }

  // The share dialog's one line under its list of videos, where their types are chosen: a video left without
  // a type beside another on the same site has only a number, or nothing, to be told from it. It stops nothing.
  function hint() {
    const named = names(fileVideos());
    const bare = named.some(entry => !entry.typed && named.some(other => other !== entry && other.site === entry.site));
    $('share-videos-kind').hidden = !bare;
    setText($('share-videos-kind'), bare ? t('editor.share.videoKindHint') : '');
  }

  // One button for each of the file's videos; `mark` gives each what says whether it is the one now playing.
  function rows(mark, close) {
    const files = fileVideos(), named = names(files);
    return files.map((entry, at) => {
      const current = !!state.video?.link && VD.sameVideo(entry, state.video.link);
      return h('button', { type: 'button', ...mark(current), onclick: () => {
        close?.();
        if (!current) { const choice = fileVideoChoice(entry); loadVideo(choice.link, choice); }
      } }, named[at].text);
    });
  }

  function render() {
    hint();
    const video = state.video, files = fileVideos();
    const menu = clear($(video ? 'video-alternatives' : 'source-videos'));
    $(video ? 'source-videos' : 'video-alternatives').hidden = true;
    if (!video) {
      // Nothing is loaded: the video that would be, by what loading it does, then the file's others by name.
      const first = state.resumeVideo || state.deferredVideo || preferredVideo(files);
      if (first) menu.append(h('button', { type: 'button', onclick: () => loadVideo(first.link, first) },
        t('editor.video.offer.loadNamed', { what: platformName(first.link) })));
      menu.append(...rows(() => ({})).filter((row, at) => !VD.sameVideo(files[at], first?.link)));
    } else if (files.some(entry => !VD.sameVideo(entry, video.link))) {
      menu.append(...rows(current => ({ class: 'video-choice', 'aria-current': current ? 'true' : null })));
    }
    if (video?.fromFile && files.some(entry => VD.sameVideo(entry, video.link))) {
      menu.append(h('p', { class: 'menu-note' }, t('editor.video.attachment.unchecked')));
    }
    menu.hidden = !menu.childElementCount;
  }

  /** Where the group sits: in the video's own menu while its timing bar is open, in "⋯" once that is folded.
      A phone that is watching has no picker on its dock, so there "⋯" opens with the videos; elsewhere they
      follow the materials. */
  function place(open) {
    const own = $('source-videos'), others = $('video-alternatives');
    const home = root.dataset.phone && root.dataset.mode === 'watch' ? $('pick-audio').parentElement : $('save-local').parentElement;
    if (own.nextElementSibling !== home) home.before(own);
    const slot = open ? $('video-mark-more') : own;
    if (others.nextElementSibling !== slot) slot.before(others);
  }

  /** What the dock's label depends on here: the videos the file carries, their types, and which one is loaded. */
  function key(kind) {
    const files = loaded(kind);
    return files.map(entry => entry.kind || '') + '/' + (files.length ? index(files) : -1);
  }

  /** With two or more videos the plain label gives way to the picker, named "YouTube · MV" (or "YouTube 1/2"). */
  function label(ready, kind) {
    const files = loaded(kind), several = ready && files.length > 1;
    $('source').classList.toggle('picked', several);
    $('source-pick').hidden = !several;
    if (!several) return;
    const at = index(files), named = names(files)[at];
    $('source-pick').textContent = !named ? platformName(state.video.link)
      : named.alone ? named.name : `${named.name} ${at + 1}/${files.length}`;
  }

  // The picker's menu opens over its button, their left edges together, and stays on its side of the player
  // whatever room is there (below). Its listener comes before the wiring, so the names are in and measured
  // when the menu is placed.
  const menu = $('source-menu'), pick = $('source-pick'), opens = { up: true, start: true, stay: true };
  menu.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return;
    clear(menu.firstElementChild).append(...rows(current => ({ class: 'video-choice', role: 'menuitemradio', 'aria-checked': String(current) }),
      () => menu.hidePopover()));
    // The menu is as wide as its longest name, so the dot sits beside the name. Placing a menu reads its
    // width as a length, which a closed popover does not have: measure it shown-but-hidden and pin it.
    const measure = sideBySide => {
      menu.toggleAttribute('data-rows', sideBySide);
      Object.assign(menu.style, { width: '', maxHeight: 'none', visibility: 'hidden', display: 'block' });
      const size = { width: menu.offsetWidth + 1, height: menu.offsetHeight }; // the layout size: a closed menu is scaled down for its opening motion
      Object.assign(menu.style, { maxHeight: '', visibility: '', display: '' });
      return size;
    };
    // Under a player that leaves the names no room in a column (watching with the cue band off: the dock is
    // all there is below the player), they go side by side instead, over the dock: the menu stays by its
    // button, never over the player, and does not scroll in a slit.
    let size = measure(false);
    const room = W.menuRoom({ anchor: pick.getBoundingClientRect(), frame: $('video-frame').getBoundingClientRect(),
      viewport: { width: document.documentElement.clientWidth, height: window.innerHeight }, width: size.width, start: opens.start });
    if (size.height > room.floor - room.ceiling) size = measure(true);
    menu.style.width = size.width + 'px';
  });
  wireMenu(menu, pick, opens);

  return { render, place, key, label };
}
