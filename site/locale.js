(() => {
  // Load during English HTML parsing. Bind in locale-ready before the editor reads the DOM.
  'use strict';
  const key = 'cheerbook.locale.v1',
    names = { 'zh-Hans': '简体中文', en: 'English', ja: '日本語', ko: '한국어' };
  const script = document.currentScript,
    root = document.documentElement;
  const assets = new Map(
    Object.keys(names)
      .map(locale => [locale, script.getAttribute('data-pack-' + locale.toLowerCase())])
      .filter(([, url]) => url)
  );
  const native = script.hasAttribute('data-submission') && new URLSearchParams(location.search).get('lang');
  function browserLanguage() {
    for (const tag of navigator.languages?.length ? navigator.languages : [navigator.language]) {
      const primary = String(tag).toLowerCase().split('-')[0];
      if (primary === 'zh') return 'zh-Hans';
      if (Object.hasOwn(names, primary)) return primary;
    }
    return 'en';
  }
  function read(store) {
    try {
      return window[store].getItem(key);
    } catch {
      return null;
    }
  }
  function preferred() {
    const stored = read('sessionStorage') || read('localStorage');
    return assets.has(native) ? native : Object.hasOwn(names, stored) ? stored : 'auto';
  }
  function remember(value) {
    try {
      localStorage.setItem(key, value);
      try {
        sessionStorage.removeItem(key);
      } catch {
        /* local preference is saved */
      }
    } catch {
      try {
        sessionStorage.setItem(key, value);
      } catch {
        /* use this page */
      }
    }
  }
  const packs = new Map(),
    loading = new Map();
  let choice = preferred(),
    generation = 0,
    setters,
    menu,
    started = false;
  let finish;
  const ready = new Promise(resolve => {
    finish = resolve;
  });
  const target = () => {
    const requested = choice === 'auto' ? browserLanguage() : choice;
    return assets.has(requested) ? requested : 'en';
  };
  function load(locale) {
    if (packs.has(locale)) return Promise.resolve(packs.get(locale));
    if (loading.has(locale)) return loading.get(locale);
    const pending = new Promise(resolve => {
      const el = document.createElement('script');
      const end = () => {
        clearTimeout(timeout);
        loading.delete(locale);
        resolve(packs.get(locale));
      };
      const timeout = setTimeout(end, 5000); // Continue in English after five seconds. Leave the script in place so register can apply the late pack.
      el.onload = el.onerror = () => {
        el.onload = el.onerror = null;
        el.remove();
        end();
      };
      el.src = assets.get(locale);
      document.head.append(el);
    });
    loading.set(locale, pending);
    return pending;
  }
  function bindings(slots) {
    const nodes = new Map([...document.querySelectorAll('[data-cb]')].map(el => [Number(el.dataset.cb), el]));
    return slots.map(([id, prop]) => {
      const el = nodes.get(id);
      if (typeof prop === 'number') {
        const node = [...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE)[prop];
        return value => {
          if (node) node.data = value;
        };
      }
      if (prop === 'html')
        return value => {
          el.innerHTML = value;
        }; // This build-only slot contains escaped parameters and allowlisted inline tags.
      const name = prop.slice(1);
      return value => (value === null ? el.removeAttribute(name) : el.setAttribute(name, value));
    });
  }
  function apply(pack) {
    setters ||= bindings(pack.slots);
    const changed = root.lang !== pack.locale;
    if (pack.messages) globalThis.CB_MESSAGES = { locale: pack.locale, messages: pack.messages };
    if (changed) {
      pack.words.forEach((value, i) => setters[i](value));
      root.lang = pack.locale;
    }
    for (const item of document.querySelectorAll('[data-locale-choice]')) {
      const value = item.dataset.localeChoice;
      item.parentElement.hidden = value !== 'auto' && !assets.has(value);
      if (value === choice) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    }
    const note = menu?.querySelector('[data-locale-auto-note]');
    if (note) note.textContent = note.dataset.template.replace('{language}', names[browserLanguage()]);
    if (changed) document.dispatchEvent(new CustomEvent('cb-locale-change', { detail: pack.locale }));
  }
  async function change(value, persist) {
    const sequence = ++generation,
      locale = value === 'auto' ? browserLanguage() : value,
      pack = await load(assets.has(locale) ? locale : 'en');
    if (!pack || sequence !== generation) return false;
    if (persist) {
      choice = value;
      remember(choice);
    }
    apply(pack);
    return true;
  }
  const initial = target();
  if (initial !== 'en') root.setAttribute('data-locale-pending', '');
  async function choose(value) {
    if (value !== 'auto' && !assets.has(value)) return false;
    await ready;
    return change(value, true);
  }
  let late = null,
    settled = false; // Forget the missing first-paint language after a manual choice.
  function register(pack) {
    packs.set(pack.locale, pack);
    if (settled && late === pack.locale && generation === 0) {
      late = null;
      apply(pack);
    }
  }
  globalThis.CBLocale = { ready, register, start, choose };
  const first = load(initial);
  async function start(fallback) {
    if (started) return ready;
    started = true;
    menu = document.querySelector('[data-locale-menu]');
    try {
      let pack = await first;
      if (!pack) {
        root.removeAttribute('data-locale-pending');
        if (initial !== 'en') {
          late = initial;
          pack = await load('en');
        }
      }
      if (pack) apply(pack);
      else if (fallback) await fallback();
    } finally {
      root.removeAttribute('data-locale-pending');
      if (menu) menu.hidden = assets.size < 2;
      finish();
      settled = true;
      // It may have arrived while English was being put in.
      if (late && packs.has(late) && generation === 0) {
        const pack = packs.get(late);
        late = null;
        apply(pack);
      }
    }
    let returnFocus = null;
    const close = to => {
      menu.open = false;
      to?.focus({ preventScroll: true });
      returnFocus = null;
    };
    menu?.addEventListener('pointerdown', event => {
      if (event.isPrimary && event.button === 0 && !menu.contains(document.activeElement))
        returnFocus = document.activeElement;
    });
    menu?.addEventListener('mousedown', event => {
      if (!event.button) event.preventDefault();
    });
    menu?.addEventListener('focusin', event => {
      if (event.relatedTarget && !menu.contains(event.relatedTarget)) returnFocus = event.relatedTarget;
    });
    document.addEventListener('click', event => {
      const item = event.target.closest?.('[data-locale-choice], [data-locale-stay]');
      if (!item) return;
      event.preventDefault();
      if (item.hasAttribute('data-locale-stay')) {
        change('zh-Hans', false);
        return;
      }
      choose(item.dataset.localeChoice);
      if (menu?.contains(item))
        close(returnFocus?.isConnected && returnFocus !== document.body ? returnFocus : menu.querySelector('summary'));
    });
    document.addEventListener(
      'keydown',
      event => {
        // Escape closes this details menu unless a modal or the editor's phone sheet owns the key.
        if (
          event.key !== 'Escape' ||
          !menu?.open ||
          menu.closest('[popover]') ||
          document.querySelector(':modal') ||
          event.defaultPrevented ||
          event.isComposing
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        close(menu.contains(document.activeElement) ? menu.querySelector('summary') : null);
      },
      true
    );
    addEventListener('languagechange', () => {
      if (choice === 'auto') change(choice, false);
    });
    addEventListener('pageshow', event => {
      if (event.persisted) {
        choice = preferred();
        change(choice, false);
      }
    });
  }
  document.addEventListener('DOMContentLoaded', () => {
    if (!started) start();
  }); // A blocked initializer still leaves this page usable.
})();
