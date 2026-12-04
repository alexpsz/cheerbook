// Choosing among the videos a cheer file carries: the "other videos" group of the video menu (and of the
// source menu before any video is loaded), and the picker on the dock's source label, shown only when the
// file carries two or more. app.js hands over what it knows through the names below and calls `render()`
// when the choices may have changed, `key()` and `label()` from its source label's own refresh.
import { h, clear } from '/editor/dom.js';

export function setupVideoChoices({ $, t, state, VD, fileVideos, preferredVideo, platformName, videoKinds, describeFileVideo, fileVideoChoice, loadVideo }) {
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
      return { name, alone, text: alone ? name : `${name} ${at + 1}` };
    });
  }

  function render() {
    const video = state.video, files = fileVideos();
    const menu = $(video ? 'video-alternatives' : 'source-videos');
    $(video ? 'source-videos' : 'video-alternatives').hidden = true;
    const first = video ? null : state.resumeVideo || state.deferredVideo || preferredVideo(files);
    const choices = [];
    if (first) choices.push({ ...first, label: t('editor.video.offer.loadNamed', { what: platformName(first.link) }) });
    for (const entry of files) {
      if (!VD.sameVideo(entry, video?.link || first?.link)) choices.push({ ...fileVideoChoice(entry), label: describeFileVideo(entry) });
    }
    clear(menu).append(...choices.map(choice => h('button', { type: 'button',
      onclick: () => loadVideo(choice.link, choice) }, choice.label)));
    if (video?.fromFile && files.some(entry => VD.sameVideo(entry, video.link))) {
      menu.append(h('p', { class: 'menu-note' }, t('editor.video.attachment.unchecked')));
    }
    menu.hidden = !menu.childElementCount;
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

  // Registered before app.js wires the menu, so the names are in and measured when the menu is placed.
  $('source-menu').addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return;
    const menu = $('source-menu'), files = fileVideos(), video = state.video, named = names(files);
    clear(menu.firstElementChild).append(...files.map((entry, at) => {
      const current = !!video?.link && VD.sameVideo(entry, video.link);
      return h('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(current), onclick: () => {
        $('source-menu').hidePopover();
        if (!current) { const choice = fileVideoChoice(entry); loadVideo(choice.link, choice); }
      } }, named[at].text);
    }));
    // The menu is as wide as its longest name, so the check sits beside the name. Placing a menu reads its
    // width as a length, which a closed popover does not have: measure it once shown-but-hidden and pin it.
    menu.style.width = '';
    menu.style.visibility = 'hidden';
    menu.style.display = 'block';
    const wide = menu.offsetWidth + 1; // the layout width: a closed menu is scaled down for its opening motion
    menu.style.display = menu.style.visibility = '';
    menu.style.width = wide + 'px';
  });

  return { render, key, label };
}
