'use strict'; // Validate the ja/en/ko glossary and reject words it forbids in every translated catalog.
const { suite, assert, expectAll, ROOT, repoText, jsonAt, existsAt, fs, path } = require('./helpers.cjs'),
  { expandGlossary, table } = require('../tools/glossary');
const LOCALES = ['ja', 'en', 'ko'],
  POS = ['noun', 'verb', 'adjective', 'phrase', 'label'];
const CONTEXTS = ['ui', 'docs', 'content'],
  STATUSES = ['draft', 'candidates', 'reviewed'],
  CONFIDENCE = ['high', 'medium', 'low'];
const text = value => typeof value === 'string' && value.trim() !== '',
  texts = value => Array.isArray(value) && value.every(text);
/** The glossary's structural problems, one line each, empty when it is well-formed. */ function glossaryProblems(g) {
  const problems = [];
  if (!g || typeof g !== 'object') return ['术语表须是对象'];
  if (g.meta?.version !== 1) problems.push('meta.version 应为 1');
  if (!STATUSES.includes(g.meta?.status)) problems.push('meta.status 应为 draft / candidates / reviewed');
  if (g.meta?.source !== 'zh-Hans') problems.push('meta.source 应为 zh-Hans');
  if (JSON.stringify(g.meta?.locales) !== JSON.stringify(LOCALES)) problems.push('meta.locales 应为 ja、en、ko');
  for (const locale of LOCALES)
    if (!g.style?.[locale] || !Object.values(g.style[locale]).every(text))
      problems.push(`style.${locale} 须是非空文字`);
  if (!texts(g.doNotTranslate?.terms) || !texts(g.doNotTranslate?.rules))
    problems.push('doNotTranslate.terms 与 rules 须是文字列表');
  if (!Array.isArray(g.terms) || !g.terms.length) return [...problems, 'terms 须是非空列表'];
  const seen = new Set();
  for (const [i, term] of g.terms.entries()) {
    const at = `terms[${i}]${term?.id ? ' ' + term.id : ''}`;
    if (!/^[a-z][a-z0-9-]*$/.test(term?.id ?? '')) problems.push(`${at}：id 只用小写字母、数字与 -`);
    else if (seen.has(term.id)) problems.push(`${at}：id 重复`);
    seen.add(term?.id);
    if (!text(term.zh)) problems.push(`${at}：zh 须是非空文字`);
    if (term.zhAlt !== undefined && !texts(term.zhAlt)) problems.push(`${at}：zhAlt 须是文字列表`);
    if (!POS.includes(term.pos)) problems.push(`${at}：pos 应为 ${POS.join(' / ')}`);
    if (!Array.isArray(term.context) || !term.context.length || !term.context.every(c => CONTEXTS.includes(c)))
      problems.push(`${at}：context 应取自 ${CONTEXTS.join(' / ')}`);
    if (!text(term.definition)) problems.push(`${at}：definition 须是非空文字`);
    if (!STATUSES.includes(term.status)) problems.push(`${at}：status 应为 ${STATUSES.join(' / ')}`);
    if (!CONFIDENCE.includes(term.confidence)) problems.push(`${at}：confidence 应为 ${CONFIDENCE.join(' / ')}`);
    if (term.note !== undefined && !text(term.note)) problems.push(`${at}：note 须是非空文字`);
    for (const locale of LOCALES) {
      const entry = term[locale];
      if (!entry || !text(entry.term)) {
        problems.push(`${at}：缺少 ${locale}.term`);
        continue;
      }
      for (const field of ['alt', 'forbidden'])
        if (entry[field] !== undefined && (!texts(entry[field]) || !entry[field].length))
          problems.push(`${at}：${locale}.${field} 须是非空文字列表`);
      if (entry.note !== undefined && typeof entry.note !== 'string') problems.push(`${at}：${locale}.note 须是文字`);
      const allowed = [entry.term, ...(entry.alt || [])];
      for (const word of entry.forbidden || [])
        if (allowed.some(w => w === word)) problems.push(`${at}：${locale} 的「${word}」既推荐又禁用`);
    }
  }
  return problems;
}
/** Every forbidden word per locale, with the term and alt spellings that locale recommends. */ function forbiddenWords(
  g
) {
  const out = Object.fromEntries(LOCALES.map(l => [l, []]));
  for (const term of g.terms)
    for (const locale of LOCALES)
      for (const word of term[locale].forbidden || []) out[locale].push({ word, id: term.id });
  return out;
}
const recommended = (g, locale) => g.terms.flatMap(term => [term[locale].term, ...(term[locale].alt || [])]);
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function matcher(word, allowed = []) {
  // Latin word boundaries, substrings elsewhere. Case-only corrections require exact case.
  if (!/^[\x20-\x7e]+$/.test(word)) return { test: s => s.includes(word) };
  const exact = allowed.some(a => a !== word && a.toLowerCase() === word.toLowerCase());
  return new RegExp(`(?<![A-Za-z])${escape(word)}(?![A-Za-z])`, exact ? '' : 'i');
}
// Do not spell-check placeholders, code, paths, filenames or markup tags.
const prose = s =>
  s
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/[\w.-]*\/[\w./<>-]*/g, ' ')
    .replace(/<\/?[a-z][a-z0-9-]*>/g, ' ')
    .replace(/[\w<>.-]*\.json\b/g, ' ');
