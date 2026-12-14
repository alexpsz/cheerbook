'use strict';
// tools/build-site.js writes the site and tools/make-og.cjs draws its share images. Every tools module they load, directly or
// through lib/, is listed here with what it puts on pages. tools/check-cjk.js fails when the build loads a module this list leaves out,
// or when a PAGE or MARKUP module is no longer loaded.
//   PAGE    its strings and templates are page text. What it throws or prints goes to the command line and does not count.
//   MARKUP  it fills the comment placeholders of site/**/*.html. The markup it puts there counts against it.
//   Otherwise, the reason none of its text reaches a page. Such a module may be missing from a checkout: tools/library-sources.js
//   loads tools/score-data.cjs, and with it tools/format-samples.js, only where tools/score-data.cjs exists.
const BUILD_ENTRIES = ['tools/build-site.js', 'tools/make-og.cjs'];
const PAGE = 'page';
const MARKUP = 'markup';
const BUILD_MODULES = {
  'tools/build-site.js': PAGE,
  'tools/build-pages.js': PAGE,
  'tools/embed-page.js': PAGE,
  'tools/share-page.js': PAGE,
  'tools/localized-page.js': PAGE,
  'tools/html.js': PAGE,
  'tools/mypick.js': PAGE,
  'tools/make-og.cjs': PAGE,
  'tools/editor-markup.js': MARKUP,
  'tools/i18n.js':
    '读词表、生成词包：页面上的字来自词表本身（node tools/i18n.js 检查），它自己的中文只是报给命令行的检查结果。',
  'tools/translation-table.js': '读写词表的表格文件，中文只是格式错误的提示。',
  'tools/files-in.js': '只列出文件。',
  'tools/build-modules.js': '只登记构建会加载的模块。',
  'tools/check-report.js': '只整理检查结果，写给命令行和工作流，不进网站。',
  'tools/library-sources.js': '把 scores/ 里的谱面读好交给检查和建站，只处理数据，中文只是数据有误时的提示。',
  'tools/score-data.cjs': '把 scores/ 里的谱面还原成 cheers/ 路径的应援文件，只处理数据，中文只是数据有误时的提示。',
  'tools/format-samples.js':
    '由 spec/ 的底稿生成格式样例，并读写谱面存档的表格；中文是底稿有误时的提示和样例里编造的成员名，都不上页面。',
};
/** Whether the build writes the module's text into pages: PAGE or MARKUP. */
const pageModule = file => BUILD_MODULES[file] === PAGE || BUILD_MODULES[file] === MARKUP;
module.exports = { BUILD_ENTRIES, BUILD_MODULES, PAGE, MARKUP, pageModule };
