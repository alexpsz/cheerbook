'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const I18N = require('../tools/i18n');

const ROOT = path.join(__dirname, '..');
const lib = { i18n: require('../lib/i18n'), messages: require('../lib/messages'), paths: require('../lib/paths') };
const storageKey = 'cheerbook.editor.submission.v1';
// The words the editor page loads before its scripts (/i18n/editor.<locale>.js).
const zhWords = () => ({ locale: 'zh-Hans', messages: I18N.flatten(I18N.loadCatalogs(ROOT), 'zh-Hans', I18N.BUNDLES.editor) });

function form({ configured = true, replies = [], indexes = [], lang = 'zh-Hans', words = zhWords(),
  stored = new Map(), blockStorage = false, challengeBlocked = false } = {}) {
  const elements = new Map(), requests = [], widgets = [], removed = [], executed = [];
  let focused, keyOnPage = false;
  function $(id) {
    if (!elements.has(id)) elements.set(id, {
      value: '', hidden: true, disabled: false, textContent: '',
      open: false, showModal() { this.open = true; }, close() { this.open = false; this.onClose?.(); },
      items: [], prepend(value) { this.items.unshift(value); },
      focus() { focused = id; }, getAttribute(key) { return this[key]; },
      setAttribute(key, value) { this[key] = value; }, removeAttribute(key) { delete this[key]; },
      addEventListener(type, listener) { this[type === 'close' ? 'onClose' : type] = listener; },
    });
    return elements.get(id);
  }
  const context = {
    get localStorage() {
      if (blockStorage) throw new DOMException('Storage blocked', 'SecurityError');
      return { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) };
    },
    document: {
      documentElement: { lang }, createElement: () => ({ replaceChildren(...items) { this.items = items; }, remove() {} }),
      // A challenge script the browser cannot load (blocked or offline) fails as it is added.
      head: { append(script) { queueMicrotask(() => script.onerror()); } },
    },
    window: challengeBlocked ? {} : { turnstile: {
      render(_element, options) { widgets.push(options); return widgets.length - 1; },
      execute(container) { executed.push(container); },
      remove(id) { removed.push(id); },
    } }, AbortSignal, lib, console, CB_MESSAGES: words, setTimeout, clearTimeout,
    fetch: async (url, options) => {
      requests.push({ url, options });
      if (url === '/index.json') return indexes.shift() ?? { ok: false };
      if (url.endsWith('/config')) return { ok: configured, json: async () => ({ siteKey: 'test-only' }) };
      return replies.shift();
    },
  };
  $('submission-name').maxLength = 64;
  $('submission-contact').maxLength = 300;
  const dom = fs.readFileSync(path.join(__dirname, '../site/editor/dom.js'), 'utf8');
  vm.runInNewContext(dom.replace(/^export /gm, ''), context);
  const source = fs.readFileSync(path.join(__dirname, '../site/editor/submission.js'), 'utf8');
  assert.ok(source.includes("import lib from '/editor/lib.js';"));
  vm.runInNewContext(source.replace(/^import .*;$/gm, '').replace('export function setupSubmission', 'function setupSubmission').replace('export const FALLBACK', 'var FALLBACK'), context);
  const target = { path: 'cheers/组合/合成曲/署名.cheer.json', sha256: 'a'.repeat(64) };
  const prepared = { chart: '{"events":[]}', target };
  $('share-submit')['data-submit-label'] = '投稿';
  $('share-submit')['data-update-label'] = '更新已有文件…';
  $('submission-status')['data-checking-label'] = '正在检查投稿是否可用…';
  $('submission-name-error')['data-required-label'] = '请填写投稿昵称';
  const controls = context.setupSubmission($, match => match ? { ...prepared, target: match } : prepared, null, () => keyOnPage);
  const chart = {};
  let credits = { authors: [], foreign: false }, last = { original: null, source: null };
  const input = () => $('share-dialog').input({ target: { closest: () => null } });
  return {
    $, requests, widgets, removed, executed, prepared, FALLBACK: context.FALLBACK, focused: () => focused,
    // `author`: who 作者名 names (a list when there are several), the submitter unless the box says otherwise.
    // `foreign`: the authors came with the file (from the community or imported), so they may be someone else's.
    open(author, pathFor, original = null, source = original, foreign = false) {
      $('share-dialog').open = true;
      credits = { authors: [author].flat().filter(Boolean), foreign };
      last = { original, source };
      const loading = controls.open(pathFor);
      controls.refresh(true, credits, original, chart, source);
      return loading;
    },
    refresh(original, source = original) { last = { original, source }; controls.refresh(true, credits, original, chart, source); },
    rename(author) { credits = { ...credits, authors: [author] }; controls.refresh(true, credits, last.original, chart, last.source); input(); },
    close() { $('share-dialog').open = false; controls.close(); },
    // The browser would not save the edit key: it lives on this page only (editkey.js pageOnly()).
    keyOnlyOnPage(on) { keyOnPage = on; },
    changeChart() { controls.refresh(true, credits, null, {}); },
    invalidate: input,
    // As a browser does: the box changes, its input re-renders the dialog (renderShare), then its change fires.
    separate(on) {
      $('submission-separate').checked = on;
      input();
      controls.refresh(true, credits, last.original, chart, last.source);
      $('submission-separate').change();
    },
  };
}

