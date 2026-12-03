'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../site/locale.js'), 'utf8');

function page({ languages, stored, denied, native, fail = [], wait = [] }) {
  const attrs = new Set(), requests = [], pending = new Map(), events = new Map();
  const root = { lang: 'en', setAttribute: key => attrs.add(key), removeAttribute: key => attrs.delete(key) };
  const store = { getItem: () => { if (denied) throw Error(); return stored; }, setItem(k,v) { if (denied) throw Error(); stored = v; }, removeItem() {} };
  const document = { documentElement: root, currentScript: {
    hasAttribute: key => key === 'data-submission' && !!native,
    getAttribute: key => key.slice(10),
  }, querySelectorAll: () => [], querySelector: () => null, addEventListener() {}, dispatchEvent() {},
  createElement: () => ({remove() {}}), head: { append(el) {
    const locale = el.src === 'zh-hans' ? 'zh-Hans' : el.src;
    requests.push(locale);
    const deliver = () => {
      if (!fail.includes(locale)) context.CBLocale.register({locale, slots:[], words:[], messages:{}});
      el.onload();
    };
    if (wait.includes(locale)) pending.set(locale,deliver); else queueMicrotask(deliver);
  }} };
  const context = vm.createContext({ document, navigator:{languages}, location:{search: native ? '?lang=' + native : ''},
    URLSearchParams, CustomEvent:class {}, setTimeout, clearTimeout, localStorage:store,
    sessionStorage:{...store,getItem:() => null}, addEventListener:(name,handler) => events.set(name,handler) });
  context.window = context;
  vm.runInContext(source,context);
  const api = context.CBLocale;
  return { root, attrs, requests, pending, events, api, stored:() => stored, start:() => api.start() };
}

for (const [tags, expected] of [[['fr','ja-JP','ko'],'ja'],[['zh-Hant'],'zh-Hans'],[['ko-KR'],'ko'],[['en-US','ja'],'en'],[['fr-CA'],'en']]) {
  test('initial selection ' + tags.join(', '), async () => {
    const p = page({ languages:tags });
    await p.start();
    assert.equal(p.root.lang,expected);
    assert.deepEqual(p.requests,[expected]);
    assert.ok(!p.attrs.has('data-locale-pending'));
  });
}
test('manual choice, native language and Auto each have their intended precedence', async () => {
  const p = page({languages:['ko-KR'],stored:'ja'});
  await p.start(); assert.equal(p.root.lang,'ja');
  await p.api.choose('auto'); assert.equal(p.stored(),'auto'); assert.equal(p.root.lang,'ko');
  const native = page({languages:['ko'],stored:'ja',native:'zh-Hans'});
  await native.start(); assert.equal(native.root.lang,'zh-Hans'); assert.equal(native.stored(),'ja');
});
test('blocked storage, failed switch, the last choice wins even when its request returns first', async () => {
  const p = page({languages:['ja'],denied:true,wait:['ko'],fail:['zh-Hans']});
  await p.start();
  const slow = p.api.choose('ko');
  assert.equal(await p.api.choose('en'),true);
  p.pending.get('ko')();
  assert.equal(await slow,false); assert.equal(p.root.lang,'en');
  assert.equal(await p.api.choose('zh-Hans'),false); assert.equal(p.root.lang,'en');
});
test('failure of the first language pack reveals the English page and can be retried', async () => {
  const fail = ['ja'];
  const p = page({languages:['ja'],fail});
  await p.start(); assert.equal(p.root.lang,'en'); assert.ok(!p.attrs.has('data-locale-pending'));
  fail.pop(); assert.equal(await p.api.choose('ja'),true); assert.equal(p.root.lang,'ja');
});
