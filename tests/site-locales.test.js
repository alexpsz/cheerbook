'use strict';
// The site in four languages, built from pseudo-translations made here from the Chinese
// catalogs: every CJK character becomes "x", tags and parameters stay. Checks what the build does with a full
// language and with one missing a word, and that the browsing pages show no Chinese of their own in English or Korean.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('../tools/build-site');
const T = require('../tools/i18n');
const I = require('../lib/i18n');

const ROOT = path.join(__dirname, '..');
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'snapshot');
const OTHERS = ['ja', 'en', 'ko'];
const CJK = /[　-〿぀-ヿ㐀-鿿가-힯＀-￯]/gu;
const pseudo = text => String(text).replace(CJK, 'x');

/** i18n/<locale>/<namespace>.json for `locale`, made from the Chinese one. */
function pseudoCatalog(zh, locale) {
  const messages = {};
  for (const [key, value] of Object.entries(zh.messages)) {
    let text;
    if (typeof value === 'string') text = pseudo(value);
    else if (Array.isArray(value)) text = value.map(pseudo);
    else text = Object.fromEntries(I.pluralCategories(locale).map(category => [category, pseudo(value[category] ?? value.other)]));
    messages[key] = { text, src: T.sourceHash(value) };
  }
  return { meta: { locale, status: 'machine' }, messages };
}

/** A repository with the fixture library and pseudo-translated catalogs; `drop(locale, namespace, messages)` may remove words. */
function build({ drop = () => {}, extra = () => {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-locales-'));
  // Chinese only: each test adds the languages it is about, so the repository's own translations change nothing here.
  for (const dir of ['spec', 'site', 'lib', 'i18n/zh-Hans']) fs.cpSync(path.join(ROOT, dir), path.join(root, dir), { recursive: true });
  fs.cpSync(FIXTURE, root, { recursive: true });
  for (const locale of OTHERS) {
    fs.mkdirSync(path.join(root, 'i18n', locale), { recursive: true });
    for (const file of fs.readdirSync(path.join(ROOT, 'i18n', 'zh-Hans'))) {
      const catalog = pseudoCatalog(JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'zh-Hans', file), 'utf8')), locale);
      drop(locale, file.replace(/\.json$/, ''), catalog.messages);
      extra(locale, file.replace(/\.json$/, ''), catalog.messages);
      fs.writeFileSync(path.join(root, 'i18n', locale, file), JSON.stringify(catalog));
    }
  }
  const out = path.join(root, '_site');
  const result = S.buildSite(root, out);
  return { out, result, read: file => fs.readFileSync(path.join(out, file), 'utf8'), has: file => fs.existsSync(path.join(out, file)) };
}

const BROWSING = ['index.html', 'mix/index.html', 'privacy/index.html', 'guide/index.html', 'takedown/index.html', 'report/index.html', '404.html'];
const LISTED = ['/', '/mix/', '/editor/', '/editor/mix/', '/privacy/', '/guide/', '/takedown/', '/report/'];
const file = (locale, name) => (locale === 'zh-Hans' ? name : `${locale}/${name}`);

/** The page's own text: tags, scripts and what contributors or the library wrote (marked) taken out. */
function ownText(html) {
  let text = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<code>[\s\S]*?<\/code>/g, '');
  // Marked content holds no further elements of its own, so the innermost ones can go first, again and again.
  const marked = /<(\w+)\b[^>]*\s(?:translate="no"|lang="[^"]*"|data-user-content)[^>]*>[^<]*<\/\1>/g;
  for (let before = ''; before !== text;) { before = text; text = text.replace(marked, ''); }
  text = text.replace(/<p class="meta" data-user-content>[\s\S]*?<\/p>|<span class="meta" data-user-content>[\s\S]*?<\/span>/g, '');
  return text.replace(/<[^>]+>/g, ' ');
}