const settled = () => new Promise(resolve => setImmediate(resolve));
const success = { ok: true, json: async () => ({ url: 'https://github.com/alexpsz/cheerbook/pull/17' }) };
const savedSubmitter = { nickname: '记住的昵称', contact: 'https://example.com/fixture' };
const formValues = f => [f.$('submission-name').value, f.$('submission-contact').value];

const separate = f => [f.$('submission-separate').checked, !f.$('submission-name-field').hidden];

test('validates stored nickname and contact independently before prefilling', () => {
  const maxNickname = '𠮷'.repeat(64);
  const maxContact = 'https://example.com/'.padEnd(300, 'a');
  for (const [record, expected] of [
    [null, ['', '']],
    [{ nickname: false, contact: ['https://example.com'] }, ['', '']],
    [{ nickname: '字'.repeat(65), contact: savedSubmitter.contact }, ['', savedSubmitter.contact]],
    [{ nickname: savedSubmitter.nickname, contact: maxContact + 'a' }, [savedSubmitter.nickname, '']],
    [{ nickname: '   ', contact: 7 }, ['', '']],
    ['记住的昵称', ['', '']],
    [[savedSubmitter.nickname], ['', '']],
    [{ nickname: maxNickname, contact: maxContact }, [maxNickname, maxContact]],
  ]) {
    const f = form({ stored: new Map([[storageKey, JSON.stringify(record)]]) });
    f.open('作者名');
    assert.deepEqual(formValues(f), expected);
  }
});

const postBodies = f => f.requests.filter(req => req.options.method === 'POST').map(req => JSON.parse(req.options.body));
const press = f => f.$('share-submit').click();
const complete = async (f, token = 'fixture-token') => {
  f.widgets.at(-1).callback(token);
  await settled();
};
const interactive = f => f.widgets.at(-1)['before-interactive-callback']();

// Who made it and who sends it are one person unless the box says otherwise, like a billing address.
test('the author is the submitter until 不用作者名，换个昵称投稿 is ticked; the remembered nickname waits in its field', async () => {
  const stored = new Map([[storageKey, JSON.stringify(savedSubmitter)]]);
  const f = form({ stored, replies: [success, success] });
  await f.open('作者名');
  assert.deepEqual(separate(f), [false, false]);
  assert.deepEqual(formValues(f), [savedSubmitter.nickname, savedSubmitter.contact]);
  await press(f);
  await complete(f);
  assert.equal(postBodies(f)[0].nickname, '作者名');
  assert.equal(JSON.parse(stored.get(storageKey)).nickname, '作者名');

  f.close();
  await f.open('作者名');
  f.separate(true);
  assert.deepEqual(separate(f), [true, true]);
  f.$('submission-name').value = '另一个昵称';
  await press(f);
  await complete(f);
  assert.equal(postBodies(f)[1].nickname, '另一个昵称');
});

