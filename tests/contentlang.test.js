'use strict';
// The language the site and the editor tag a file's words with, for their fonts and line breaking (lib/contentlang.js
// textLang): one rule, used by every page that shows them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const CL = require('../lib/contentlang');

const ROOT = path.join(__dirname, '..');

test('a text is tagged with the file’s own language when it names one, else its script’s, else not at all', () => {
  // The file's own `language` (spec/README.md §3.1.1) wins, in the case the reader gives it.
  assert.equal(CL.textLang('举灯', 'ja'), 'ja');
  assert.equal(CL.textLang('ハイ！', 'zh-Hant-TW'), 'zh-Hant-TW');
  assert.equal(CL.textLang('ハイ！', 'ZH-hant'), 'zh-Hant');
  // None, `und`, or a value the reader does not accept: the script decides.
  for (const none of [undefined, null, '', 'und', 'ja_JP', 42]) assert.equal(CL.textLang('ノンフィクション', none), 'ja', String(none));
  assert.equal(CL.textLang('응원법'), 'ko');
  assert.equal(CL.textLang('いま、月は満ちる'), 'ja');
  // Kana marks Japanese only when there is at least half as much of it as of Han: a Chinese title quoting one
  // Japanese word stays Chinese. Chinese, and Latin letters, are not tagged: the page's language holds.
  assert.equal(CL.textLang('整块三文鱼上传 · 大好きゼ'), '');
  assert.equal(CL.textLang('合成之歌'), '');
  assert.equal(CL.textLang('举灯！举灯！'), '');
  assert.equal(CL.textLang('Oi! Oi! Go!'), '');
  // The katakana middle dot and long mark are not kana by themselves: Chinese writes them too.
  assert.equal(CL.textLang('合成・甲'), '');
  assert.equal(CL.textLang('甲・乙'), '');
  assert.equal(CL.textLang(undefined), '');
});

test('the pages and the tools take the language of a text from lib/contentlang.js, none guesses it from the script itself', () => {
  // A script test in a page or a tool would be a second rule for the same thing.
  const script = /\\p\{Script=(?:Hiragana|Katakana|Hangul)\}|\\u3040|\\uac00/;
  // tools/check-cjk.js finds CJK text to count it, not to tag it.
  const elsewhere = new Set(['tools/check-cjk.js']);
  const files = ['site', 'tools'].flatMap(dir => fs.readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && /\.(?:c?js|mjs)$/.test(entry.name))
    .map(entry => path.relative(ROOT, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')));
  const found = files.filter(file => !elsewhere.has(file) && script.test(fs.readFileSync(path.join(ROOT, file), 'utf8')));
  assert.deepEqual(found, [], '这些文件自己按文字判断语言。请改用 lib/contentlang.js 的 textLang(text, declared)：\n' + found.join('\n'));
});