/** [key, string] for what a catalog shows: plain values, { text } translations, plural forms and lists. */
function shownStrings(value, key = '', out = []) {
  if (typeof value === 'string') out.push([key, value]);
  else if (Array.isArray(value)) for (const v of value) shownStrings(v, key, out);
  else if (value && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) if (k !== 'src') shownStrings(v, key || k, out);
  return out;
}
/** Lines naming each forbidden word a locale's catalogs use, with the message key. */ function forbiddenUses(
  g,
  catalogs
) {
  const words = forbiddenWords(g),
    problems = [];
  for (const [locale, files] of Object.entries(catalogs)) {
    const allowed = recommended(g, locale);
    for (const [file, json] of Object.entries(files)) {
      const strings = shownStrings(json.messages ?? json);
      for (const { word, id } of words[locale] || []) {
        const m = matcher(word, allowed);
        for (const [key, s] of strings)
          if (m.test(prose(s))) problems.push(`i18n/${locale}/${file}：${key} 用了术语表 ${id} 禁用的「${word}」`);
      }
    }
  }
  return problems;
}
const loadGlossary = () =>
  expandGlossary(jsonAt(ROOT, 'i18n', 'glossary.json'), existsAt(ROOT, table) ? repoText(table) : undefined);
suite
  .test('each translation belongs to one concept, including when a concept overrides the usual review status', () => {
    const source = {
      meta: { locales: ['ja'] },
      defaults: { pos: 'noun', status: 'draft' },
      concepts: { sample: { zh: '示例', status: 'reviewed' } },
      translations: { ja: { sample: { term: '例' } } },
    };
    const [entry] = expandGlossary(source).terms;
    expectAll.equal(entry.pos, 'noun').equal(entry.status, 'reviewed').deepEqual(entry.ja, { term: '例' });
    source.translations.ja.extra = { term: '語' };
    assert.throws(() => expandGlossary(source), /ja.*extra/);
    delete source.translations.ja;
    assert.throws(() => expandGlossary(source), /sample.*ja/);
  })
  .test('the glossary is well-formed', () => assert.deepEqual(glossaryProblems(loadGlossary()), []));