test('the file a new submission would take is named by whoever submits it, following the box', async () => {
  const folder = 'cheers/组合/合成曲/';
  const listed = { ok: true, json: async () => ({ cheers: [{ path: folder + '另一个昵称.cheer.json', sha256: 'b'.repeat(64) }] }) };
  const f = form({ indexes: [listed] });
  await f.open('作者名', name => name ? folder + name + '.cheer.json' : null);
  const label = () => f.$('share-submit').textContent;
  assert.equal(label(), '投稿');
  f.separate(true);
  f.$('submission-name').value = '另一个昵称';
  f.refresh(null);
  assert.equal(label(), '更新已有文件…');
  f.separate(false);
  assert.equal(label(), '投稿');
  f.rename('另一个昵称');
  assert.equal(label(), '更新已有文件…');
});

test('the edit key shows only when the submission changes a file already in the library', async () => {
  const folder = 'cheers/组合/合成曲/';
  const listed = { ok: true, json: async () => ({ cheers: [{ path: folder + '另一个昵称.cheer.json', sha256: 'b'.repeat(64) }] }) };
  const f = form({ indexes: [listed] });
  await f.open('作者名', name => name ? folder + name + '.cheer.json' : null);
  const key = () => !f.$('edit-key').hidden;
  assert.equal(key(), false, 'a new file needs nothing of the key: it is made and sent by itself');
  f.separate(true);
  f.$('submission-name').value = '另一个昵称';
  f.refresh(null);
  assert.equal(key(), true, 'a change to a listed file is where a key from another browser is pasted');
  f.separate(false);
  assert.equal(key(), false);
  f.close();
  const original = { path: folder + '作者名.cheer.json', sha256: 'c'.repeat(64) };
  await f.open('作者名', () => original.path, original);
  assert.equal(key(), true, 'a draft opened from the library changes that file');
  f.close();
  // A key the browser would not save is lost with the page: shown so it can be copied, even for a new file.
  await f.open('作者名', name => name ? folder + name + '.cheer.json' : null);
  assert.equal(key(), false);
  f.keyOnlyOnPage(true);
  f.refresh(null);
  assert.equal(key(), true, 'a key living on this page only shows, to be copied before the page closes');
});

test('a file’s own authors are taken for the visitor only when the one author is the name they last sent under', async () => {
  for (const [remembered, expected] of [[null, [true, true]], ['修改者', [true, true]], ['原作者', [false, false]]]) {
    const stored = new Map(remembered ? [[storageKey, JSON.stringify({ nickname: remembered, contact: '' })]] : []);
    const f = form({ stored, replies: [success] });
    await f.open('原作者', null, null, null, true);
    assert.deepEqual(separate(f), expected, remembered);
    // Ticked or not by the visitor, the box is theirs from then on.
    f.separate(!expected[0]);
    f.refresh(null);
    assert.equal(f.$('submission-separate').checked, !expected[0], remembered);
    f.separate(expected[0]);
    await press(f);
    if (!remembered) {
      assert.equal(f.focused(), 'submission-name');
      assert.deepEqual(postBodies(f), []);
      continue;
    }
    await complete(f);
    assert.equal(postBodies(f)[0].nickname, remembered);
  }
});

test('an author’s name the service would refuse asks for a nickname before verifying', async () => {
  const worded = zhWords().messages['messages.worker.nickname'];
  for (const [remembered, error] of [[null, '请填写投稿昵称'], ['记住的昵称', worded]]) {
    const stored = new Map(remembered ? [[storageKey, JSON.stringify({ nickname: remembered, contact: '' })]] : []);
    const f = form({ stored, replies: [success] });
    // A joined emoji is fine in a file's credits, not in a submitter name.
    await f.open('合成👩\u200d🎤');
    assert.deepEqual(separate(f), [false, false]);
    await press(f);
    assert.deepEqual(separate(f), [true, true], remembered);
    assert.equal(f.$('submission-name-error').textContent, error);
    assert.equal(f.focused(), 'submission-name');
    assert.equal(f.executed.length, 0);
    if (!remembered) continue;
    await press(f);
    await complete(f);
    assert.equal(postBodies(f)[0].nickname, remembered);
  }
  const f = form();
  await f.open('作者名');
  f.separate(true);
  f.$('submission-name').value = '两行\n昵称';
  await press(f);
  assert.equal(f.$('submission-name-error').textContent, worded);
  assert.equal(f.executed.length, 0);
});

