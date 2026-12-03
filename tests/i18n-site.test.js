'use strict';
// The site in four languages, as the build writes it: _headers per page × language, canonical / hreflang, the sitemap, and <html lang>.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../tools/build-site');

const ALL = ['zh-Hans', 'ja', 'en', 'ko'];
/** _headers as { address: [lines] }. */
function rules(text) {
  const out = {};
  let current = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('/')) out[current = line] = [];
    else if (line.trim() && current) out[current].push(line.trim());
  }
  return out;
}
const csp = lines => lines.filter(line => line.startsWith('Content-Security-Policy:')).map(line => line.slice(25));

test('_headers gives each language’s copy of a page exactly the Chinese page’s policy, and /submit/ only in Chinese', () => {
  const chinese = rules(S.headersFor(['zh-Hans']));
  assert.equal(S.headersFor(['zh-Hans']), S.HEADERS);
  const four = rules(S.headersFor(ALL));
  // 41 page rules, plus one /embed/* rule per language whose embed pages are written.
  assert.equal(Object.keys(four).length, 45);
  assert.equal(Object.keys(rules(S.headersFor(ALL, undefined, ['zh-Hans', 'ja']))).length, 43);
  assert.equal(rules(S.headersFor(ALL, undefined, ['zh-Hans']))['/ja/embed/*'], undefined);
  for (const prefix of ['/ja', '/en', '/ko']) {
    for (const page of ['/', '/index.html', '/editor/', '/editor/index.html', '/editor/mix/', '/editor/mix/index.html', '/report/', '/report/index.html']) {
      assert.deepEqual(four[prefix + page], chinese[page], prefix + page);
      assert.deepEqual(four[prefix + page].slice(0, 1), ['! Content-Security-Policy'], prefix + page);
    }
    assert.equal(four[prefix + '/submit/'], undefined);
    assert.equal(four[prefix + '/*'], undefined);
    assert.deepEqual(csp(four[prefix + '/embed/*']), [S.VIEWER_CSP], prefix);
  }
  // The cover images of the home page are let in on the four home pages and nowhere else.
  const homes = Object.keys(four).filter(address => csp(four[address]).includes(S.HOME_CSP));
  assert.deepEqual(homes.sort(), ['/', '/en/', '/en/index.html', '/index.html', '/ja/', '/ja/index.html', '/ko/', '/ko/index.html']);
  // Nothing is loosened: every policy is one of the site's own.
  const policies = new Set([S.SITE_CSP, S.HOME_CSP, S.EDITOR_CSP, S.SUBMISSION_CSP, S.EMBED_CSP, S.REPORT_CSP, S.VIEWER_CSP]);
  for (const [address, lines] of Object.entries(four)) for (const policy of csp(lines)) assert.ok(policies.has(policy), address);
});

test('the build stops before _headers outgrows what Cloudflare Pages reads', () => {
  const pages = Array.from({ length: 20 }, (_, i) => [`/page-${i}/`, S.SITE_CSP]);
  assert.throws(() => S.headersFor(ALL, pages), /条规则（上限 90）/);
  assert.doesNotThrow(() => S.headersFor(ALL));
  // A rule is a URL block, however many header lines it has (Wrangler's parseHeaders counts URL lines): 90
  // blocks of three lines each still pass, 91 do not.
  const blocks = n => Array.from({ length: n }, (_, i) => [`/p${i}/`, S.SITE_CSP]);
  const free = 90 - Object.keys(rules(S.headersFor(['zh-Hans'], []))).length;
  // Each page adds two blocks (the address and its index.html): fill to 90 exactly, or one short, then go one past.
  const fit = Math.floor(free / 2);
  assert.doesNotThrow(() => S.headersFor(['zh-Hans'], blocks(fit)));
  assert.throws(() => S.headersFor(['zh-Hans'], blocks(fit + 1)), new RegExp(`有 ${90 - free + 2 * (fit + 1)} 条规则（上限 90）`));
  // A header line Cloudflare Pages would skip (over 2,000 characters) stops the build too.
  assert.equal(S.MAX_HEADER_LINE, 2000);
  assert.throws(() => S.headersFor(['zh-Hans'], [['/long/', S.SITE_CSP + ' '.repeat(10) + 'x'.repeat(2000)]]), /最长一行 \d+ 个字符（上限 2000）/);
  for (const line of S.headersFor(ALL).split('\n')) assert.ok(line.trim().length <= 2000);
});

