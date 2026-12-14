'use strict'; // Supply rendered Chinese page.html and the CB_MESSAGES from /i18n/editor.zh-Hans.js for markup and app.js tests.
const T = require('../../tools/i18n'),
  { editorAsset } = require('./editor-script.cjs'),
  { ROOT, editorFiles } = require('../helpers.cjs');
const catalogs = T.loadCatalogs(ROOT),
  t = T.buildTranslator(catalogs, 'zh-Hans');
/** site/editor/<name> as served: page.html rendered in Chinese, before version stamping. */
const editorSource = name => {
  const text = editorAsset(name);
  return name.endsWith('.html') ? T.renderTemplate(text, t) : text;
};
const editorAppFiles = () => editorFiles(ROOT, 'site'),
  editorAppSource = () => editorAppFiles().map(editorSource).join('\n');
/** What /i18n/editor.zh-Hans.js puts in globalThis.CB_MESSAGES. */
const editorMessages = () => ({ locale: 'zh-Hans', messages: T.flatten(catalogs, 'zh-Hans', T.BUNDLES.editor) });
module.exports = { editorSource, editorAppFiles, editorAppSource, editorMessages, t };