test('when the nickname field opens for a refused author’s name, the button says what the next press does', async () => {
  const folder = 'cheers/组合/合成曲/', author = '合成👩\u200d🎤';
  const listed = { ok: true, json: async () => ({ cheers: [{ path: folder + author + '.cheer.json', sha256: 'c'.repeat(64) }] }) };
  const stored = new Map([[storageKey, JSON.stringify({ nickname: '记住的昵称', contact: '' })]]);
  const f = form({ stored, indexes: [listed], replies: [success] });
  delete f.prepared.target;
  await f.open(author, name => name ? folder + name + '.cheer.json' : null);
  assert.equal(f.$('share-submit').textContent, '更新已有文件…');
  await press(f);
  assert.equal(f.$('share-submit').textContent, '投稿');
  assert.equal(f.$('submission-update-dialog').open, false);
  await press(f);
  await complete(f);
  assert.deepEqual(postBodies(f).map(body => [body.nickname, body.target]), [['记住的昵称', undefined]]);
});

test('several authors need one submitter: the box stays ticked', async () => {
  const f = form({ replies: [success] });
  await f.open(['甲', '乙']);
  assert.deepEqual(separate(f), [true, true]);
  assert.equal(f.$('submission-separate').disabled, true);
  f.$('submission-name').value = '投稿的人';
  await press(f);
  await complete(f);
  assert.equal(postBodies(f)[0].nickname, '投稿的人');
  f.close();
  await f.open('甲');
  assert.equal(f.$('submission-separate').disabled, false);
});

test('remembers only the fields sent with a valid receipt and clears the old contact after a successful blank', async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const stored = new Map([[storageKey, JSON.stringify(savedSubmitter)]]);
  const read = () => JSON.parse(stored.get(storageKey));
  const f = form({ stored, replies: [
    { ok: false, json: async () => ({ error: '合成拒绝' }) },
    { ok: true, json: async () => ({ url: 'https://example.com/pull/17' }) },
    pending,
  ] });
  await f.open('默认昵称');
  f.separate(true);
  f.$('submission-name').value = ' 新昵称 ';
  f.$('submission-contact').value = '';
  assert.deepEqual(read(), savedSubmitter);
  for (let attempt = 0; attempt < 2; attempt++) {
    await press(f);
    await complete(f);
    assert.deepEqual(read(), savedSubmitter);
    assert.equal(f.$('share-submit').disabled, false);
  }
  await press(f);
  await complete(f);
  f.$('submission-name').value = '发送后输入的昵称';
  f.$('submission-contact').value = 'https://example.com/unsent';
  f.invalidate();
  assert.deepEqual(read(), savedSubmitter);
  finish(success);
  await settled();
  assert.deepEqual(read(), { nickname: '新昵称', contact: '' });
  f.close();
  await f.open('默认昵称');
  assert.deepEqual(formValues(f), ['新昵称', '']);
});

test('blocked local storage still sends under the author’s name and receives a successful receipt', async () => {
  const f = form({ blockStorage: true, replies: [success] });
  await f.open('默认昵称');
  assert.deepEqual(formValues(f), ['', '']);
  await press(f);
  await complete(f);
  assert.equal(postBodies(f)[0].nickname, '默认昵称');
  assert.equal(f.$('submission-receipt').href, 'https://github.com/alexpsz/cheerbook/pull/17');
});

test('configuration is loaded on open, but an unavailable service creates no challenge or PR', async () => {
  const f = form({ configured: false });
  assert.equal(f.requests.length, 0);
  await f.open('合成昵称');
  assert.equal(f.widgets.length, 0);
  assert.match(f.$('submission-status').textContent, /暂时不可用/);
  assert.equal(f.$('share-submit').disabled, true);
  await press(f);
  assert.deepEqual(f.requests.map(r => r.url), ['/api/submissions/config']);
});