test('canonical always; hreflang and x-default (English) only where a page exists in more than one language', () => {
  assert.equal(S.alternateLinks('/mix/', 'zh-Hans', ['zh-Hans']), `<link rel="canonical" href="${S.SITE_ORIGIN}/mix/">\n`);
  const links = S.alternateLinks('/mix/', 'ja', ALL).trim().split('\n');
  assert.deepEqual(links, [
    `<link rel="canonical" href="${S.SITE_ORIGIN}/ja/mix/">`,
    `<link rel="alternate" hreflang="zh-Hans" href="${S.SITE_ORIGIN}/mix/">`,
    `<link rel="alternate" hreflang="ja" href="${S.SITE_ORIGIN}/ja/mix/">`,
    `<link rel="alternate" hreflang="en" href="${S.SITE_ORIGIN}/en/mix/">`,
    `<link rel="alternate" hreflang="ko" href="${S.SITE_ORIGIN}/ko/mix/">`,
    `<link rel="alternate" hreflang="x-default" href="${S.SITE_ORIGIN}/en/mix/">`,
  ]);
});

test('the sitemap lists each page in each language, with its other languages only when there are several', () => {
  const one = S.sitemap(['/', '/mix/'], ['zh-Hans']);
  assert.match(one, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset /);
  assert.deepEqual([...one.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]), [S.SITE_ORIGIN + '/', S.SITE_ORIGIN + '/mix/']);
  assert.doesNotMatch(one, /xhtml:link/);
  const four = S.sitemap(['/'], ALL);
  assert.equal([...four.matchAll(/<url>/g)].length, 4);
  assert.equal([...four.matchAll(/hreflang="x-default"/g)].length, 4);
});

test('a page in another language gets its <html lang> and prefixes its links to other pages, not shared files', () => {
  const t = key => key;
  const page = S.layout({ t, locale: 'ja', title: 'x', description: 'y', current: 'home', body: '' });
  assert.match(page, /<html lang="ja">/);
  assert.match(page, /<a class="brand" href="\/ja\/">/);
  assert.match(page, /<a href="\/ja\/editor\/">common\.nav\.make<\/a>/);
  assert.match(page, /<a href="\/ja\/privacy\/">/);
  assert.match(page, /href="\/components\.css"/);
  assert.match(page, /src="\/app\.js"/);
  // A blocking script comes first in <head>, before any stylesheet; links go before the icon.
  const blocking = S.layout({ t, title: 'x', description: 'y', current: '', body: '', head: '<link rel="canonical" href="https://example.com/">\n', blocking: [{ src: '/locale.js', data: { locales: 'zh-Hans ja' } }] });
  assert.ok(blocking.indexOf('<script src="/locale.js" data-locales="zh-Hans ja"></script>') < blocking.indexOf('stylesheet'));
  assert.ok(blocking.indexOf('<meta charset="utf-8">') < blocking.indexOf('/locale.js'));
  assert.ok(blocking.indexOf('rel="canonical"') < blocking.indexOf('rel="icon"'));
});

