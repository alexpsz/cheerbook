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
  assert.equal(Object.keys(four).length, 33);
  for (const prefix of ['/ja', '/en', '/ko']) {
    for (const page of ['/', '/index.html', '/editor/', '/editor/index.html', '/editor/mix/', '/editor/mix/index.html']) {
      assert.deepEqual(four[prefix + page], chinese[page], prefix + page);
      assert.deepEqual(four[prefix + page].slice(0, 1), ['! Content-Security-Policy'], prefix + page);
    }
    assert.equal(four[prefix + '/submit/'], undefined);
    assert.equal(four[prefix + '/*'], undefined);
  }
  // The cover images of the home page are let in on the four home pages and nowhere else.
  const homes = Object.keys(four).filter(address => csp(four[address]).includes(S.HOME_CSP));
  assert.deepEqual(homes.sort(), ['/', '/en/', '/en/index.html', '/index.html', '/ja/', '/ja/index.html', '/ko/', '/ko/index.html']);
  // Nothing is loosened: every policy is one of the site's own.
  const policies = new Set([S.SITE_CSP, S.HOME_CSP, S.EDITOR_CSP, S.SUBMISSION_CSP, S.EMBED_CSP]);
  for (const [address, lines] of Object.entries(four)) for (const policy of csp(lines)) assert.ok(policies.has(policy), address);
});

test('the build stops before _headers outgrows what Cloudflare Pages reads', () => {
  const pages = Array.from({ length: 20 }, (_, i) => [`/page-${i}/`, S.SITE_CSP]);
  assert.throws(() => S.headersFor(ALL, pages), /超过上限 90/);
  assert.doesNotThrow(() => S.headersFor(ALL));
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