test('checks an empty nickname in place without executing a challenge', async () => {
  for (const open of [
    f => f.open(''),
    f => { const loading = f.open('作者名'); f.separate(true); return loading; },
  ]) {
    const f = form();
    const loading = open(f);
    assert.equal(f.$('share-submit').disabled, true);
    await loading;
    await press(f);
    // With no author to stand in, the nickname field opens to be filled.
    assert.deepEqual(separate(f), [true, true]);
    assert.equal(f.focused(), 'submission-name');
    assert.equal(f.$('submission-name-error').hidden, false);
    assert.equal(f.$('submission-name')['aria-invalid'], 'true');
    assert.equal(f.executed.length, 0);
    assert.deepEqual(postBodies(f), []);
    f.$('submission-name').input();
    assert.equal(f.$('submission-name-error').hidden, true);
  }
});

test('one click sends the frozen chart, revision and public fields once after verification', async () => {
  const f = form({ replies: [success] });
  await f.open('合成昵称');
  assert.equal(f.widgets.length, 0);
  f.$('submission-contact').value = 'https://example.com/test';
  await press(f);
  assert.equal(f.widgets[0].action, 'submit_chart');
  assert.equal(f.widgets[0].execution, 'execute');
  assert.equal(f.widgets[0].appearance, 'interaction-only');
  assert.deepEqual(f.executed, [f.$('submission-challenge')]);
  assert.equal(f.$('share-submit').disabled, true);
  await press(f);
  await complete(f);
  await complete(f, 'duplicate-token');
  assert.deepEqual(postBodies(f), [{ ...f.prepared, nickname: '合成昵称', contact: 'https://example.com/test', token: 'fixture-token', rightsConfirmed: true, locale: 'zh-Hans' }]);
  assert.equal(f.$('submission-receipt').href, 'https://github.com/alexpsz/cheerbook/pull/17');
  assert.equal(f.$('share-submit').hidden, true);
  assert.equal(f.$('submission-done').hidden, false);
  assert.equal(f.$('share-submit').disabled, true);
  assert.equal(f.requests.length, 2);
});

test('expired, stale and refused challenges require a fresh click; links must identify a CheerBook PR', async () => {
  const f = form({ replies: [
    { ok: false, json: async () => ({ error: '投稿过于频繁' }) },
    { ok: true, json: async () => ({ url: 'https://example.com/pull/17' }) },
  ] });
  await f.open('昵称');
  await press(f);
  f.widgets[0]['expired-callback']();
  assert.equal(f.$('share-submit').disabled, false);
  assert.match(f.$('submission-status').textContent, /过期/);
  await press(f);
  f.widgets[0].callback('stale');
  assert.deepEqual(postBodies(f), []);
  assert.equal(f.$('share-submit').disabled, true);
  await complete(f, 'fresh');
  assert.match(f.$('submission-status').textContent, /过于频繁/);
  await press(f);
  await complete(f, 'retry');
  assert.equal(f.$('submission-receipt').hidden, true);
  assert.match(f.$('submission-status').textContent, /链接/);
  f.close();
  assert.equal(f.$('share-submit').disabled, true);
});

test('name, contact, chart changes and closing invalidate a pending challenge', async () => {
  for (const change of [
    f => { f.$('submission-name').value = '新昵称'; f.invalidate(); },
    f => f.separate(true),
    f => f.rename('改过的作者名'),
    f => { f.$('submission-contact').value = 'https://example.com/updated'; f.invalidate(); },
    f => f.changeChart(),
    f => f.close(),
  ]) {
    const f = form();
    await f.open('昵称');
    await press(f);
    change(f);
    if (f.$('share-dialog').open) {
      assert.equal(f.$('submission-status').textContent, '资料有改动，请重新提交。');
      assert.equal(f.$('share-submit').disabled, false);
    }
    await complete(f, 'stale');
    assert.deepEqual(postBodies(f), []);
    assert.deepEqual(f.removed, [0]);
  }
});

