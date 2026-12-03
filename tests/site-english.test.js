'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { snapshot } = require('../tools/site-snapshot');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

test('the site publishes one English document per route, including works, embeds, errors and submission', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'english-site-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { files } = snapshot(undefined, dir);
  assert.deepEqual(Object.keys(files).filter(file => /^(ja|en|ko)\//.test(file)), []);
  for (const file of Object.keys(files).filter(file => file.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(dir, file), 'utf8');
    assert.match(html, /<html lang="en"/, file);
    assert.doesNotMatch(html, /rel="alternate"|unsafe-inline|href="\/(?:en|ja|ko)\//, file);
  }
  const home = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.ok(home.includes(require('../i18n/en/site.json').messages['site.home.browseHeading'].text));
  assert.match(home, /property="og:locale" content="en_US"/);
  assert.match(fs.readFileSync(path.join(dir, '404.html'), 'utf8'), /content="noindex"/);
});
