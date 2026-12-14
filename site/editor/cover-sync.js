(function () {
  // Restore a matching home click after locale.js but before styles and capture. Hand off on player load or failure.
  'use strict';
  var html = document.documentElement;
  window.addEventListener('pageswap', function (event) {
    skipTransition(event.viewTransition);
  });
  quietTransition(document.activeViewTransition); // Hold now. The browser may abort before pagereveal.

  var cover = take(),
    mounted = false;
  window.addEventListener('pagereveal', function (event) {
    var transition = event.viewTransition;
    if (!transition) {
      html.removeAttribute('data-cover-morph');
      return;
    }
    if (!cover) {
      skipTransition(transition);
      return;
    }
    quietTransition(transition);
    transition.finished.then(done, done);
    function done() {
      html.removeAttribute('data-cover-morph');
    }
  });
  if (!cover) return;
  html.setAttribute('data-cover', 'loading');
  html.setAttribute('data-cover-morph', '');
  window.__cbCover = { id: cover.id, element: null };
  var expect = Object.assign(document.createElement('link'), { rel: 'expect', href: '#video-frame' }); // Hold first paint until video layout.
  expect.setAttribute('blocking', 'render');
  document.head.appendChild(expect);
  var watch = new MutationObserver(function () {
    // Pre-paint records let the cover appear in the first transition frame.
    var scripts = document.querySelectorAll('script[type="module"][src^="/editor/app.js"]:not([blocking])');
    for (var i = 0; i < scripts.length; i++) scripts[i].setAttribute('blocking', 'render');
    mount();
  });
  watch.observe(html, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', mount);
  mount();
  /** This tab's cover note, if it is for this page now; it is removed either way. */ function take() {
    var raw = null,
      play = null;
    try {
      raw = window.sessionStorage.getItem(KEY);
      if (raw !== null) window.sessionStorage.removeItem(KEY);
      play = window.sessionStorage.getItem(PLAY_KEY);
    } catch (error) {
      return null;
    }
    if (raw === null || raw.length > MAX_INTENT || play === null || play.length > MAX_INTENT) return null;
    // Less motion asked for: the editor opens as from any link, with nothing over its player.
    try {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
    } catch (error) {
      return null;
    }
    var note, intent;
    try {
      note = JSON.parse(raw);
      intent = JSON.parse(play);
    } catch (error) {
      return null;
    }
    if (!note || typeof note !== 'object' || !intent || typeof intent !== 'object') return null;
    var path = editorLocation(location.search).wanted,
      age = Date.now() - note.at;
    // A draft from Liveglow in the address wins over the library link, so the editor opens no video for it.
    if (typeof note.path !== 'string' || note.path !== path || intent.path !== path || location.hash.length > 1)
      return null;
    if (typeof note.at !== 'number' || !(age >= 0 && age <= TTL) || intent.at !== note.at) return null;
    if (typeof note.id !== 'string' || !ID.test(note.id) || (intent.own !== true && intent.id !== note.id)) return null;
    return fromHome(document.referrer, location.origin)
      ? Object.assign({ id: note.id, initial: '' }, coverLook(note.id, note))
      : null;
  }

  function mount() {
    if (mounted) return;
    var frame = document.getElementById('video-frame'),
      panel = document.getElementById('video-panel');
    var editor = document.getElementById('editor');
    if (!frame || !panel || !editor) return;
    mounted = true;
    watch.disconnect();
    var element = Object.assign(document.createElement('div'), { id: 'video-cover', className: 'video-cover' });
    element.setAttribute('aria-hidden', 'true');
    element.dataset.palette = cover.palette;
    var sleeve = document.createElement('span');
    sleeve.className = 'video-cover-sleeve';
    var initial = Object.assign(document.createElement('span'), { className: 'initial', textContent: cover.initial });
    if (cover.scale) initial.style.setProperty('font-size', (cover.scale * 100).toFixed(3) + 'cqw'); // Size the initial relative to the cover width.
    sleeve.appendChild(initial);
    element.appendChild(sleeve);
    if (cover.src) {
      var img = document.createElement('img');
      Object.assign(img, { className: 'video-cover-img', alt: '', decoding: 'sync', referrerPolicy: 'no-referrer' });
      img.addEventListener('error', function () {
        img.remove();
      });
      img.src = cover.src;
      element.appendChild(img);
    }
    panel.hidden = false;
    editor.dataset.video = 'frame';
    frame.appendChild(element);
    window.__cbCover.element = element;
  }
})();
