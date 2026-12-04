'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const I18N = require('../tools/i18n');

const ROOT = path.join(__dirname, '..');
const lib = { i18n: require('../lib/i18n'), messages: require('../lib/messages') };
const storageKey = 'cheerbook.editor.submission.v1';
// The words the editor page loads before its scripts (/i18n/editor.<locale>.js).
const zhWords = () => ({ locale: 'zh-Hans', messages: I18N.flatten(I18N.loadCatalogs(ROOT), 'zh-Hans', I18N.BUNDLES.editor) });

function form({ configured = true, replies = [], indexes = [], lang = 'zh-Hans', words = zhWords(),
  stored = new Map(), blockStorage = false } = {}) {
  const elements = new Map(), requests = [], widgets = [], removed = [];
  function $(id) {
    if (!elements.has(id)) elements.set(id, {
      value: '', hidden: true, checked: false, disabled: false, textContent: '',
      open: false, showModal() { this.open = true; }, close() { this.open = false; this.onClose?.(); },
      items: [], prepend(value) { this.items.unshift(value); },
      focus() {}, setAttribute(key, value) { this[key] = value; }, removeAttribute(key) { delete this[key]; },
      addEventListener(type, listener) { this[type === 'close' ? 'onClose' : type] = listener; },
    });
    return elements.get(id);
  }
  const context = {
    get localStorage() {
      if (blockStorage) throw new DOMException('Storage blocked', 'SecurityError');
      return { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) };
    },
    document: { documentElement: { lang }, createElement: () => ({ replaceChildren(...items) { this.items = items; } }) },
    window: { turnstile: {
      render(_element, options) { widgets.push(options); return widgets.length - 1; },
      remove(id) { removed.push(id); },
    } }, AbortSignal, lib, console, CB_MESSAGES: words,
    fetch: async (url, options) => {
      requests.push({ url, options });
      if (url === '/index.json') return indexes.shift();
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
  return { $, requests, widgets, removed, prepared, FALLBACK: context.FALLBACK, ...context.setupSubmission($, match => match ? { ...prepared, target: match } : prepared) };
}

const settled = () => new Promise(resolve => setImmediate(resolve));
const success = { ok: true, json: async () => ({ url: 'https://github.com/alexpsz/cheerbook/pull/17' }) };
const savedSubmitter = { nickname: '记住的昵称', contact: 'https://example.com/fixture' };
const formValues = f => [f.$('submission-name').value, f.$('submission-contact').value];

test('prefills remembered submission fields before the new-file default and leaves revisions without a default', () => {
  for (const defaultName of ['新文件作者', '']) {
    const empty = form();
    empty.open(defaultName);
    assert.deepEqual(formValues(empty), [defaultName, '']);

    const remembered = form({ stored: new Map([[storageKey, JSON.stringify(savedSubmitter)]]) });
    remembered.open(defaultName);
    assert.deepEqual(formValues(remembered), [savedSubmitter.nickname, savedSubmitter.contact]);
  }
});

test('validates stored nickname and contact independently before prefilling', () => {
  const maxNickname = '𠮷'.repeat(64);
  const maxContact = 'https://example.com/'.padEnd(300, 'a');
  for (const [record, expected] of [
    [null, ['默认昵称', '']],
    [{ nickname: false, contact: ['https://example.com'] }, ['默认昵称', '']],
    [{ nickname: '字'.repeat(65), contact: savedSubmitter.contact }, ['默认昵称', savedSubmitter.contact]],
    [{ nickname: savedSubmitter.nickname, contact: maxContact + 'a' }, [savedSubmitter.nickname, '']],
    [{ nickname: '   ', contact: 7 }, ['默认昵称', '']],
    ['记住的昵称', ['默认昵称', '']],
    [[savedSubmitter.nickname], ['默认昵称', '']],
    [{ nickname: maxNickname, contact: maxContact }, [maxNickname, maxContact]],
  ]) {
    const f = form({ stored: new Map([[storageKey, JSON.stringify(record)]]) });
    f.open('默认昵称');
    assert.deepEqual(formValues(f), expected);
  }
});

async function enableSend(f) {
  await settled();
  f.$('submission-rights').checked = true;
  f.widgets.at(-1).callback('fixture-token');
}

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
  f.open('默认昵称');
  f.$('submission-name').value = ' 新昵称 ';
  f.$('submission-contact').value = '';
  assert.deepEqual(read(), savedSubmitter);
  for (let attempt = 0; attempt < 2; attempt++) {
    await enableSend(f);
    await f.$('submission-send').click();
    assert.deepEqual(read(), savedSubmitter);
    await f.$('submission-retry').click();
  }
  await enableSend(f);
  const submitting = f.$('submission-send').click();
  f.$('submission-name').value = '发送后输入的昵称';
  f.$('submission-contact').value = 'https://example.com/unsent';
  assert.deepEqual(read(), savedSubmitter);
  finish(success);
  await submitting;
  assert.deepEqual(read(), { nickname: '新昵称', contact: '' });
  f.close();
  f.open('默认昵称');
  assert.deepEqual(formValues(f), ['新昵称', '']);
});