test('a late receipt stays with its original song after closing and reopening the dialog', async () => {
  let resolveFirst;
  const firstResponse = new Promise(resolve => { resolveFirst = resolve; });
  const f = form({ replies: [firstResponse, { ok: true, json: async () => ({ url: 'https://github.com/alexpsz/cheerbook/pull/18' }) }] });
  f.prepared.chart = JSON.stringify({ song: { title: '第一首', artist: '甲' } });
  await f.open('昵称');
  await press(f);
  await complete(f, 'first');
  f.close();
  f.prepared.chart = JSON.stringify({ song: { title: '第二首', artist: '乙' } });
  await f.open('第二位');
  resolveFirst(success);
  await settled();
  assert.equal(f.$('submission-receipt').hidden, true);
  assert.equal(f.$('share-submit').disabled, false);
  assert.equal(f.$('submission-history').items[0].items[0], '甲 · 第一首 · ');
  assert.equal(f.$('submission-history').items[0].items[1].href, 'https://github.com/alexpsz/cheerbook/pull/17');
  await press(f);
  await complete(f, 'second');
  assert.equal(f.$('submission-receipt').href, 'https://github.com/alexpsz/cheerbook/pull/18');
  f.close();
  await f.open('新的昵称');
  assert.equal(f.$('submission-receipt').hidden, true);
  assert.equal(f.$('submission-receipt').href, undefined);
  assert.equal(f.$('submission-history').items.length, 2);
});

test('the request names the page’s language when it is one of the four, and nothing else', async () => {
  for (const [lang, expected] of [['ja', 'ja'], ['ko', 'ko'], ['fr', undefined], ['', undefined]]) {
    const f = form({ replies: [success], lang });
    await f.open('合成昵称');
    await press(f);
    await complete(f);
    const [payload] = postBodies(f);
    assert.equal(payload.locale, expected, lang);
    assert.equal(Object.hasOwn(payload, 'locale'), expected !== undefined, lang);
  }
});

test('the panel speaks the page’s words; a refusal is said by its code, and the challenge in the page’s language', async () => {
  const refused = { ok: false, json: async () => ({ error: '投稿次数过多，请一分钟后再试。', code: 'rateLimited' }) };
  let f = form({ replies: [refused] });
  const loading = f.open('合成昵称');
  assert.equal(f.$('submission-status').textContent, '正在检查投稿是否可用…');
  await loading;
  const verifying = press(f);
  assert.equal(f.$('submission-status').textContent, '正在加载人机验证…');
  await verifying;
  interactive(f);
  assert.equal(f.$('submission-challenge-hint').textContent, '完成验证后会自动提交。');
  assert.equal(f.widgets[0].language, 'zh-cn');
  f.widgets[0].callback('fixture-token');
  assert.equal(f.$('submission-status').textContent, '正在创建投稿记录…');
  await settled();
  assert.equal(f.$('submission-status').textContent, '投稿次数过多，请一分钟后再试。');
  assert.equal(f.$('submission-history').items[0].textContent, '合成昵称：投稿次数过多，请一分钟后再试。');

  const words = { locale: 'ja', messages: { ...zhWords().messages,
    'messages.submit.interactive': '合成：認証後に自動で投稿します。',
    'messages.submit.entryResult': '{label} — {reason}',
    'messages.worker.rateLimited': '合成：投稿が多すぎます。',
    'messages.issue.songTitle': '合成：曲名がありません。',
  } };
  const issue = { error: '缺少歌名。', code: 'issue', issue: { code: 'songTitle', path: 'song.title' } };
  const unknown = { error: '合成的新拒绝。', code: 'somethingNew' };
  f = form({ lang: 'ja', words, replies: [refused, { ok: false, json: async () => issue }, { ok: false, json: async () => unknown }] });
  await f.open('合成昵称');
  await press(f);
  interactive(f);
  assert.equal(f.$('submission-challenge-hint').textContent, '合成：認証後に自動で投稿します。');
  assert.equal(f.widgets[0].language, 'ja');
  for (const expected of ['合成：投稿が多すぎます。', '合成：曲名がありません。', '合成的新拒绝。']) {
    await complete(f);
    assert.equal(f.$('submission-status').textContent, expected);
    assert.equal(f.$('submission-history').items[0].textContent, '合成昵称 — ' + expected);
    await press(f);
  }
});