test('a complete language gets every page, named by every copy, with links to pages in the same language', () => {
  const { read, has, result } = build();
  assert.equal(result.skipped, undefined);
  for (const locale of ['zh-Hans', ...OTHERS]) {
    for (const name of [...BROWSING, 'editor/index.html', 'editor/mix/index.html']) assert.ok(has(file(locale, name)), file(locale, name));
  }
  assert.ok(!has('ja/submit/index.html'));
  for (const locale of OTHERS) {
    const home = read(file(locale, 'index.html'));
    assert.match(home, new RegExp(`<html lang="${locale}">`));
    assert.match(home, /data-locales="zh-Hans ja en ko"/);
    assert.equal((home.match(/rel="alternate" hreflang=/g) || []).length, 5);
    assert.match(home, new RegExp(`<link rel="canonical" href="${S.SITE_ORIGIN}/${locale}/">`));
    assert.match(home, new RegExp(`<meta property="og:locale" content="[a-z]{2}_[A-Z]{2}">`));
    assert.equal((home.match(/og:locale:alternate/g) || []).length, 3);
    assert.match(home, /data-locale-menu/);
    assert.match(home, new RegExp(`src="/i18n/site\\.${locale}\\.js\\?v=`));
    // Every link to another page of the site stays in this language; shared files and data stay at the root.
    for (const name of BROWSING) {
      const html = read(file(locale, name));
      for (const [, target] of html.matchAll(/<a [^>]*href="(\/[^"]*)"/g)) {
        if (/^\/(?:index\.json|spec\/|mix\/artists\.json|cheers\/|mix\/artists\/)/.test(target)) continue;
        if (/data-locale-choice/.test(html.slice(html.indexOf(`href="${target}"`) - 200, html.indexOf(`href="${target}"`)))) continue;
        assert.ok(target.startsWith(`/${locale}/`), `${file(locale, name)} → ${target}`);
      }
    }
  }
  const sitemap = read('sitemap.xml');
  // Song and author pages (tools/build-pages.js) come in every complete language too, each linking within it.
  const works = (sitemap.match(/<loc>[^<]*\/(?:songs|authors)\/[^<]*<\/loc>/g) || []).map(loc => decodeURIComponent(loc.slice(5 + S.SITE_ORIGIN.length, -6)));
  assert.ok(works.length > 0 && works.length % 4 === 0, String(works.length));
  for (const pathname of works.filter(p => /^\/(?:ja|en|ko)\//.test(p))) {
    const locale = pathname.split('/')[1];
    const html = read(pathname.slice(1) + 'index.html');
    assert.match(html, new RegExp(`<html lang="${locale}">`));
    for (const [, target] of html.matchAll(/<a [^>]*href="(\/[^"]*)"/g)) {
      if (/^\/(?:cheers\/|spec\/)/.test(target)) continue;
      if (/data-locale-choice/.test(html.slice(html.indexOf(`href="${target}"`) - 200, html.indexOf(`href="${target}"`)))) continue;
      assert.ok(target.startsWith(`/${locale}/`), `${pathname} → ${target}`);
    }
  }
  assert.equal((sitemap.match(/<url>/g) || []).length, LISTED.length * 4 + works.length);
  assert.doesNotMatch(sitemap, /404|submit/);
  assert.match(read('_headers'), /^\/ko\/editor\/$/m);
});

test('in English and Korean the browsing pages show no Chinese of their own (only marked content)', () => {
  const { read } = build();
  for (const locale of ['en', 'ko']) {
    for (const name of BROWSING) {
      const leaks = ownText(read(file(locale, name))).match(CJK);
      assert.equal(leaks, null, `${file(locale, name)}: ${leaks && leaks.join('')}`);
    }
  }
});

