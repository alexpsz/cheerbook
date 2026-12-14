'use strict';
const { suite, assert, expectAll, SNAPSHOT, builtSite, repoText, textAt, existsAt } = require('./helpers.cjs');
const origin = 'https://cheerbook.kozueginko.com',
  template = 'https://github.com/alexpsz/cheerbook/issues/new?template=takedown.yml';
suite
  .from(
    'the rules lead to a manual GitHub issue and the site publishes no reporting form',
    t => builtSite({}, { fixture: SNAPSHOT, t }),
    ({ out: site }) => {
      const read = file => textAt(site, file);
      for (const entry of ['index.html', 'editor/index.html', 'privacy/index.html']) {
        const html = read(entry);
        assert.ok(html.includes('href="/takedown/"'), entry);
        assert.ok(!html.includes('/report/'), entry);
      }
      assert.ok(read('takedown/index.html').includes('href="' + template + '"'));
      assert.doesNotMatch(read('takedown/index.html'), /<form\b|challenges\.cloudflare\.com/);
      expectAll
        .doesNotMatch(read('_headers') + read('sitemap.xml'), /\/report\//)
        .equal(existsAt(site, 'report'), false);

      const issue = repoText('.github/ISSUE_TEMPLATE/takedown.yml');
      assert.ok(issue.includes(origin + '/takedown/'));
      assert.doesNotMatch(issue, /\/(?:ja|ko|en)\/takedown\//);
    }
  )
  .from(
    'the submission setup guide requires no report endpoint or Issues write grant',
    () => repoText('docs/submission-service.md'),
    guide => {
      expectAll
        .doesNotMatch(guide, /Issues:\s*Read and write|\/api\/submissions\/report|report_issue/i)
        .match(guide, /SUBMISSION_KV/);
    }
  )
  .from(
    'the former report endpoint returns 404 before any upstream call',
    () => import('../worker/index.js'),
    async ({ handle }) => {
      const request = new Request(origin + '/api/submissions/report', { method: 'POST' });
      const response = await handle(request, {}, async () => assert.fail('unexpected upstream call'));
      expectAll.equal(response.status, 404).equal((await response.json()).code, 'notFound');
    }
  );