test('without the page’s words the panel still speaks Chinese, and its fallback is the catalog word for word', async () => {
  const zh = zhWords().messages;
  let f = form({ words: null, replies: [{ ok: false, json: async () => ({ code: 'somethingNew' }) }, { ok: false, json: async () => ({ error: '投稿次数过多，请一分钟后再试。', code: 'rateLimited' }) }] });
  for (const [key, text] of Object.entries(f.FALLBACK)) assert.equal(text, zh[key], key);
  const otherSurfaces = ['messages.submit.challenge', 'messages.submit.checking', 'messages.submit.unavailable', 'messages.submit.verified'];
  assert.deepEqual(Object.keys(f.FALLBACK).sort(), Object.keys(zh).filter(key => key.startsWith('messages.submit.') && !otherSurfaces.includes(key)).sort());
  await f.open('合成昵称');
  const verifying = press(f);
  assert.equal(f.$('submission-status').textContent, '正在加载人机验证…');
  await verifying;
  interactive(f);
  assert.equal(f.$('submission-challenge-hint').textContent, '完成验证后会自动提交。');
  for (const expected of ['投稿失败，请稍后重试。', '投稿次数过多，请一分钟后再试。']) {
    await complete(f);
    assert.equal(f.$('submission-status').textContent, expected);
    assert.equal(f.$('submission-history').items[0].textContent, '合成昵称：' + expected);
    await press(f);
  }
  f = form({ lang: 'ja', words: { locale: 'ja', messages: { 'messages.submit.loading': '合成：読み込み中…' } } });
  await f.open('合成昵称');
  const translated = press(f);
  assert.equal(f.$('submission-status').textContent, '合成：読み込み中…');
  await translated;
  interactive(f);
  assert.equal(f.$('submission-challenge-hint').textContent, '完成验证后会自动提交。');
});

test('a matched file is confirmed again at its new revision when it changes before sending', async () => {
  const path = 'cheers/组合/合成曲/昵称.cheer.json';
  const index = sha256 => ({ ok: true, json: async () => ({ cheers: [{ path, sha256 }] }) });
  const first = '1'.repeat(64), latest = '2'.repeat(64);
  const f = form({ indexes: [index(first), index(latest)], replies: [
    { ok: false, json: async () => ({ code: 'originalChanged', error: '原版本已经变化' }) }, success,
  ] });
  delete f.prepared.target;
  f.prepared.chart = JSON.stringify({ song: { artist: '组合', title: '合成曲' }, events: [{ start: 1.375 }] });
  await f.open('昵称', () => path);
  assert.equal(f.$('share-submit').textContent, '更新已有文件…');
  await press(f);
  assert.equal(f.$('submission-update-target').textContent, path);
  assert.equal(postBodies(f).length, 0);
  assert.equal(f.widgets.length, 0);
  await f.$('submission-update-confirm').click();
  await complete(f, 'first');
  assert.equal(f.$('submission-status').textContent, zhWords().messages['editor.share.retryUpdate']);
  await press(f);
  assert.equal(postBodies(f).length, 1);
  assert.equal(f.widgets.length, 1);
  await f.$('submission-update-confirm').click();
  await complete(f, 'second');
  assert.deepEqual(postBodies(f).map(body => body.target), [{ path, sha256: first }, { path, sha256: latest }]);
  assert.ok(postBodies(f).every(body => body.chart === f.prepared.chart));
  assert.equal(f.$('submission-receipt').href, 'https://github.com/alexpsz/cheerbook/pull/17');
});

// A draft opened from a community file is that revision edited. Sent over a newer revision, the whole file would
// replace it and drop what changed in it, so the service's own sentence stands: open the latest version.
test('a draft opened from a community file is never sent over a newer revision of that file', async () => {
  const path = 'cheers/组合/合成曲/昵称.cheer.json';
  const index = sha256 => ({ ok: true, json: async () => ({ cheers: [{ path, sha256 }] }) });
  const first = '1'.repeat(64), latest = '2'.repeat(64);
  const changed = { ok: false, json: async () => ({ code: 'originalChanged', error: '原版本已经变化' }) };
  const f = form({ indexes: [index(latest), index(latest), index(latest)], replies: [changed, changed] });
  delete f.prepared.target;
  await f.open('昵称', () => path, { path, sha256: first });
  for (const token of ['first', 'second']) {
    await press(f);
    assert.equal(f.$('submission-update-target').textContent, path);
    await f.$('submission-update-confirm').click();
    await complete(f, token);
    assert.equal(f.$('submission-status').textContent, zhWords().messages['messages.worker.originalChanged']);
  }
  assert.deepEqual(postBodies(f).map(body => body.target), [{ path, sha256: first }, { path, sha256: first }]);
});