test('a missing word keeps only the pages that need it out of that language, and links fall back to Chinese', () => {
  // A word only the MIX page writes: only /ja/mix/ waits.
  const one = build({ drop: (locale, namespace, messages) => { if (locale === 'ja' && namespace === 'site') delete messages['site.mix.propose']; } });
  assert.ok(!one.has('ja/mix/index.html'));
  for (const name of ['index.html', '404.html', 'privacy/index.html', 'guide/index.html', 'takedown/index.html']) assert.ok(one.has(`ja/${name}`), name);
  assert.deepEqual(one.result.skipped, ['/ja/mix/（ja 缺少词条 site.mix.propose）']);
  assert.match(one.read('ja/index.html'), /<a href="\/mix\/">/);
  assert.match(one.read('mix/index.html'), /data-locales="zh-Hans en ko"/);
  assert.doesNotMatch(one.read('sitemap.xml'), /\/ja\/mix\//);

  // A word the home page's scripts read: every page of that bundle waits; the rules pages do not.
  const { read, has, result } = build({ drop: (locale, namespace, messages) => { if (locale === 'ja' && namespace === 'site') delete messages['site.tile.download']; } });
  for (const name of ['index.html', 'mix/index.html', '404.html']) assert.ok(!has(`ja/${name}`), name);
  for (const name of ['privacy/index.html', 'guide/index.html', 'takedown/index.html']) assert.ok(has(`ja/${name}`), name);
  assert.ok(result.skipped.some(line => line.startsWith('/ja/mix/') && line.includes('site.tile.download')));
  const guide = read('ja/guide/index.html');
  assert.match(guide, /<a class="brand" href="\/">/);
  assert.match(guide, /href="\/ja\/takedown\/"/);
  assert.match(guide, /data-locales="zh-Hans ja en ko"/);
  assert.match(read('index.html'), /data-locales="zh-Hans en ko"/);
  assert.doesNotMatch(read('index.html'), /hreflang="ja"/);
});

test('a translation that cannot be filled in costs its page in that language, never the build', () => {
  const { has, result, read } = build({ extra: (locale, namespace, messages) => {
    if (locale === 'ko' && namespace === 'site') messages['site.guide.howEditor'].text += ' {oops}';
  } });
  assert.ok(!has('ko/guide/index.html'));
  assert.ok(has('ko/index.html') && has('guide/index.html') && has('ja/guide/index.html'));
  assert.ok(result.skipped.some(line => line.startsWith('/ko/guide/') && line.includes('oops')));
  assert.doesNotMatch(read('guide/index.html'), /hreflang="ko"/);
});

test('a word only the scripts read, kept without its text or in the wrong shape, keeps its pages out', () => {
  const { has, result } = build({ extra: (locale, namespace, messages) => {
    if (namespace !== 'site') return;
    if (locale === 'en') delete messages['site.tile.chipLast'].text;
    // English plurals need "one" too.
    if (locale === 'ko') messages['site.filter.foundCheers'].text = 'x {count}';
  } });
  for (const locale of ['en', 'ko']) {
    for (const name of ['index.html', 'mix/index.html', '404.html']) assert.ok(!has(`${locale}/${name}`), `${locale}/${name}`);
    assert.ok(has(`${locale}/guide/index.html`));
  }
  assert.ok(has('ja/index.html'));
  assert.ok(result.skipped.some(line => line === '/en/（缺少 site.tile.chipLast）'));
  assert.ok(result.skipped.some(line => line === '/ko/（缺少 site.filter.foundCheers）'));
  const plural = build({ extra: (locale, namespace, messages) => { if (locale === 'en' && namespace === 'site') messages['site.tile.marks'].text = { other: '{count} marks' }; } });
  assert.ok(!plural.has('en/index.html'));
});

test('the home page’s scripts get only the words they read', () => {
  const { read } = build();
  const context = {};
  require('node:vm').runInNewContext(read('i18n/site.ja.js'), context);
  const keys = Object.keys(context.CB_MESSAGES.messages);
  assert.ok(keys.includes('site.filter.foundCheers') && keys.includes('site.tile.chipLast') && keys.includes('site.video.kind.mv'));
  assert.deepEqual(keys.filter(key => /^site\.(?:guide|takedown|privacy|home|mix)\./.test(key)), []);
});

test('rules pages in another language say they are a reference translation and link the Chinese', () => {
  const { read } = build();
  for (const name of ['guide/index.html', 'takedown/index.html', 'privacy/index.html']) {
    assert.doesNotMatch(read(name), /doc-note/);
    assert.match(read(`en/${name}`), new RegExp(`class="meta doc-note">[^<]*<a href="/${name.replace('index.html', '')}" hreflang="zh-Hans" lang="zh-Hans" data-locale-stay>`));
  }
  assert.match(read('ja/takedown/index.html'), /href="https:\/\/github\.com\/alexpsz\/cheerbook\/issues\/new\?template=takedown\.yml"/);
});

test('built-in MIX notes use current translations and mark Chinese fallback for stale or missing ones', () => {
  const library = JSON.parse(fs.readFileSync(path.join(FIXTURE, 'spec', 'mix-library.json'), 'utf8'));
  const first = library.entries.find(entry => entry.note && entry.readingNote);
  assert.ok(first, 'the fixture library has an entry with both notes');
  const translations = { ja: '合成の説明', en: 'Synthetic <note>', ko: '합성 설명' };
  const { read } = build({ extra: (locale, namespace, messages) => {
    if (namespace !== 'mix-library') return;
    messages[`mixLibrary.entry.${first.id}.note`] = { text: translations[locale], src: T.sourceHash(first.note) };
    if (locale === 'en') {
      messages[`mixLibrary.entry.${first.id}.readingNote`] = { text: 'Previous reading note', src: T.sourceHash('旧读音说明') };
    }
  } });
  for (const locale of OTHERS) {
    assert.ok(read(`${locale}/mix/index.html`).includes(`<dd>${S.escapeHTML(translations[locale])}</dd>`));
  }
  assert.ok(read('mix/index.html').includes(`<dd>${S.escapeHTML(first.note)}</dd>`));
  const mix = read('en/mix/index.html');
  assert.match(mix, /<dd>Synthetic &lt;note&gt;<\/dd>/);
  assert.doesNotMatch(mix, /Previous reading note/);
  const markedChinese = `<dd><span lang="zh-Hans">${S.escapeHTML(first.readingNote)}</span> <span class="meta">`;
  assert.ok(mix.includes(markedChinese));
  assert.ok(read('ja/mix/index.html').includes(markedChinese));
  // Names, chants and romaji are never translated; the library's credit stays as written.
  assert.match(mix, /<h3 lang="ja" translate="no">/);
  assert.match(mix, new RegExp(`<span lang="zh-Hans" translate="no">${library.credit}</span>`));
});

test('card authors link the address their file gives, and only a web address', () => {
  const site = { t: key => (key === 'common.list.separator' ? '、' : key) };
  assert.equal(S.authorsHTML(site, [{ name: 'A', url: 'javascript:alert(1)' }, { name: 'B', url: 'data:text/html,x' }, { name: 'C', url: 'https://example.com/"><x' }], []),
    '<bdi translate="no">A</bdi>、<bdi translate="no">B</bdi>、<a href="https://example.com/&quot;&gt;&lt;x" rel="noreferrer nofollow ugc"><bdi translate="no">C</bdi></a>');
  assert.equal(S.authorsHTML(site, undefined, ['D<']), '<bdi translate="no">D&lt;</bdi>');
  // Kana marks Japanese only when it is a good part of the text; Hangul marks Korean.
  assert.equal(S.contentLang('いま、月は満ちる'), ' lang="ja"');
  assert.equal(S.contentLang('整块三文鱼上传 · 大好きゼ'), '');
  assert.equal(S.contentLang('응원법'), ' lang="ko"');
  assert.equal(S.contentLang('合成之歌'), '');
  // With a page of its own (tools/build-pages.js), a card's author links there; the page carries the
  // address the file gives. Page links follow the page's language where the author page exists in it.
  assert.equal(S.authorsHTML(site, [{ name: 'E', url: 'https://example.com/e' }], [], new Map([['E', '/authors/e/']])), '<a href="/authors/e/"><bdi translate="no">E</bdi></a>');
  const { read } = build();
  const home = read('index.html');
  const author = '/authors/' + encodeURIComponent('合成作者') + '/';
  assert.ok(home.includes(`<a href="${author}"><bdi translate="no">合成作者</bdi></a>`));
  assert.match(read('authors/合成作者/index.html'), /<a href="https:\/\/example\.com\/author" rel="noreferrer ugc" translate="no">/);
  const en = read('en/index.html');
  assert.match(en, /<a href="\/en\/editor\/\?cheer=/);
  assert.ok(en.includes(`<a href="/en${author}"><bdi translate="no">合成作者</bdi></a>`));
  const song = '/songs/' + encodeURIComponent('合成组合') + '/' + encodeURIComponent('合成之歌') + '/';
  assert.ok(home.includes(`<h3><a href="${song}"><bdi translate="no">合成之歌</bdi></a></h3>`));
  assert.ok(en.includes(`<h3><a href="/en${song}"><bdi translate="no">合成之歌</bdi></a></h3>`));
});

test('a card in a language without song and author pages links the Chinese ones', () => {
  const { read } = build({ drop: (locale, namespace, messages) => { if (locale === 'ko' && namespace === 'pages') delete messages['pages.action.watch']; } });
  const ko = read('ko/index.html');
  const author = '/authors/' + encodeURIComponent('合成作者') + '/';
  assert.ok(ko.includes(`<a href="${author}"><bdi translate="no">合成作者</bdi></a>`));
  assert.ok(!ko.includes('/ko/authors/') && !ko.includes('/ko/songs/'));
  assert.ok(read('en/index.html').includes(`<a href="/en${author}">`));
});

// The language menu as the build draws it, run with the real /locale.js in a small fake document,
// so the markup of the menu itself is tested.
test('the built menu: plain links in menu order, then /locale.js shows Auto, follows the address and remembers a choice', () => {
  const vm = require('node:vm');
  const { read } = build();
  const html = read('ja/mix/index.html');
  const menuHTML = html.match(/<details class="locale-menu" data-locale-menu>[\s\S]*?<\/details>/)[0];
  const links = [...menuHTML.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].map(([, attributes, inner]) => ({
    attributes: Object.fromEntries([...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]])), inner,
  }));
  // Without the script: four plain links, each named in its own language, this page's marked current; Auto hidden.
  assert.deepEqual(links.map(link => link.attributes['data-locale-choice']), ['auto', 'zh-Hans', 'en', 'ja', 'ko']);
  assert.deepEqual(links.slice(1).map(link => link.attributes.href), ['/mix/', '/en/mix/', '/ja/mix/', '/ko/mix/']);
  assert.deepEqual(links.slice(1).map(link => link.inner), ['简体中文', 'English', '日本語', '한국어']);
  assert.deepEqual(links.filter(link => link.attributes['aria-current']).map(link => link.attributes['data-locale-choice']), ['ja']);
  assert.match(menuHTML, /<li data-locale-auto hidden>/);
  for (const link of links.slice(1)) assert.equal(link.attributes.lang, link.attributes.hreflang);
  const template = menuHTML.match(/data-template="([^"]*)"/)[1];
  assert.match(template, /\{language\}/);

  // The same menu in a fake document.
  class Element extends EventTarget {
    constructor(attributes = {}) { super(); this.attributes = { ...attributes }; this.dataset = {}; this.hidden = false; this.textContent = ''; }
    getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    removeAttribute(name) { delete this.attributes[name]; }
    closest() { return this; }
    append() {}
    remove() {}
  }
  const anchors = links.map(link => { const a = new Element(link.attributes); a.href = link.attributes.href; return a; });
  const note = new Element();
  note.dataset.template = template.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const auto = new Element();
  auto.hidden = true;
  auto.querySelector = () => note;
  const menu = new Element();
  menu.querySelectorAll = () => anchors;
  menu.querySelector = selector => (selector === '[data-locale-auto]' ? auto : null);
  const store = new Map();
  const script = html.match(/<script src="\/locale\.js[^"]*" data-locale="([^"]+)" data-locales="([^"]+)">/);
  const document = new EventTarget();
  Object.assign(document, { readyState: 'complete', currentScript: { dataset: { locale: script[1], locales: script[2] } }, body: { prepend() {} },
    createElement: () => new Element(), querySelector: selector => (selector === '[data-locale-menu]' ? menu : null) });
  const window = { navigator: { languages: ['ko-KR'] }, localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) } };
  const location = { pathname: '/ja/mix/', search: '?q=1', hash: '#builtin', replace() { throw new Error('nothing moves without a choice'); } };
  window.window = window;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'site', 'locale.js'), 'utf8'), { window, document, location });

  assert.equal(auto.hidden, false);
  assert.match(note.textContent, /한국어/);
  // The links follow the address as it is when the menu is used.
  location.hash = '#artists';
  menu.dispatchEvent(new Event('pointerdown'));
  assert.equal(anchors[2].href, '/en/mix/?q=1#artists');
  assert.equal(anchors[0].href, '/ko/mix/?q=1#artists');
  // Choosing English remembers it and lets this page's scripts stand still.
  const click = target => { const event = new Event('click', { cancelable: true }); Object.defineProperty(event, 'target', { value: target }); menu.dispatchEvent(event); return event; };
  click(anchors[2]);
  assert.equal(store.get('cheerbook.locale.v1'), 'en');
  assert.equal(window.__cbRedirecting, true);
  // This page's own language only records the choice and opens nothing.
  window.__cbRedirecting = undefined;
  const own = click(anchors[3]);
  assert.equal(own.defaultPrevented, true);
  assert.equal(store.get('cheerbook.locale.v1'), 'ja');
  assert.equal(anchors[3].getAttribute('aria-current'), 'true');
  assert.equal(anchors[2].getAttribute('aria-current'), null);
});
