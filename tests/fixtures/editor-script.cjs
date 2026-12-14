'use strict';
const { Script } = require('node:vm'),
  { siteAsset } = require('../../tools/build-site'),
  { repoText } = require('../helpers.cjs');
const editorAsset = name => siteAsset(repoText, 'editor/' + name);
// Whole statements, however they are laid out: `import x from '…';`, or a braced list over several lines.
const importStatement = /^import(?=[\s{'"])[^;]*;.*$/gm;
const exportList = /^export \{([^}]*)\};$/gm;
// Blank out a statement but keep its line breaks, so errors still point at the file's own lines.
const blank = statement => statement.replace(/[^\n]+/g, '');
// The editor's named imports are supplied by the test page. editor-modules.test.js checks their paths and bindings.
const scriptBody = source =>
  source
    .replace(importStatement, blank)
    .replace(exportList, blank)
    .replace(/^export /gm, '')
    .replace(/^await globalThis\.CBLocale\?\.ready;$/m, '');
function compileEditor(name, bindings = '', ...imports) {
  return new Script(
    [...imports, name].map(file => scriptBody(editorAsset(file))).join('\n') + '\n;({' + bindings + '})',
    { filename: name }
  );
}
module.exports = { editorAsset, compileEditor, scriptBody, exportList };