test('blocked local storage still allows prefilling the new-file default and receiving a successful receipt', async () => {
  const f = form({ blockStorage: true, replies: [success] });
  f.open('默认昵称');
  assert.deepEqual(formValues(f), ['默认昵称', '']);
  await enableSend(f);
  await f.$('submission-send').click();
  assert.equal(f.$('submission-receipt').href, 'https://github.com/alexpsz/cheerbook/pull/17');
});

test('accountless submission is opt-in; unavailable service keeps a retry and creates no PR', async () => {
  const f = form({ configured: false });
  assert.equal(f.requests.length, 0);
  f.open('合成昵称');
  await settled();
  assert.equal(f.widgets.length, 0);
  assert.equal(f.$('submission-retry').hidden, false);
  assert.equal(f.$('submission-send').disabled, true);
  await f.$('submission-send').click();
  assert.deepEqual(f.requests.map(r => r.url), ['/api/submissions/config']);
});

test('sends only the prepared chart, revision and confirmed public form fields once', async () => {
  const f = form({ replies: [success] });
  f.open('合成昵称');
  await settled();
  assert.equal(f.widgets[0].action, 'submit_chart');
  f.widgets[0].callback('fixture-token');
  assert.equal(f.$('submission-send').disabled, true);
  f.$('submission-rights').checked = true;
  f.$('submission-contact').value = 'https://example.com/test';
  f.$('submission-rights').input();
  const first = f.$('submission-send').click();
  await f.$('submission-send').click();
  await first;
  const payload = JSON.parse(f.requests[1].options.body);
  assert.deepEqual(payload, { ...f.prepared, nickname: '合成昵称', contact: 'https://example.com/test', token: 'fixture-token', rightsConfirmed: true, locale: 'zh-Hans' });
  assert.equal(f.$('submission-receipt').href, 'https://github.com/alexpsz/cheerbook/pull/17');
  // Nothing is left to send: the button that closes the dialog takes the send button's place.
  assert.equal(f.$('submission-send').hidden, true);
  assert.equal(f.$('submission-done').hidden, false);
  assert.equal(f.$('submission-send').disabled, true);
  assert.equal(f.requests.length, 2);
});

test('expired, stale and refused challenges require a fresh widget; links must identify a CheerBook PR', async () => {
  const f = form({ replies: [
    { ok: false, json: async () => ({ error: '投稿过于频繁' }) },
    { ok: true, json: async () => ({ url: 'https://example.com/pull/17' }) },
  ] });
  f.open('昵称');
  await settled();
  f.$('submission-rights').checked = true;
  f.widgets[0].callback('token');
  f.widgets[0]['expired-callback']();
  assert.equal(f.$('submission-send').disabled, true);
  await f.$('submission-retry').click();
  f.widgets[0].callback('stale');
  assert.equal(f.$('submission-send').disabled, true);
  f.widgets[1].callback('fresh');
  await f.$('submission-send').click();
  assert.match(f.$('submission-status').textContent, /过于频繁/);
  await f.$('submission-retry').click();
  f.widgets[2].callback('retry');
  await f.$('submission-send').click();
  assert.equal(f.$('submission-receipt').hidden, true);
  assert.match(f.$('submission-status').textContent, /链接/);
  f.close();
  assert.equal(f.$('submission-rights').checked, false);
});


