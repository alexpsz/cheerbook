// CheerBook's language choice. A classic script that runs first in
// <head>, before any stylesheet, so a visitor who chose a language never sees a page in another.
// - Chosen (the menu stored 'auto' or a language under cheerbook.locale.v1): a page that also exists in
//   that language is replaced by it at once, keeping the query and the `#` part (a draft from Liveglow),
//   and window.__cbRedirecting is set so this page's own scripts stand still (they check it first).
// - Never chosen: nothing moves (search engines and first visits stay where they are). When the browser
//   prefers another language this page exists in, a bar offers it; either answer is remembered.
// - Without local storage (blocked, private modes): nothing happens, quietly. When it can be read but
//   not written, a choice made here still holds for this tab (session storage), and the old one no
//   longer sends the visitor back.
// - A page that takes something out of its address as it starts (the editor's `#draft=` from Liveglow)
//   sets window.__cbArrival = { search, hash } to the address it came with until it has taken it, so a
//   switch made meanwhile still carries it to the other language.
// - A link marked data-locale-stay (a translated rules page's link to its Chinese original) opens that page in
//   its own language once: the next page load there is not moved, and the choice stays as it was.
// The page says what it is in (data-locale) and which languages it exists in (data-locales).
(function () {
  'use strict';
  var KEY = 'cheerbook.locale.v1';
  var LOCALES = ['zh-Hans', 'ja', 'en', 'ko'];
  var NAMES = { 'zh-Hans': '简体中文', ja: '日本語', en: 'English', ko: '한국어' };
  // The bar speaks the language it offers: a visitor who cannot read this page can read the offer.
  var OFFER = {
    'zh-Hans': ['这个页面有简体中文版。', '切换', '关闭'],
    ja: ['このページは日本語でもご覧いただけます。', '切り替える', '閉じる'],
    en: ['This page is available in English.', 'Switch', 'Close'],
    ko: ['이 페이지는 한국어로도 볼 수 있어요.', '전환', '닫기'],
  };

  var script = document.currentScript;
  var data = (script && script.dataset) || {};
  var here = LOCALES.indexOf(data.locale) >= 0 ? data.locale : 'zh-Hans';
  var available = String(data.locales || here).split(/\s+/).filter(function (locale) { return LOCALES.indexOf(locale) >= 0; });

  function session() {
    try { return window.sessionStorage || null; } catch (error) { return null; }
  }
  function read() {
    var value;
    try { value = window.localStorage.getItem(KEY); } catch (error) { return { ok: false, value: null }; }
    // A choice this tab made when it could not be stored for good (see write) wins over the stored one, also
    // over one stored later from another tab, until a choice made here is stored.
    var tab = session();
    try { if (tab && tab.getItem(KEY) !== null) value = tab.getItem(KEY); } catch (error) { /* the stored one, then */ }
    return { ok: true, value: value };
  }
  /** Remembers a choice. When local storage refuses it, the choice still holds for this tab, and the old one is
   *  forgotten, so the page the visitor is going to does not send them back to the language they left. */
  function write(value) {
    var tab = session();
    try {
      window.localStorage.setItem(KEY, value);
      try { if (tab) tab.removeItem(KEY); } catch (error) { /* nothing kept there */ }
      return true;
    } catch (error) {
      try { window.localStorage.removeItem(KEY); } catch (ignored) { /* nothing more to do */ }
      try { if (tab) tab.setItem(KEY, value); } catch (ignored) { /* nothing more to do */ }
      return false;
    }
  }
  /** The browser's first language CheerBook has, by prefix (zh, ja, en, ko); English when none. */
  function browserLocale() {
    var nav = window.navigator || {};
    var list = nav.languages && nav.languages.length ? nav.languages : [nav.language || ''];
    for (var i = 0; i < list.length; i++) {
      var tag = String(list[i] || '').toLowerCase();
      if (/^zh\b/.test(tag)) return 'zh-Hans';
      var prefix = tag.split('-')[0];
      if (prefix === 'ja' || prefix === 'en' || prefix === 'ko') return prefix;
    }
    return 'en';
  }
  /** The query and `#` part to carry: the address the page came with while it is still taking it (see above). */
  function carried() {
    var kept = window.__cbArrival;
    if (kept && typeof kept.search === 'string' && typeof kept.hash === 'string' && /^(\?|$)/.test(kept.search) && /^(#|$)/.test(kept.hash)) return kept.search + kept.hash;
    return (location.search || '') + (location.hash || '');
  }
  /** This page's address in `locale`: Chinese at the root, the others under /ja/, /en/, /ko/. `kept` false:
   *  the query and `#` part as the address is now, not what the page arrived with. */
  function addressIn(locale, kept) {
    var path = String(location.pathname || '/');
    var match = /^\/(ja|en|ko)(\/.*)?$/.exec(path);
    // One leading slash only: '/ja//host/…' must never become '//host/…', an address on another site;
    // '/ja' without its slash is the Japanese home page.
    var rest = '/' + (match ? match[2] || '/' : path).replace(/^[\/\\]+/, '');
    return (locale === 'zh-Hans' ? '' : '/' + locale) + rest + (kept === false ? (location.search || '') + (location.hash || '') : carried());
  }
  function go(locale) {
    if (locale === here || available.indexOf(locale) < 0) return false;
    var target = addressIn(locale);
    // Never replace a page by itself (a page whose data-locale and address disagree): that would loop.
    if (target === String(location.pathname || '/') + (location.search || '') + (location.hash || '')) return false;
    window.__cbRedirecting = true;
    location.replace(target);
    return true;
  }
  function chosen(value) {
    if (value === 'auto') return browserLocale();
    return LOCALES.indexOf(value) >= 0 ? value : null;
  }

  var STAY = 'cheerbook.locale.stay.v1';
  /** Whether this load was asked for in this page's own language (see data-locale-stay); asked once, then forgotten. */
  function stayHere() {
    var tab = session();
    try {
      if (!tab || tab.getItem(STAY) === null) return false;
      var wanted = tab.getItem(STAY);
      tab.removeItem(STAY);
      return wanted === String(location.pathname || '/');
    } catch (error) { return false; }
  }

  var stored = read();
  if (stored.ok && stored.value !== null && !stayHere() && go(chosen(stored.value) || here)) return;
  // A plain click on a link to a page in its own language (data-locale-stay) asks that page not to move once.
  document.addEventListener('click', function (event) {
    var link = event.target && event.target.closest ? event.target.closest('a[data-locale-stay]') : null;
    if (!link || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
    var tab = session();
    try { if (tab) tab.setItem(STAY, String(link.pathname || '')); } catch (error) { /* then it moves as usual */ }
  });

  function onReady(run) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
    else run();
  }

  // Never chosen, and the browser prefers another language this page has: offer it once, in that language.
  var preferred = browserLocale();
  if (stored.ok && stored.value === null && preferred !== here && available.indexOf(preferred) >= 0) {
    onReady(function () {
      var words = OFFER[preferred];
      var bar = document.createElement('div');
      bar.className = 'locale-offer';
      bar.setAttribute('role', 'region');
      bar.setAttribute('aria-label', NAMES[preferred]);
      bar.lang = preferred;
      var text = document.createElement('p');
      text.textContent = words[0];
      var change = document.createElement('button');
      change.type = 'button';
      change.className = 'button primary';
      change.textContent = words[1];
      change.addEventListener('click', function () { write(preferred); go(preferred); });
      var close = document.createElement('button');
      close.type = 'button';
      close.className = 'button';
      close.textContent = words[2];
      close.addEventListener('click', function () { write(here); bar.remove(); });
      bar.append(text, change, close);
      document.body.prepend(bar);
    });
  }

  // The language menu in the page header: its links are plain links without this script; with it, a
  // choice is remembered before the link is followed, and "Auto" appears, naming the browser's language.
  onReady(function () {
    var menu = document.querySelector('[data-locale-menu]');
    if (!menu || !stored.ok) return;
    var choices = menu.querySelectorAll('a[data-locale-choice]');
    /** Where a choice goes: this page in that language, with the query and the `#` part (a shared cheer, a
     *  draft) as the address is now. Read again on every use: the page may have moved within itself since. */
    function localeOf(choice) {
      if (choice === 'auto') return available.indexOf(preferred) >= 0 ? preferred : here;
      return LOCALES.indexOf(choice) >= 0 ? choice : null;
    }
    // This page's own language opens this page as it is now: what it arrived with is being taken here.
    function hrefOf(choice) {
      var locale = localeOf(choice);
      return locale === null ? null : addressIn(locale, locale !== here);
    }
    function refresh() {
      for (var i = 0; i < choices.length; i++) {
        var href = hrefOf(choices[i].getAttribute('data-locale-choice'));
        if (href !== null) choices[i].href = href;
      }
    }
    var auto = menu.querySelector('[data-locale-auto]');
    if (auto) {
      var note = auto.querySelector('[data-locale-auto-note]');
      if (note) note.textContent = String(note.dataset.template || '').replace('{language}', NAMES[preferred]);
      auto.hidden = false;
    }
    refresh();
    // One current item: Auto when that is what was chosen, else this page's language.
    if (stored.value === 'auto') {
      for (var i = 0; i < choices.length; i++) {
        if (choices[i].getAttribute('data-locale-choice') === 'auto') choices[i].setAttribute('aria-current', 'true');
        else choices[i].removeAttribute('aria-current');
      }
    }
    // Before the menu opens (a pointer or a key on it) and when a choice is followed, the links follow the
    // address as it is then, so "open in new tab" and the copied link are right too.
    menu.addEventListener('pointerdown', refresh);
    menu.addEventListener('focusin', refresh);
    menu.addEventListener('click', function (event) {
      var target = event.target && event.target.closest ? event.target.closest('[data-locale-choice]') : null;
      if (!target) return;
      var choice = target.getAttribute('data-locale-choice');
      var locale = localeOf(choice);
      if (locale === null) return;
      write(choice);
      var plain = !event.button && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && !event.defaultPrevented;
      if (locale === here && plain) {
        // Already in that language: only the choice changes; nothing is opened again (a draft being taken stays).
        event.preventDefault();
        for (var i = 0; i < choices.length; i++) {
          if (choices[i] === target) choices[i].setAttribute('aria-current', 'true');
          else choices[i].removeAttribute('aria-current');
        }
        return;
      }
      target.href = hrefOf(choice);
      // Followed in this tab: this page's scripts stand still from now on, as when the page is replaced at once.
      // (A visitor who stays when the editor asks before leaving calls it off; see site/editor/app.js calledOff.)
      if (plain && locale !== here) window.__cbRedirecting = true;
    });
  });
})();
