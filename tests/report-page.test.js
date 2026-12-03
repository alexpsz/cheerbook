'use strict';
// The takedown and correction page (/report/) and the editor's edit key: what the build writes,
// the policy that lets only the challenge in, and the pure parts of the two scripts. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('../tools/build-site');
const T = require('../tools/i18n');

const ROOT = path.join(__dirname, '..');
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'snapshot');
function build() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-report-'));
  for (const dir of ['spec', 'site', 'lib', 'i18n']) fs.cpSync(path.join(ROOT, dir), path.join(work, dir), { recursive: true });
  fs.cpSync(FIXTURE, work, { recursive: true });
  S.buildSite(work, path.join(work, '_site'));
  return path.join(work, '_site');
}
const site = build();
const read = file => fs.readFileSync(path.join(site, file), 'utf8');

test('the report page is built with its words, its stamped script and style, and no inline script or style', () => {
  const html = read('report/index.html');
  assert.match(html, /<html lang="zh-Hans">/);
  assert.match(html, /<script type="module" src="\/report\/report\.js\?v=[0-9a-f]{10}"><\/script>/);
  assert.match(html, /<script src="\/i18n\/takedown\.zh-Hans\.js\?v=[0-9a-f]{10}" defer><\/script>/);
  assert.match(html, /href="\/report\/report\.css\?v=[0-9a-f]{10}"/);
  assert.doesNotMatch(html, /\{\{t:/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, 'no inline script');
  assert.doesNotMatch(html, /\sstyle=/, 'no inline style');
  assert.match(html, /<form id="report-form"[^>]*hidden>/, 'the form waits for its script');
  assert.match(html, /<noscript>/);
  for (const relation of ['rightsHolder', 'sourceAuthor', 'videoRightsHolder', 'submitter', 'reader', 'other']) assert.match(html, new RegExp(`value="${relation}"`));
  assert.ok(fs.existsSync(path.join(site, 'report/report.js')));
  assert.ok(fs.existsSync(path.join(site, 'report/report.css')));
  assert.match(read('i18n/takedown.zh-Hans.js'), /"takedown\.worker\.issuesPermissionMissing"/);
  assert.match(read('sitemap.xml'), /<loc>https:\/\/cheerbook\.kozueginko\.com\/report\/<\/loc>/);
});

test('only the report page lets the challenge in, and it connects to this site alone', () => {
  assert.equal(S.REPORT_CSP, S.SITE_CSP.replace("script-src 'self';", "script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self';"));
  const headers = read('_headers');
  const block = address => headers.split('\n\n').find(part => part.startsWith(address + '\n'));
  for (const address of ['/report/', '/report/index.html']) assert.match(block(address), new RegExp(`Content-Security-Policy: ${S.REPORT_CSP.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
  assert.doesNotMatch(S.SITE_CSP, /challenges/);
});

test('every Worker refusal of the report route has its words on the page', () => {
  const source = fs.readFileSync(path.join(ROOT, 'worker', 'reports.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'worker', 'turnstile.js'), 'utf8') +
    fs.readFileSync(path.join(ROOT, 'worker', 'common.js'), 'utf8');
  const codes = new Set([...source.matchAll(/reject\(\d+, '([A-Za-z]+)'/g)].map(m => m[1]));
  codes.add('unavailable');
  const words = T.flatten(T.loadCatalogs(ROOT), 'zh-Hans', ['takedown']);
  for (const code of codes) assert.ok(Object.hasOwn(words, 'takedown.worker.' + code), code);
});

test('the form names the first problem the service would refuse, and refusals speak the page language', async () => {
  globalThis.CB_MESSAGES = { locale: 'ja', messages: { 'takedown.worker.rateLimited': 'synthetic-ja-rate' } };
  const { firstProblem, refusal } = await import('../site/report/report.js');
  const ok = { files: 'cheers/a/b/c.cheer.json', relation: 'reader', reason: 'x', contact: '', confirmed: true };
  assert.equal(firstProblem(ok), null);
  assert.equal(firstProblem({ ...ok, files: ' \n ' }).field, 'report-files');
  assert.equal(firstProblem({ ...ok, files: Array(21).fill('a').join('\n') }).field, 'report-files');
  assert.equal(firstProblem({ ...ok, relation: '' }).field, 'report-relation');
  assert.equal(firstProblem({ ...ok, reason: '  ' }).field, 'report-reason');
  assert.equal(firstProblem({ ...ok, contact: 'test@example.com' }).field, 'report-contact');
  assert.equal(firstProblem({ ...ok, contact: '@Synthetic' }), null);
  assert.equal(firstProblem({ ...ok, contact: 'https://example.com/me' }), null);
  assert.equal(firstProblem({ ...ok, confirmed: false }).field, 'report-confirm');
  assert.equal(refusal({ code: 'rateLimited', error: 'zh' }), 'synthetic-ja-rate');
  assert.equal(refusal({ code: 'somethingNew', error: 'zh-sentence' }), 'zh-sentence');
  assert.equal(refusal({ code: '<b>', error: 'zh-sentence' }), 'zh-sentence');
});

test('the edit key: a fresh random key per browser, kept, replaced only by a well-formed one', async () => {
  const { makeKey, keyStore, keyFields, KEY_FORMAT } = await import('../site/editor/editkey.js');
  const seeded = { getRandomValues: bytes => bytes.fill(255) };
  assert.equal(makeKey(seeded), 'cbk1_' + '_'.repeat(42) + '8');
  assert.match(makeKey(), KEY_FORMAT);
  assert.notEqual(makeKey(), makeKey());
  const map = new Map();
  const storage = { getItem: name => map.get(name) ?? null, setItem: (name, value) => map.set(name, value) };
  const store = keyStore(storage);
  assert.equal(store.get(), null);
  assert.deepEqual(keyFields(store, true), {}, 'a change without a kept key sends none');
  const fields = keyFields(store, false);
  assert.match(fields.editKey, KEY_FORMAT);
  assert.deepEqual(keyFields(store, false), fields, 'the same key every time');
  assert.deepEqual(keyFields(store, true), fields);
  assert.equal(store.use('cbk1_short'), false);
  assert.equal(store.get(), fields.editKey);
  const other = 'cbk1_' + 'C'.repeat(43);
  assert.equal(store.use('  ' + other + '\n'), 'saved');
  assert.equal(keyStore(storage).get(), other, 'kept in the browser');
  // Storage that reads but will not write: the key used on this page is the one sent, and the page says so.
  const old = 'cbk1_' + 'D'.repeat(43), fresh = 'cbk1_' + 'E'.repeat(43);
  const stuck = keyStore({ getItem: () => old, setItem: () => { throw new Error('quota'); } });
  assert.equal(stuck.get(), old);
  assert.equal(stuck.use(fresh), 'page');
  assert.deepEqual(keyFields(stuck, true), { editKey: fresh });
  const refusing = keyStore({ getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } });
  assert.match(refusing.ensure(), KEY_FORMAT, 'a browser without storage keeps the key for the page');
  assert.equal(refusing.pageOnly(), true, 'and says it is the page\'s only');
  assert.equal(stuck.pageOnly(), true);
  assert.equal(store.pageOnly(), false);
});

test('the edit key: two tabs of one browser follow the key saved last', async () => {
  const { keyStore, keyFields } = await import('../site/editor/editkey.js');
  const map = new Map();
  const storage = { getItem: name => map.get(name) ?? null, setItem: (name, value) => map.set(name, value) };
  const tabA = keyStore(storage), tabB = keyStore(storage);
  const first = keyFields(tabA, false).editKey;
  assert.equal(tabB.get(), first);
  const second = 'cbk1_' + 'F'.repeat(43);
  assert.equal(tabB.use(second), 'saved');
  // Tab A's next submission sends what the browser now keeps, the same key a newly opened page would read.
  assert.deepEqual(keyFields(tabA, false), { editKey: second });
  assert.equal(keyStore(storage).get(), second);
});