test('a late receipt stays with its original song after closing and reopening the dialog', async () => {
  let resolveFirst;
  const firstResponse = new Promise(resolve => { resolveFirst = resolve; });
  const f = form({ replies: [firstResponse, { ok: true, json: async () => ({ url: 'https://github.com/alexpsz/cheerbook/pull/18' }) }] });
  f.prepared.chart = JSON.stringify({ song: { title: '第一首', artist: '甲' } });
  f.open('昵称');
  await settled();
  f.$('submission-rights').checked = true;
  f.widgets[0].callback('first');
  const pending = f.$('submission-send').click();
  f.close();
  f.prepared.chart = JSON.stringify({ song: { title: '第二首', artist: '乙' } });
  f.open('第二位');
  await settled();
  f.$('submission-rights').checked = true;
  f.widgets[1].callback('second');
  resolveFirst(success);
  await pending;
  assert.equal(f.$('submission-receipt').hidden, true);
  assert.equal(f.$('submission-send').disabled, false);
  assert.equal(f.$('submission-history').items[0].items[0], '甲 · 第一首 · ');
  assert.equal(f.$('submission-history').items[0].items[1].href, 'https://github.com/alexpsz/cheerbook/pull/17');
  await f.$('submission-send').click();
  assert.equal(f.$('submission-receipt').href, 'https://github.com/alexpsz/cheerbook/pull/18');
  f.close();
  f.open('新的昵称');
  await settled();
  assert.equal(f.$('submission-receipt').hidden, true);
  assert.equal(f.$('submission-receipt').href, undefined);
  assert.equal(f.$('submission-history').items.length, 2);
});

test('the request names the page’s language when it is one of the four, and nothing else', async () => {
  for (const [lang, expected] of [['ja', 'ja'], ['ko', 'ko'], ['fr', undefined], ['', undefined]]) {
    const f = form({ replies: [success], lang });
    f.open('合成昵称');
    await settled();
    f.widgets[0].callback('fixture-token');
    f.$('submission-rights').checked = true;
    f.$('submission-rights').input();
    await f.$('submission-send').click();
    const payload = JSON.parse(f.requests[1].options.body);
    assert.equal(payload.locale, expected, lang);
    assert.equal(Object.hasOwn(payload, 'locale'), expected !== undefined, lang);
  }
});

test('the panel speaks the page’s words; a refusal is said by its code, and the challenge in the page’s language', async () => {
  // Chinese: the same sentences as before.
  let f = form({ replies: [{ ok: false, json: async () => ({ error: '投稿次数过多，请一分钟后再试。', code: 'rateLimited' }) }] });
  f.open('合成昵称');
  assert.equal(f.$('submission-status').textContent, '正在加载人机验证…');
  await settled();
  assert.equal(f.$('submission-status').textContent, '请完成人机验证。');
  assert.equal(f.widgets[0].language, 'zh-cn');
  f.widgets[0].callback('fixture-token');
  assert.equal(f.$('submission-status').textContent, '已完成人机验证。');
  f.$('submission-rights').checked = true;
  f.$('submission-rights').input();
  await f.$('submission-send').click();
  assert.equal(f.$('submission-status').textContent, '投稿次数过多，请一分钟后再试。');
  assert.equal(f.$('submission-history').items[0].textContent, '合成昵称：投稿次数过多，请一分钟后再试。');

  // Another language (synthetic words): its own sentences for the code, the issue and the panel.
  const zh = zhWords().messages;
  const words = { locale: 'ja', messages: { ...zh,
    'messages.submit.challenge': '合成：認証してください。',
    'messages.submit.entryResult': '{label} — {reason}',
    'messages.worker.rateLimited': '合成：投稿が多すぎます。',
    'messages.issue.songTitle': '合成：曲名がありません。',
  } };
  const issue = { error: '缺少歌名。', code: 'issue', issue: { code: 'songTitle', path: 'song.title' } };
  const unknown = { error: '合成的新拒绝。', code: 'somethingNew' };
  f = form({ lang: 'ja', words, replies: [
    { ok: false, json: async () => ({ error: '投稿次数过多，请一分钟后再试。', code: 'rateLimited' }) },
    { ok: false, json: async () => issue },
    { ok: false, json: async () => unknown },
  ] });
  f.open('合成昵称');
  await settled();
  assert.equal(f.$('submission-status').textContent, '合成：認証してください。');
  assert.equal(f.widgets[0].language, 'ja');
  for (const [i, expected] of [[0, '合成：投稿が多すぎます。'], [1, '合成：曲名がありません。'], [2, '合成的新拒绝。']]) {
    f.widgets[i].callback('fixture-token');
    f.$('submission-rights').checked = true;
    f.$('submission-rights').input();
    await f.$('submission-send').click();
    assert.equal(f.$('submission-status').textContent, expected);
    assert.equal(f.$('submission-history').items[0].textContent, '合成昵称 — ' + expected);
    await f.$('submission-retry').click();
    await settled();
  }
});

