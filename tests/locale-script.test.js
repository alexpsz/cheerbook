'use strict';
const { suite, assert, expectAll, repoText, vm } = require('./helpers.cjs'),
  source = repoText('site/locale.js');
async function page({ languages, stored, denied, native, fail = [], wait = [] }) {
  const attrs = new Set(),
    requests = [],
    pending = new Map(),
    events = new Map();
  const root = { lang: 'en', setAttribute: key => attrs.add(key), removeAttribute: key => attrs.delete(key) };
  const store = {
    getItem: () => {
      if (denied) throw Error();
      return stored;
    },
    setItem(k, v) {
      if (denied) throw Error();
      stored = v;
    },
    removeItem() {},
  };
  const document = {
    documentElement: root,
    currentScript: { hasAttribute: key => key === 'data-submission' && !!native, getAttribute: key => key.slice(10) },
    querySelectorAll: () => [],
    querySelector: () => null,
    addEventListener() {},
    dispatchEvent() {},
    createElement: () => ({ remove() {} }),
    head: {
      append(el) {
        const locale = el.src === 'zh-hans' ? 'zh-Hans' : el.src;
        requests.push(locale);
        const deliver = () => {
          if (!fail.includes(locale)) context.CBLocale.register({ locale, slots: [], words: [], messages: {} });
          el.onload();
        };
        if (wait.includes(locale)) pending.set(locale, deliver);
        else queueMicrotask(deliver);
      },
    },
  };
  const context = vm.createContext({
    document,
    navigator: { languages },
    location: { search: native ? '?lang=' + native : '' },
    URLSearchParams,
    CustomEvent: class {},
    setTimeout,
    clearTimeout,
    localStorage: store,
    sessionStorage: { ...store, getItem: () => null },
    addEventListener: (name, handler) => events.set(name, handler),
  });
  context.window = context;
  vm.runInContext(source, context);
  const api = context.CBLocale;
  await api.start();
  return { root, attrs, requests, pending, events, api, stored: () => stored };
}
for (const [tags, expected] of [
  [['fr', 'ja-JP', 'ko'], 'ja'],
  [['zh-Hant'], 'zh-Hans'],
  [['ko-KR'], 'ko'],
  [['en-US', 'ja'], 'en'],
  [['fr-CA'], 'en'],
])
  suite.from(
    'initial selection ' + tags.join(', '),
    () => page({ languages: tags }),
    p =>
      expectAll.equal(p.root.lang, expected).deepEqual(p.requests, [expected]).ok(!p.attrs.has('data-locale-pending'))
  );
suite
  .from(
    'manual choice, native language and Auto each have their intended precedence',
    () => page({ languages: ['ko-KR'], stored: 'ja' }),
    async p => {
      assert.equal(p.root.lang, 'ja');
      await p.api.choose('auto');
      assert.equal(p.stored(), 'auto');
      assert.equal(p.root.lang, 'ko');
      const native = await page({ languages: ['ko'], stored: 'ja', native: 'zh-Hans' });
      assert.equal(native.root.lang, 'zh-Hans');
      assert.equal(native.stored(), 'ja');
    }
  )
  .test('blocked storage, failed switch, the last choice wins even when its request returns first', async () => {
    const p = await page({ languages: ['ja'], denied: true, wait: ['ko'], fail: ['zh-Hans'] }),
      slow = p.api.choose('ko');
    assert.equal(await p.api.choose('en'), true);
    p.pending.get('ko')();
    assert.equal(await slow, false);
    assert.equal(p.root.lang, 'en');
    assert.equal(await p.api.choose('zh-Hans'), false);
    assert.equal(p.root.lang, 'en');
  })
  .from(
    'failure of the first language pack reveals the English page and can be retried',
    () => ['ja'],
    async fail => {
      const p = await page({ languages: ['ja'], fail });
      assert.equal(p.root.lang, 'en');
      assert.ok(!p.attrs.has('data-locale-pending'));
      fail.pop();
      assert.equal(await p.api.choose('ja'), true);
      assert.equal(p.root.lang, 'ja');
    }
  );
