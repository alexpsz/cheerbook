'use strict';
// The editor's page and words as a Chinese visitor gets them, for tests that read the page's markup or
// run app.js: page.html with its {{t:…}} markers filled in, and the CB_MESSAGES /i18n/editor.zh-Hans.js sets.
const fs = require('node:fs');
const path = require('node:path');
const T = require('../../tools/i18n');

const ROOT = path.join(__dirname, '..', '..');
const catalogs = T.loadCatalogs(ROOT);
const t = T.buildTranslator(catalogs, 'zh-Hans');
/** site/editor/<name> as served: page.html rendered in Chinese, other files as written. */
const editorSource = name => {
  const text = fs.readFileSync(path.join(ROOT, 'site', 'editor', name), 'utf8');
  return name.endsWith('.html') ? T.renderTemplate(text, t) : text;
};
const editorAppFiles = () => ['app.js', ...fs.readdirSync(path.join(ROOT, 'site', 'editor')).filter(n => /^app-[a-z0-9-]+\.js$/.test(n)).sort()];
const editorAppSource = () => editorAppFiles().map(editorSource).join('\n');
/** What /i18n/editor.zh-Hans.js puts in globalThis.CB_MESSAGES. */
const editorMessages = () => ({ locale: 'zh-Hans', messages: T.flatten(catalogs, 'zh-Hans', T.BUNDLES.editor) });

module.exports = { editorSource, editorAppFiles, editorAppSource, editorMessages, t };