test('without the page’s words the panel still speaks Chinese, and its fallback is the catalog word for word', async () => {
  const zh = zhWords().messages;
  let f = form({ words: undefined, replies: [{ ok: false, json: async () => ({ code: 'somethingNew' }) }, { ok: false, json: async () => ({ error: '投稿次数过多，请一分钟后再试。', code: 'rateLimited' }) }] });
  for (const [key, text] of Object.entries(f.FALLBACK)) assert.equal(text, zh[key], key);
  assert.deepEqual(Object.keys(f.FALLBACK).sort(), Object.keys(zh).filter(key => key.startsWith('messages.submit.')).sort());
  f.open('合成昵称');
  assert.equal(f.$('submission-status').textContent, '正在加载人机验证…');
  await settled();
  assert.equal(f.$('submission-status').textContent, '请完成人机验证。');
  for (const [i, expected] of [[0, '投稿失败，请稍后重试。'], [1, '投稿次数过多，请一分钟后再试。']]) {
    f.widgets[i].callback('fixture-token');
    f.$('submission-rights').checked = true;
    f.$('submission-rights').input();
    await f.$('submission-send').click();
    assert.equal(f.$('submission-status').textContent, expected);
    assert.equal(f.$('submission-history').items[0].textContent, '合成昵称：' + expected);
    await f.$('submission-retry').click();
    await settled();
  }
  // A language whose words lack a panel sentence says that one in Chinese.
  f = form({ lang: 'ja', words: { locale: 'ja', messages: { 'messages.submit.loading': '合成：読み込み中…' } } });
  f.open('合成昵称');
  assert.equal(f.$('submission-status').textContent, '合成：読み込み中…');
  await settled();
  assert.equal(f.$('submission-status').textContent, '请完成人机验证。');
});



test('imported updates require a fresh confirmation if the published revision changes', async () => {
  const path = 'cheers/组合/合成曲/昵称.cheer.json';
  const index = sha256 => ({ ok: true, json: async () => ({ cheers: [{ path, sha256 }] }) });
  const first = '1'.repeat(64), latest = '2'.repeat(64);
  const f = form({ indexes: [index(first), index(latest)], replies: [
    { ok: false, json: async () => ({ code: 'originalChanged', error: '原版本已经变化' }) }, success,
  ] });
  delete f.prepared.target;
  f.prepared.chart = JSON.stringify({ song: { artist: '组合', title: '合成曲' }, events: [{ start: 1.375 }] });
  f.open('昵称', () => path);
  await settled();
  f.$('submission-rights').checked = true;
  f.widgets[0].callback('first');
  const posts = () => f.requests.filter(req => req.url === '/api/submissions').map(req => JSON.parse(req.options.body));
  assert.ok(f.$('submission-send').hidden);
  await f.$('submission-send').click();
  f.$('submission-update').click();
  assert.equal(f.$('submission-update-target').textContent, path);
  assert.equal(posts().length, 0);
  await f.$('submission-update-confirm').click();
  assert.match(f.$('submission-status').textContent, /当前对齐已保留/);
  await f.$('submission-retry').click();
  await settled();
  f.widgets[1].callback('second');
  assert.equal(posts().length, 1);
  f.$('submission-update').click();
  await f.$('submission-update-confirm').click();
  assert.deepEqual(posts().map(body => body.target), [{ path, sha256: first }, { path, sha256: latest }]);
  assert.ok(posts().every(body => body.chart === f.prepared.chart));
  assert.equal(f.$('submission-receipt').href, 'https://github.com/alexpsz/cheerbook/pull/17');
});
