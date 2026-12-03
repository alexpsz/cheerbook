'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildSite } = require('../tools/build-site');

const root = path.join(__dirname, '..');
const origin = 'https://cheerbook.kozueginko.com';
const template = 'https://github.com/alexpsz/cheerbook/issues/new?template=takedown.yml';

test('the rules lead to a manual GitHub issue and the site publishes no reporting form', t => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-manual-channel-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  for (const dir of ['spec', 'site', 'lib', 'i18n']) fs.cpSync(path.join(root, dir), path.join(work, dir), { recursive: true });
  fs.cpSync(path.join(root, 'tests', 'fixtures', 'snapshot'), work, { recursive: true });
  const site = path.join(work, '_site');
  buildSite(work, site);
  const read = file => fs.readFileSync(path.join(site, file), 'utf8');

  for (const entry of ['index.html', 'editor/index.html', 'privacy/index.html']) {
    assert.ok(read(entry).includes('href="/takedown/"'), entry);
    assert.ok(!read(entry).includes('/report/'), entry);
  }
  assert.ok(read('takedown/index.html').includes('href="' + template + '"'));
  assert.doesNotMatch(read('takedown/index.html'), /<form\b|challenges\.cloudflare\.com/);
  assert.doesNotMatch(read('_headers') + read('sitemap.xml'), /\/report\//);
  assert.equal(fs.existsSync(path.join(site, 'report')), false);

  const issue = fs.readFileSync(path.join(root, '.github/ISSUE_TEMPLATE/takedown.yml'), 'utf8');
  assert.ok(issue.includes(origin + '/takedown/'));
  assert.doesNotMatch(issue, /\/(?:ja|ko|en)\/takedown\//);
});

test('the submission setup guide requires no report endpoint or Issues write grant', () => {
  const guide = fs.readFileSync(path.join(root, 'docs/submission-service.md'), 'utf8');
  assert.doesNotMatch(guide, /Issues:\s*Read and write|\/api\/submissions\/report|report_issue/i);
  assert.match(guide, /SUBMISSION_KV/);
});

test('the former report endpoint returns 404 before any upstream call', async () => {
  const { handle } = await import('../worker/index.js');
  const request = new Request(origin + '/api/submissions/report', { method: 'POST' });
  const response = await handle(request, {}, async () => assert.fail('unexpected upstream call'));
  assert.equal(response.status, 404);
  assert.equal((await response.json()).code, 'notFound');
});
