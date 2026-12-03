// The home page's cover, drawn again where the video will be, before the editor's first frame (continuity).
// A classic script that runs in <head> right after /locale.js, ahead of the stylesheets: the site
// allows no inline script, but a script of its own in <head> runs before anything is drawn.
//
// A click on a card's cover (site/browse.js) leaves what that cover looked like in this tab's session storage
// (lib/browse.js coverNote). Read here once, and taken away at once, so a reload or a later visit draws nothing.
// It counts only when it is for this very page: the `?cheer=` file it was made for, reached from the home page
// within moments of the click, with the click's choice to play that YouTube video still waiting for the editor.
// Then, before the first frame:
// - the video area is open at its size (html[data-cover], editor.css) with the same cover in it: the card's image
//   when covers were on and it had loaded (the same address, so the browser has it), otherwise the same sleeve,
//   its first letter at the same proportion of the width. Never another image: with covers off none is asked for;
// - the browser's cross-page transition finds that cover under the name the home page gave the clicked one, and
//   the name is taken away when the transition ends, so leaving or coming back never pairs it again.
// /editor/cover.js (the editor's module) then hands the place over to the player, or says it failed.
//
// Leaving for another language (/locale.js set window.__cbRedirecting before this runs): nothing is read,
// written or drawn; the page in that language decides. No transition ever starts from the editor, and one into it
// runs only to show this cover.
(function () {
  'use strict';
  // The same rules as lib/browse.js (COVER_KEY, PLAY_KEY, PLAY_TTL, HOME_PATH, COVER_SRC); tests/cover.test.js
  // checks that they agree.
  var KEY = 'cheerbook.cover.v1';
  var PLAY_KEY = 'cheerbook.play.v1';
  var TTL = 30000;
  var HOME = /^\/(?:(?:ja|en|ko)\/)?(?:index\.html)?$/;
  var ID = /^[A-Za-z0-9_-]{11}$/;
  var SRC = /^https:\/\/i\.ytimg\.com\/vi\/([A-Za-z0-9_-]{11})\/(?:mq|hq|sd|maxres)default\.jpg$/;
  // The covers switch (lib/browse.js COVERS_KEY, COVERS_ON; off unless turned on).
  var COVERS_KEY = 'cheerbook.browse.covers.v1';
  var COVERS_ON = 'on';
  var html = document.documentElement;

  // A skipped transition rejects its `ready` promise; nothing waits on it.
  function skip(transition) {
    if (!transition) return;
    if (transition.ready) transition.ready.catch(function () {});
    transition.skipTransition();
  }
  window.addEventListener('pageswap', function (event) { skip(event.viewTransition); });

  var cover = window.__cbRedirecting === true ? null : take();
  var mounted = false;

  window.addEventListener('pagereveal', function (event) {
    var transition = event.viewTransition;
    if (!transition) { html.removeAttribute('data-cover-morph'); return; }
    if (!cover) { skip(transition); return; }
    // Skipped after all (a hidden tab, a page too slow): `ready` rejects, and nothing waits on it.
    transition.ready.catch(function () {});
    transition.finished.then(done, done);
    function done() { html.removeAttribute('data-cover-morph'); }
  });
  if (!cover) return;

  html.setAttribute('data-cover', 'loading');
  html.setAttribute('data-cover-morph', '');
  window.__cbCover = { id: cover.id, element: null };
  // Hold the first frame until the video area is in the page (where the browser supports it).
  var expect = document.createElement('link');
  expect.rel = 'expect';
  expect.href = '#video-frame';
  expect.setAttribute('blocking', 'render');
  document.head.appendChild(expect);
  // Mutation records are delivered before the browser draws again, so the cover is in place in the frame that
  // first shows the video area. They also arrive before the parser runs a script it has just read (the HTML
  // parser's microtask checkpoint at </script>): the editor's module is made render-blocking then, so the first
  // frame, which the transition morphs to, already has the editor's watching layout and not a passing one.
  var watch = new MutationObserver(function () {
    var scripts = document.querySelectorAll('script[type="module"][src^="/editor/app.js"]:not([blocking])');
    for (var i = 0; i < scripts.length; i++) scripts[i].setAttribute('blocking', 'render');
    mount();
  });
  watch.observe(html, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', mount);
  mount();

  /** This tab's cover note, if it is for this page now; it is removed either way. */
  function take() {
    var raw = null, play = null;
    try {
      raw = window.sessionStorage.getItem(KEY);
      if (raw !== null) window.sessionStorage.removeItem(KEY);
      play = window.sessionStorage.getItem(PLAY_KEY);
    } catch (error) { return null; }
    if (raw === null || raw.length > 8000 || play === null || play.length > 8000) return null;
    // Less motion asked for: the editor opens as from any link, with nothing over its player.
    try { if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null; } catch (error) { return null; }
    var note, intent;
    try { note = JSON.parse(raw); intent = JSON.parse(play); } catch (error) { return null; }
    if (!note || typeof note !== 'object' || !intent || typeof intent !== 'object') return null;
    var path = new URLSearchParams(location.search).get('cheer');
    var age = Date.now() - note.at;
    // A draft from Liveglow in the address wins over the library link, so the editor opens no video for it.
    if (typeof note.path !== 'string' || note.path !== path || intent.path !== path || location.hash.length > 1) return null;
    if (typeof note.at !== 'number' || !(age >= 0 && age <= TTL) || intent.at !== note.at) return null;
    if (typeof note.id !== 'string' || !ID.test(note.id) || (intent.own !== true && intent.id !== note.id)) return null;
    if (!fromHome()) return null;
    var src = typeof note.src === 'string' ? SRC.exec(note.src) : null;
    return {
      id: note.id,
      palette: note.palette === 'blue' ? 'blue' : 'rose',
      initial: typeof note.initial === 'string' && note.initial.length <= 16 ? note.initial : '',
      scale: typeof note.scale === 'number' && note.scale > 0 && note.scale < 1 ? note.scale : 0,
      src: src && src[1] === note.id ? note.src : '',
    };
  }

  function coversOn() {
    try { return window.localStorage.getItem(COVERS_KEY) === COVERS_ON; } catch (error) { return false; }
  }

  function fromHome() {
    try {
      var from = new URL(document.referrer);
      return from.origin === location.origin && HOME.test(from.pathname);
    } catch (error) { return false; }
  }

  function mount() {
    if (mounted) return;
    var frame = document.getElementById('video-frame');
    var panel = document.getElementById('video-panel');
    var editor = document.getElementById('editor');
    if (!frame || !panel || !editor) return;
    mounted = true;
    watch.disconnect();
    var element = document.createElement('div');
    element.id = 'video-cover';
    element.className = 'video-cover';
    element.setAttribute('aria-hidden', 'true');
    element.dataset.palette = cover.palette;
    var sleeve = document.createElement('span');
    sleeve.className = 'video-cover-sleeve';
    var initial = document.createElement('span');
    initial.className = 'initial';
    initial.textContent = cover.initial;
    // The card's first letter in proportion to the cover's width (container units, editor.css).
    if (cover.scale) initial.style.setProperty('font-size', (cover.scale * 100).toFixed(3) + 'cqw');
    sleeve.appendChild(initial);
    element.appendChild(sleeve);
    // The image only while covers are still on: turned off since the click (in another tab, say), or unreadable,
    // the sleeve alone is drawn and no image of another site is asked for.
    if (cover.src && coversOn()) {
      var img = document.createElement('img');
      img.className = 'video-cover-img';
      img.alt = '';
      img.decoding = 'sync';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', function () { img.remove(); });
      img.src = cover.src;
      element.appendChild(img);
    }
    panel.hidden = false;
    editor.dataset.video = 'frame';
    frame.appendChild(element);
    window.__cbCover.element = element;
  }
})();