suite
  .from('the glossary covers the core concepts and keeps MIX and the brand untranslated', loadGlossary, g => {
    const ids = new Set(g.terms.map(t => t.id));
    for (const id of [
      'cheer-sheet',
      'call',
      'mix',
      'echo',
      'part',
      'tap',
      'mode-watch',
      'submit',
      'takedown',
      'correction',
      'author',
      'work',
      'mix-library',
      'problem',
      'warning',
    ])
      assert.ok(ids.has(id), id);
    for (const word of ['CheerBook', 'Liveglow', 'MIX']) assert.ok(g.doNotTranslate.terms.includes(word), word);
    const mix = g.terms.find(t => t.id === 'mix');
    for (const locale of LOCALES) assert.equal(mix[locale].term, 'MIX');
  })
  .from(
    'the structure check names what is wrong',
    () => structuredClone(loadGlossary()),
    bad => {
      bad.terms[0].ja.forbidden = [bad.terms[0].ja.term];
      bad.terms[1].id = bad.terms[0].id;
      delete bad.terms[2].ko;
      bad.terms[3].pos = 'thing';
      const problems = glossaryProblems(bad);
      assert.ok(
        problems.some(p => p.includes('既推荐又禁用')),
        problems.join('\n')
      );
      assert.ok(
        problems.some(p => p.includes('id 重复')),
        problems.join('\n')
      );
      assert.ok(
        problems.some(p => p.includes('缺少 ko.term')),
        problems.join('\n')
      );
      assert.ok(
        problems.some(p => p.includes('pos 应为')),
        problems.join('\n')
      );
    }
  )
  .from('no locale forbids a word that its own recommended terms or style contain', loadGlossary, g => {
    const problems = [];
    for (const locale of LOCALES) {
      const allowed = recommended(g, locale),
        texts = [...allowed, ...Object.values(g.style[locale])];
      for (const { word, id } of forbiddenWords(g)[locale]) {
        const m = matcher(word, allowed);
        for (const t of texts) if (m.test(prose(t))) problems.push(`${locale}：${id} 禁用的「${word}」出现在「${t}」`);
      }
    }
    assert.deepEqual(problems, []);
  })
  .from('translated catalogs do not use a word the glossary forbids', loadGlossary, g => {
    const loaded = require('../tools/i18n').loadCatalogs(ROOT),
      catalogs = {};
    for (const locale of LOCALES) {
      catalogs[locale] = Object.fromEntries(
        Object.entries(loaded[locale] || {}).map(([ns, data]) => [ns + '.json', data])
      );
      const dir = path.join(ROOT, 'i18n', locale);
      if (!fs.existsSync(dir)) continue;
      for (const file of fs
        .readdirSync(dir)
        .filter(f => f.endsWith('.json'))
        .sort())
        catalogs[locale][file] = jsonAt(dir, file);
    }
    assert.deepEqual(forbiddenUses(g, catalogs), []);
  })
  .from(
    'the forbidden-word scan names the key, ignores paths and placeholders, and keeps MIX apart from mix',
    loadGlossary,
    g => {
      const src = '0123abcd',
        problems = forbiddenUses(g, {
          ja: { 'editor.json': { meta: {}, messages: { 'editor.tap': { text: '打点を記録', src } } } },
          en: {
            'editor.json': {
              meta: {},
              messages: {
                'editor.a': { text: 'Open the MIX library', src },
                'editor.b': { text: 'A Phone Call', src },
                'editor.c': { text: 'Put it in mix/artists/ as {mix}', src },
                'editor.d': { text: 'a new mix', src },
              },
            },
          },
        });
      for (const line of [
        'i18n/ja/editor.json：editor.tap 用了术语表 tap 禁用的「打点」',
        'i18n/en/editor.json：editor.b 用了术语表 call 禁用的「phone call」',
        'i18n/en/editor.json：editor.d 用了术语表 mix 禁用的「mix」',
      ])
        assert.ok(problems.includes(line), line + '\n' + problems.join('\n'));
      assert.ok(!problems.some(p => p.includes('editor.a') || p.includes('editor.c')), problems.join('\n'));
    }
  );
