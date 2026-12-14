'use strict';
const { suite, checkEach, assert, expectAll, catalogMessages, tempDirectory, textAt } = require('./helpers.cjs'),
  { snapshot } = require('../tools/site-snapshot');
suite.from(
  'the site publishes one English document per route, including works, embeds, errors and submission',
  t => tempDirectory('english-site-', t),
  dir => {
    const { files } = snapshot(undefined, dir);
    assert.deepEqual(
      Object.keys(files).filter(file => /^(ja|en|ko)\//.test(file)),
      []
    );
    checkEach(
      Object.keys(files).filter(file => file.endsWith('.html')),
      file => textAt(dir, file),
      (html, file) =>
        expectAll
          .match(html, /<html lang="en"/, file)
          .doesNotMatch(html, /rel="alternate"|unsafe-inline|href="\/(?:en|ja|ko)\//, file)
    );
    const home = textAt(dir, 'index.html');
    assert.ok(home.includes(catalogMessages('en', 'site')['site.home.browseHeading'].text));
    assert.match(home, /property="og:locale" content="en_US"/);
    assert.match(textAt(dir, '404.html'), /content="noindex"/);
  }
);