test('a built site: /locale.js first on every page but /submit/, words as versioned classic scripts, sitemap, canonical', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const ROOT = path.join(__dirname, '..');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-i18n-'));
  // Chinese only: each test adds the languages it is about, so the repository's own translations change nothing here.
  for (const dir of ['spec', 'site', 'lib', 'i18n/zh-Hans']) fs.cpSync(path.join(ROOT, dir), path.join(root, dir), { recursive: true });
  fs.mkdirSync(path.join(root, 'cheers'));
  const out = path.join(root, '_site');
  S.buildSite(root, out);
  const read = file => fs.readFileSync(path.join(out, file), 'utf8');
  for (const [page, bundle, canonical] of [['index.html', 'site', '/'], ['mix/index.html', 'site', '/mix/'], ['editor/index.html', 'editor', '/editor/'], ['editor/mix/index.html', 'mix-form', '/editor/mix/'], ['privacy/index.html', null, '/privacy/'], ['404.html', 'site', null]]) {
    const html = read(page);
    const head = html.slice(0, html.indexOf('</head>'));
    assert.ok(head.indexOf('<script src="/locale.js?v=') < head.indexOf('rel="stylesheet"'), page);
    assert.equal((head.match(/locale\.js/g) || []).length, 1, page);
    if (bundle) {
      const words = head.indexOf(`<script src="/i18n/${bundle}.zh-Hans.js?v=`);
      assert.ok(words > 0, page);
      // Before the page's own scripts, so they find their words; deferred like them, so the order holds.
      assert.ok(words < head.lastIndexOf('<script'), page);
      assert.ok(fs.existsSync(path.join(out, 'i18n', `${bundle}.zh-Hans.js`)), bundle);
    }
    if (canonical) assert.ok(head.includes(`<link rel="canonical" href="${S.SITE_ORIGIN}${canonical}">`), page);
    else assert.doesNotMatch(head, /rel="canonical"/, page);
    assert.doesNotMatch(head, /hreflang/, page);
    assert.doesNotMatch(html, /data-locale-menu/, page);
    for (const reference of html.matchAll(/\/i18n\/[^"']+/g)) assert.match(reference[0], /\?v=[0-9a-f]{10}$/, page);
  }
  assert.doesNotMatch(read('submit/index.html'), /locale\.js|hreflang|canonical/);
  assert.match(read('sitemap.xml'), /<loc>https:\/\/cheerbook\.kozueginko\.com\/editor\/mix\/<\/loc>/);
  assert.doesNotMatch(read('sitemap.xml'), /404|submit/);
  const context = {};
  require('node:vm').runInNewContext(read('i18n/editor.zh-Hans.js'), context);
  assert.deepEqual([...context.CB_MESSAGES.messages['editor.content.quickNotes']], ['ケチャ', 'クラップ', 'ジャンプ', '振りコピ', '举灯']);
  assert.equal(context.CB_MESSAGES.messages['editor.content.defaultNote'], '举灯');
});

test('with two languages the menu is drawn by the strict build translator, its Auto note left for /locale.js to fill', () => {
  const T = require('../tools/i18n');
  const path = require('node:path');
  const t = T.buildTranslator(T.loadCatalogs(path.join(__dirname, '..')), 'zh-Hans');
  const page = S.layout({ t, locales: ['zh-Hans', 'ja'], pathname: '/mix/', title: 'x', description: 'y', current: 'mix', body: '' });
  assert.match(page, /data-locale-menu/);
  assert.match(page, /data-template="[^"]*\{language\}"/);
  assert.match(page, /href="\/ja\/mix\/" hreflang="ja"/);
});

test('a catalog alone never names a language: without its pages, nothing points to it', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const ROOT = path.join(__dirname, '..');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-i18n-ja-'));
  // Chinese only: each test adds the languages it is about, so the repository's own translations change nothing here.
  for (const dir of ['spec', 'site', 'lib', 'i18n/zh-Hans']) fs.cpSync(path.join(ROOT, dir), path.join(root, dir), { recursive: true });
  fs.mkdirSync(path.join(root, 'cheers'));
  fs.mkdirSync(path.join(root, 'i18n', 'ja'));
  fs.writeFileSync(path.join(root, 'i18n', 'ja', 'common.json'), JSON.stringify({ meta: { locale: 'ja', status: 'machine' }, messages: {} }));
  const out = path.join(root, '_site');
  S.buildSite(root, out);
  const read = file => fs.readFileSync(path.join(out, file), 'utf8');
  assert.equal(fs.existsSync(path.join(out, 'ja')), false);
  for (const page of ['index.html', 'editor/index.html', 'mix/index.html']) {
    assert.match(read(page), /data-locales="zh-Hans"/, page);
    assert.doesNotMatch(read(page), /hreflang|data-locale-menu/, page);
  }
  assert.doesNotMatch(read('sitemap.xml'), /\/ja\//);
  assert.doesNotMatch(read('_headers'), /^\/ja\//m);
});
