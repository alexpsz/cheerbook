// Keep file videos together across both menus. Refresh the selected source when its key or label changes.
import { h, setText } from '/editor/dom.js';
import { menuSize } from '/editor/app-motion.js';
export function setupVideoChoices({
  $,
  t,
  root,
  state,
  VD,
  W,
  fileVideos,
  preferredVideo,
  platformName,
  siteName,
  videoKinds,
  fileVideoChoice,
  loadVideo,
  wireMenu,
}) {
  const playing = entry => VD.sameVideo(entry, state.video?.link),
    offered = files => state.resumeVideo || state.deferredVideo || preferredVideo(files);
  /** Number ambiguous labels by their position in the file, including in the dock. */ function choices(files) {
    const kinds = videoKinds(),
      items = files.map((entry, at) => ({
        at,
        site: siteName(entry),
        kind: kinds[entry.kind],
        current: playing(entry),
      }));
    return items.map(({ at, site, kind, current }) => {
      const name = kind ? `${site} · ${kind}` : site,
        other = row => row.at !== at && row.site === site;
      const text = items.some(row => other(row) && row.kind === kind) ? `${name} ${at + 1}` : name;
      return {
        at,
        current,
        text,
        dock: text === name ? name : `${text}/${items.length}`,
        bare: !kind && items.some(other),
      };
    });
  }
  /** Look up the current file on click. Edits can replace an ID or start without changing its label. */
  const button = ({ at, text }, props) =>
    h(
      'button',
      {
        ...props,
        onclick: () => {
          const files = fileVideos(),
            entry = files[at],
            choice = at === -1 ? offered(files) : entry && !playing(entry) && fileVideoChoice(entry);
          if (choice) loadVideo(choice.link, choice);
        },
      },
      text
    );
  const shown = new WeakMap();
  let previous;
  function render(files = fileVideos()) {
    const video = state.video,
      words = globalThis.CB_MESSAGES; // Before load, consider history updates from other tabs.
    if (
      video &&
      previous?.files === files &&
      previous.link === video.link &&
      previous.fromFile === video.fromFile &&
      previous.words === words
    )
      return;
    previous = video && Object.isFrozen(files) && { files, link: video.link, fromFile: video.fromFile, words };
    const items = choices(files),
      bare = items.some(item => item.bare),
      hint = $('share-videos-kind');
    hint.hidden = !bare;
    setText(hint, bare ? t('editor.share.videoKindHint') : '');
    const menu = $(video ? 'video-alternatives' : 'source-videos');
    $(video ? 'source-videos' : 'video-alternatives').hidden = true;
    let rows = items;
    if (!video) {
      const first = offered(files);
      rows = items.filter(item => !VD.sameVideo(files[item.at], first?.link));
      if (first) rows.unshift({ at: -1, text: t('editor.video.offer.loadNamed', { what: platformName(first.link) }) });
    } else if (items.every(item => item.current)) {
      rows = video.fromFile && items.length ? [{ note: items[0].text }] : []; // Even a single video needs a name on phones without a dock label.
    }
    menu.hidden = !rows.length;
    const key = JSON.stringify(rows); // Preserve focus in open menus without constructing and serializing throwaway nodes.
    if (shown.get(menu) === key) return;
    shown.set(menu, key);
    menu.replaceChildren(
      ...rows.map(item =>
        item.note
          ? h('p', { class: 'menu-note video-source' }, item.note)
          : button(item, video && { class: 'video-choice', 'aria-current': item.current ? 'true' : null })
      )
    );
  }
  let waiting = null; // Move the video choices only after the open menu closes so a row cannot shift under the finger.
  const menus = [$('more-menu'), $('video-more')];
  function move(open) {
    const own = $('source-videos'),
      others = $('video-alternatives');
    const home = (root.dataset.phone && root.dataset.mode === 'watch' ? $('pick-audio') : $('save-local'))
      .parentElement;
    if (own.nextElementSibling !== home) home.before(own);
    const slot = open ? $('video-mark-more') : own;
    if (others.nextElementSibling !== slot) slot.before(others);
  }
  function place(open) {
    if (menus.some(menu => menu.matches(':popover-open'))) waiting = open;
    else move(open);
  }
  for (const menu of menus)
    menu.addEventListener('beforetoggle', event => {
      if (event.newState !== 'closed' || waiting === null) return;
      move(waiting);
      waiting = null;
    });
  function key(kind) {
    return kind === 'video'
      ? fileVideos()
          .map(entry => [siteName(entry), entry.kind, playing(entry)])
          .join('/')
      : '';
  }
  function label(ready, kind) {
    const files = ready && kind === 'video' ? fileVideos() : [];
    $('source').classList.toggle('picked', files.length > 1);
    pick.hidden = files.length < 2;
    if (!pick.hidden) setText(pick, choices(files).find(item => item.current)?.dock || platformName(state.video.link));
  }
  const menu = $('source-menu'),
    pick = $('source-pick'),
    opens = { up: true, stay: true }; // Measure translated names before positioning.
  menu.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return;
    menu.firstElementChild.replaceChildren(
      ...choices(fileVideos()).map(item =>
        button(item, { class: 'video-choice', role: 'menuitemradio', 'aria-checked': String(item.current) })
      )
    );
    const sized = sideBySide => {
      // The opening animation scales the menu. Allow one pixel beyond its layout width.
      menu.toggleAttribute('data-rows', sideBySide);
      menu.style.width = '';
      const size = menuSize(menu);
      return { width: size.width + 1, height: size.height };
    };
    let size = sized(false); // Use a row if a column would overlap the player.
    const room = W.menuRoom({
      anchor: pick.getBoundingClientRect(),
      frame: $('video-frame').getBoundingClientRect(),
      viewport: { width: document.documentElement.clientWidth, height: window.innerHeight },
      width: size.width,
      ...opens,
    });
    if (size.height > room.height) size = sized(true);
    menu.style.width = size.width + 'px';
  });
  wireMenu(menu, pick, opens);
  return { render, place, key, label };
}
