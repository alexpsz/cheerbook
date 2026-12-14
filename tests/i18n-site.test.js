'use strict'; // Canonical routes share headers and sitemap entries across all four languages.
const { suite, assert } = require('./helpers.cjs'),
  S = require('../tools/build-site');
const ALL = ['zh-Hans', 'ja', 'en', 'ko'];
/** _headers as { address: [lines] }. */ function rules(text) {
  const out = {};
  let current = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('/')) out[(current = line)] = [];
    else if (line.trim() && current) out[current].push(line.trim());
  }
  return out;
}
const csp = lines => lines.filter(line => line.startsWith('Content-Security-Policy:')).map(line => line.slice(25));
suite
  .from(
    'one policy per canonical route, with separate viewer, editor and submission permissions',
    () => rules(S.headersFor(ALL)),
    four => {
      assert.equal(S.headersFor(ALL), S.HEADERS);
      assert.ok(Object.keys(four).every(route => !/^\/(ja|en|ko)\//.test(route)));
      for (const [route, policy] of [
        ['/', S.HOME_CSP],
        ['/editor/', S.SUBMISSION_CSP],
        ['/editor/mix/', S.EDITOR_CSP],
        ['/submit/', S.EMBED_CSP],
        ['/embed/*', S.VIEWER_CSP],
      ]) {
        assert.deepEqual(csp(four[route]), [policy]);
        if (route.endsWith('/')) assert.deepEqual(four[route], four[route + 'index.html']);
      }
    }
  )
  .from(
    'the build stops before _headers outgrows what Cloudflare Pages reads',
    () => Array.from({ length: 50 }, (_, i) => [`/page-${i}/`, S.SITE_CSP]),
    pages => {
      assert.throws(() => S.headersFor(ALL, pages), /条规则（上限 90）/);
      assert.doesNotThrow(() => S.headersFor(ALL));
      const blocks = n => Array.from({ length: n }, (_, i) => [`/p${i}/`, S.SITE_CSP]); // Count URL blocks regardless of headers per URL.
      const free = 90 - Object.keys(rules(S.headersFor(['zh-Hans'], []))).length;
      const fit = Math.floor(free / 2); // URL and index.html cost two blocks per page. Reach 89 or 90, then go past 90.
      assert.doesNotThrow(() => S.headersFor(['zh-Hans'], blocks(fit)));
      assert.throws(
        () => S.headersFor(['zh-Hans'], blocks(fit + 1)),
        new RegExp(`有 ${90 - free + 2 * (fit + 1)} 条规则（上限 90）`)
      );
      assert.equal(S.MAX_HEADER_LINE, 2000, 'Reject header lines that exceed the Cloudflare Pages limit');
      assert.throws(
        () => S.headersFor(['zh-Hans'], [['/long/', S.SITE_CSP + ' '.repeat(10) + 'x'.repeat(2000)]]),
        /最长一行 \d+ 个字符（上限 2000）/
      );
      for (const line of S.headersFor(ALL).split('\n')) assert.ok(line.trim().length <= 2000);
    }
  )
  .test('canonical and sitemap URLs do not depend on language', () => {
    assert.equal(S.alternateLinks('/mix/'), `<link rel="canonical" href="${S.SITE_ORIGIN}/mix/">\n`);
    const xml = S.sitemap(['/', '/mix/', '/']);
    assert.deepEqual(
      [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]),
      [S.SITE_ORIGIN + '/', S.SITE_ORIGIN + '/mix/']
    );
    assert.doesNotMatch(xml, /hreflang|alternate/);
  });