test('a new file at the path the draft was opened from is that file edited, never sent over a newer revision', async () => {
  const path = 'cheers/组合/合成曲/昵称.cheer.json';
  const index = sha256 => ({ ok: true, json: async () => ({ cheers: [{ path, sha256 }] }) });
  const first = '1'.repeat(64), latest = '2'.repeat(64);
  const changed = { ok: false, json: async () => ({ code: 'originalChanged', error: '原版本已经变化' }) };
  const f = form({ indexes: [index(latest)], replies: [changed] });
  delete f.prepared.target;
  // "另投一份新文件" chosen on a draft of that file, under the nickname that names the same path.
  await f.open('昵称', () => path, null, { path, sha256: first });
  await press(f);
  assert.equal(f.$('submission-update-target').textContent, path);
  await f.$('submission-update-confirm').click();
  await complete(f);
  assert.equal(f.$('submission-status').textContent, zhWords().messages['messages.worker.originalChanged']);
  assert.deepEqual(postBodies(f).map(body => body.target), [{ path, sha256: first }]);
});

test('a refusal is read for the file that was sent, whatever is chosen while it is on its way', async () => {
  const path = 'cheers/组合/合成曲/昵称.cheer.json';
  const index = sha256 => ({ ok: true, json: async () => ({ cheers: [{ path, sha256 }] }) });
  let refuse;
  const refused = new Promise(resolve => { refuse = resolve; });
  const f = form({ indexes: [index('1'.repeat(64)), index('2'.repeat(64))], replies: [refused] });
  delete f.prepared.target;
  await f.open('昵称', () => path);
  await press(f);
  await f.$('submission-update-confirm').click();
  f.widgets.at(-1).callback('token');
  f.refresh({ path: 'cheers/组合/合成曲/原作者.cheer.json', sha256: '3'.repeat(64) });
  refuse({ ok: false, json: async () => ({ code: 'originalChanged', error: '原版本已经变化' }) });
  await settled(); await settled();
  // The matched file was sent, so it is the one checked again, not the draft's source chosen meanwhile.
  assert.equal(f.$('submission-status').textContent, zhWords().messages['editor.share.retryUpdate']);
});

test('a challenge that cannot load names the other ways to share, and 投稿 can be pressed again', async () => {
  const f = form({ challengeBlocked: true });
  await f.open('合成昵称');
  await press(f);
  await settled();
  assert.equal(f.$('submission-status').textContent, zhWords().messages['messages.submit.editorUnavailable']);
  assert.equal(f.$('share-submit').disabled, false);
  assert.deepEqual(postBodies(f), []);
});

test('a file that appears during verification is confirmed after the index catches up', async () => {
  const path = 'cheers/组合/合成曲/昵称.cheer.json';
  const listed = cheers => ({ ok: true, json: async () => ({ cheers }) });
  const revision = { path, sha256: 'f'.repeat(64) };
  const f = form({ indexes: [listed([]), listed([]), listed([revision])], replies: [
    { ok: false, json: async () => ({ code: 'fileExists', error: '已有文件' }) }, success,
  ] });
  delete f.prepared.target;
  await f.open('昵称', () => path);
  await press(f);
  await complete(f);
  assert.equal(postBodies(f).length, 1);
  await press(f);
  assert.equal(f.$('submission-update-dialog').open, true);
  assert.equal(f.$('submission-update-target').textContent, path);
  assert.equal(f.widgets.length, 1);
  await f.$('submission-update-confirm').click();
  await complete(f);
  assert.deepEqual(postBodies(f).map(body => body.target), [undefined, revision]);
});
