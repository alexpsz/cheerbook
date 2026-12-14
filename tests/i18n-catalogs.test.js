'use strict'; // Every other language is in step with the Chinese catalogs and built-in MIX notes.
const { suite, assert, expectAll, ROOT, SNAPSHOT, tempDirectory, writeFile } = require('./helpers.cjs'),
  C = require('../tools/i18n'),
  CSV = require('../tools/translation-table');
const test = require('node:test');
const MIX_ENTRIES = require('./fixtures/snapshot/spec/mix-library.json').entries;
const meta = locale => ({ locale, status: locale === 'zh-Hans' ? 'reviewed' : 'machine' });
const file = (locale, messages) => ({ meta: meta(locale), messages }),
  translated = (zh, text) => ({ text, src: C.sourceHash(zh) });
function translationProblems(zh, english) {
  const messages = Object.fromEntries(Object.entries(english).map(([key, text]) => [key, translated(zh[key], text)]));
  return C.checkCatalogs({ 'zh-Hans': { site: file('zh-Hans', zh) }, en: { site: file('en', messages) } }).problems;
}
suite
  .test(
    'a translation sheet keeps literal text, missing cells, plural forms, list order and each language’s revision',
    () => {
      const heading = [
        ['key', 'form', 'zh-Hans', 'en', 'en.src'],
        ['', 'status', 'reviewed', 'partial', ''],
      ];
      const multiline = '引号 "、逗号,\r\n下一行';
      const rows = [
        ...heading,
        ['site.a', '', multiline, '\\\\e', 'sha256:b'],
        ['site.count', 'one', '', 'one', 'sha256:1e000005'],
        ['site.count', 'other', '多', 'many', ''],
        ['site.content.list', '1', '乙', '', ''],
        ['site.content.list', '0', '甲', 'first', 'sha256:old'],
        ['site.empty', '', '\\e', '', ''],
      ];
      const sheet = CSV.formatRows(rows);
      expectAll.deepEqual(CSV.readRows(sheet), rows).equal(CSV.formatRows([['join', ' · ']]), 'join," · "\n');
      const expanded = C.expandTable(CSV.readTable('\uFEFF' + sheet), 'site');
      const chinese = {
        'site.a': multiline,
        'site.count': { other: '多' },
        'site.content.list': ['甲', '乙'],
        'site.empty': '',
      };
      assert.deepEqual(expanded['zh-Hans'], file('zh-Hans', chinese));
      assert.deepEqual(expanded.en, {
        meta: { locale: 'en', status: 'partial' },
        messages: {
          'site.a': { text: '\\e', src: 'b' },
          'site.count': { text: { one: 'one', other: 'many' }, src: '1e000005' },
          'site.content.list': { text: ['first'], src: 'old' },
        },
      });
      const header = CSV.formatRows(heading);
      assert.throws(() => C.parseCatalog('site.csv', header + 'site.a,,"open,word'), /site\.csv.*引号/);
      assert.throws(() => CSV.readTable(sheet + 'site.a,,重填,,\n'), /site\.a.*重复/);
      assert.throws(() => CSV.readTable(header + 'site.a,1,第二,,\n'), /site\.a.*下标/);
    }
  )
  .test('each language keeps its own revision, so one can lag behind another, and a language may lack a word', () => {
    const sheet = CSV.formatRows([
      ['key', 'form', 'zh-Hans', 'en', 'ja', 'en.src', 'ja.src'],
      ['', 'status', 'reviewed', 'machine', 'machine', '', ''],
      ['site.label', '', '新', 'New', '旧', 'sha256:' + C.sourceHash('新'), 'sha256:' + C.sourceHash('旧')],
      ['site.extra', '', '待翻译', '', '', '', ''],
    ]);
    const expanded = C.expandTable(CSV.readTable(sheet), 'site');
    assert.deepEqual(expanded.en, file('en', { 'site.label': translated('新', 'New') }));
    assert.deepEqual(expanded.ja, file('ja', { 'site.label': translated('旧', '旧') }));
    const catalogs = Object.fromEntries(
      Object.entries(expanded).map(([locale, catalog]) => [locale, { site: catalog }])
    );
    assert.deepEqual(C.checkCatalogs(catalogs).problems, [
      'i18n/translations/site.csv (en)：缺少 site.extra',
      'i18n/translations/site.csv (ja)：site.label 的中文原文已改，译文需要更新：照现在的中文改好译文，再把 ja.src 改为 sha256:' +
        C.sourceHash('新'),
      'i18n/translations/site.csv (ja)：缺少 site.extra',
    ]);
  })
  .test('the repository’s catalogs are aligned, and every key is used and every used key defined', () => {
    const { problems } = C.checkCatalogs(C.loadCatalogs(ROOT), { used: C.usedKeys(ROOT) });
    assert.deepEqual(problems, []);
  })
  .test('the check names missing, extra, stale, empty and malformed translations', () => {
    const zh = {
      'site.a': '找到 {count} 份',
      'site.b': '看<link>指南</link>',
      'site.c': { other: '{count} 条' },
      'site.content.tips': ['一', '二'],
    };
    const catalogs = {
      'zh-Hans': { site: file('zh-Hans', zh) },
      en: {
        site: file('en', {
          'site.a': translated(zh['site.a'], 'Found {n}'),
          'site.b': translated('旧的', 'See the guide'),
          'site.c': translated(zh['site.c'], { other: '{count} items' }),
          'site.content.tips': translated(zh['site.content.tips'], []),
          'site.extra': translated('x', 'x'),
        }),
      },
      ja: {
        site: {
          meta: { locale: 'ja', status: 'done' },
          messages: {
            'site.a': '見つかった',
            'site.b': translated(zh['site.b'], ''),
            'site.c': translated(zh['site.c'], { other: '{count|을} 件' }),
            'site.content.tips': translated(zh['site.content.tips'], ['ケチャ']),
          },
        },
      },
      ko: {},
    };
    const { problems } = C.checkCatalogs(catalogs);
    const expect = [
      'i18n/en/site.json：site.a 的占位与中文不同（中文 count，这里 n）',
      'i18n/en/site.json：site.b 的中文原文已改，译文需要更新：照现在的中文改好译文，再把 src 改为 ' +
        C.sourceHash(zh['site.b']),
      'i18n/en/site.json：site.b 的标签与中文不同',
      'i18n/en/site.json：site.c 复数类别应为 one/other，现为 other',
      'i18n/en/site.json：site.content.tips 列表须是非空文字',
      'i18n/en/site.json：site.extra 在中文里没有',
      'i18n/ja/site.json：meta.status 应为 machine / partial / reviewed',
      'i18n/ja/site.json：site.a 须写成 { text, src }',
      'i18n/ja/site.json：site.b 是空串',
      'i18n/ja/site.json：site.b 的标签与中文不同',
      'i18n/ja/site.json：site.c 只有韩文可以用助词标记',
      'i18n/ko/site.json：缺少这个文件',
    ];
    for (const line of expect) assert.ok(problems.includes(line), line + '\n' + problems.join('\n'));
    assert.equal(problems.length, expect.length, problems.join('\n'));
  })
  .from(
    'Korean may use particle markers; keys keep their file’s prefix; Chinese has no particles or empty strings',
    () => ({ 'editor.pick': '选了 {name}' }),
    zh => {
      const ok = C.checkCatalogs({
        'zh-Hans': { editor: file('zh-Hans', zh) },
        ko: { editor: file('ko', { 'editor.pick': translated(zh['editor.pick'], '{name|을} 골랐어요') }) },
      });
      assert.deepEqual(ok.problems, []);
      const bad = C.checkCatalogs({
        'zh-Hans': {
          editor: file('zh-Hans', {
            'site.wrong': 'x',
            'editor.empty': ' ',
            'editor.josa': '{a|을}',
            'editor.list': ['x'],
          }),
        },
      });
      assert.deepEqual(bad.problems, [
        'i18n/zh-Hans/editor.json：键 site.wrong 须以 editor. 开头，只用字母、数字、点、- 与 _',
        'i18n/zh-Hans/editor.json：editor.empty 是空串',
        'i18n/zh-Hans/editor.json：editor.josa 只有韩文可以用助词标记',
        'i18n/zh-Hans/editor.json：editor.list 只有 .content. 下的键可以是列表',
      ]);
    }
  )
  .test(
    'keys used but not defined, and defined but unused (outside the registered dynamic prefixes), are problems',
    () => {
      const catalogs = {
        'zh-Hans': {
          messages: file('zh-Hans', { 'messages.used': 'a', 'messages.idle': 'b', 'messages.issue.tooLong': 'c' }),
        },
      };
      const { problems } = C.checkCatalogs(catalogs, { used: new Set(['messages.used', 'messages.ghost']) });
      assert.deepEqual(problems, [
        '代码用了没有定义的词条 messages.ghost',
        '词条 messages.idle 没有被使用（动态拼出的前缀请登记在 tools/i18n.js DYNAMIC_PREFIXES）',
      ]);
    }
  );
const mixCatalogs = messages =>
  Object.fromEntries(
    Object.entries(messages).map(([locale, words]) => [locale, { 'mix-library': file(locale, words) }])
  );
const mixCheck = (messages, options) => C.checkCatalogs(mixCatalogs(messages), { root: SNAPSHOT, ...options });
const report = ({ problems = [], warnings = [] } = {}) => ({ problems, warnings });
suite
  .from(
    'MIX note translations and keys used in code are checked against the built-in library',
    () => MIX_ENTRIES,
    ([first, second]) => {
      const note = `mixLibrary.entry.${first.id}.note`,
        readingNote = `mixLibrary.entry.${first.id}.readingNote`,
        missingNote = `mixLibrary.entry.${second.id}.note`;
      const messages = {
        [note]: translated(first.note, '説明'),
        [readingNote]: translated(first.readingNote, '読み方'),
      };
      const check = used => mixCheck({ 'zh-Hans': {}, ja: messages }, { used });
      assert.deepEqual(check(new Set([note])), report());
      messages[missingNote] = translated('说明', '説明');
      const unknown = 'mixLibrary.entry.missing.note';
      messages[unknown] = translated('说明', '説明');
      assert.deepEqual(check(new Set([unknown])), {
        problems: [
          `i18n/ja/mix-library.json：${missingNote} 在中文里没有`,
          `i18n/ja/mix-library.json：${unknown} 在中文里没有`,
          `代码用了没有定义的词条 ${unknown}`,
        ],
        warnings: [],
      });
    }
  )
  .from(
    'a changed Chinese MIX note only warns for a translation of its previous wording',
    () => MIX_ENTRIES,
    ([entry]) => {
      const note = `mixLibrary.entry.${entry.id}.note`;
      const ja = {
        [note]: translated('旧说明', '以前の説明'),
        [`mixLibrary.entry.${entry.id}.readingNote`]: translated(entry.readingNote, '読み方'),
      };
      const warnings = [
        `i18n/ja/mix-library.json：${note} 的中文原文已改，译文需要更新：照现在的中文改好译文，再把 src 改为 ${C.sourceHash(entry.note)}`,
      ];
      assert.deepEqual(mixCheck({ 'zh-Hans': {}, ja }), report({ warnings }));
    }
  )
  .from(
    'the Chinese MIX catalog rejects messages copied from the library',
    () => MIX_ENTRIES,
    ([entry]) => {
      const zh = { [`mixLibrary.entry.${entry.id}.note`]: entry.note };
      const problems = ['i18n/zh-Hans/mix-library.json：请保持 messages 为空，中文说明写在 spec/mix-library.json'];
      assert.deepEqual(mixCheck({ 'zh-Hans': zh }), report({ problems }));
    }
  )
  .from(
    'a missing MIX note translation only warns',
    () => MIX_ENTRIES,
    ([entry]) => {
      const ja = { [`mixLibrary.entry.${entry.id}.note`]: translated(entry.note, '説明') };
      const warnings = [`i18n/ja/mix-library.json：缺少 mixLibrary.entry.${entry.id}.readingNote`];
      assert.deepEqual(mixCheck({ 'zh-Hans': {}, ja }), report({ warnings }));
    }
  )
  .from(
    'catalogs without a Chinese MIX messages object do not load the built-in library',
    () => ({ root: __dirname }),
    options => {
      assert.deepEqual(C.checkCatalogs({ 'zh-Hans': {} }, options), report());
      const problems = ['i18n/zh-Hans/mix-library.json：须有 meta 与 messages'];
      assert.deepEqual(mixCheck({ 'zh-Hans': [] }, options), report({ problems }));
    }
  )
  .test('page templates take escaped words; run-time bundles hold only their namespaces', () => {
    const t = key => ({ 'editor.a': '<分享> & "投稿"' })[key];
    assert.equal(
      C.renderTemplate('<b title="{{t:editor.a}}">{{t:editor.a}}</b>{name}', t),
      '<b title="&lt;分享&gt; &amp; &quot;投稿&quot;">&lt;分享&gt; &amp; &quot;投稿&quot;</b>{name}'
    );
    const catalogs = {
      'zh-Hans': {
        common: file('zh-Hans', { 'common.x': '一' }),
        editor: file('zh-Hans', { 'editor.y': '二' }),
        site: file('zh-Hans', { 'site.z': '三' }),
      },
    };
    const script = C.bundleScript(catalogs, 'editor', 'zh-Hans'),
      context = {};
    require('node:vm').runInNewContext(script, context);
    assert.deepEqual(JSON.parse(JSON.stringify(context.CB_MESSAGES)), {
      locale: 'zh-Hans',
      messages: { 'common.x': '一', 'editor.y': '二' },
    });
    assert.ok(Object.isFrozen(context.CB_MESSAGES));
  })
  .test(
    'a translation’s tags must open and close in order: reversed or crossed tags are refused, reordered ones are fine',
    () => {
      const zh = { 'site.two': '看<link>指南</link>和<b>说明</b>', 'site.one': '看<link>指南</link>' };
      const check = (one, two) => translationProblems(zh, { 'site.one': one, 'site.two': two });
      assert.deepEqual(
        check('See the <link>guide</link>', 'Read <b>the notes</b> and <link>the guide</link>'),
        [],
        'Allow reordered paired tags'
      );
      assert.deepEqual(check('See </link>the guide<link>', 'See <link>the guide <b>and</link> notes</b>'), [
        'i18n/en/site.json：site.one 的标签与中文不同',
        'i18n/en/site.json：site.two 的标签与中文不同',
      ]);
      const literal = { 'site.br': '第一行</b>' };
      assert.deepEqual(
        translationProblems(literal, { 'site.br': 'First line</b>' }),
        [],
        'Preserve literal unmatched tags in translations of the Chinese text'
      );
    }
  )
  .test('a translation may not nest a tag inside itself: the page would show one link and a literal </link>', () => {
    const zh = { 'site.pair': '看<link>指南</link>或<link>规则</link>' },
      check = text => translationProblems(zh, { 'site.pair': text });
    assert.deepEqual(check('See <link>the guide</link> or <link>the rules</link>'), [], 'Accept two adjacent links');
    assert.deepEqual(check('See <link>the guide or <link>the rules</link></link>'), [
      'i18n/en/site.json：site.pair 的标签与中文不同',
    ]);
    const parts = require('../lib/i18n').rich('See <link>the guide or <link>the rules</link></link>', ['link']);
    assert.equal(
      parts.filter(part => part.tag === 'link').length,
      1,
      'Nested markup must produce only one active link'
    );
  });

// Each translated language records the Chinese revision it was reviewed against; one revision never vouches for another language.
const TABLE = 'i18n/translations/site.csv';
const BEFORE = '分享 / 投稿';
const AFTER = '分享 / 提交';
const COUNT = { other: '{count} 份' };
const revision = chinese => 'sha256:' + C.sourceHash(chinese);

/** A small table: the Chinese of site.share and the Chinese each language was reviewed against. */
function sheet({ zh = BEFORE, en = BEFORE, ja = BEFORE, ko = BEFORE, english = 'Share / submit' } = {}) {
  return CSV.formatRows([
    ['key', 'form', 'zh-Hans', 'en', 'ja', 'ko', 'en.src', 'ja.src', 'ko.src'],
    ['', 'status', 'reviewed', 'machine', 'machine', 'machine', '', '', ''],
    ['site.share', '', zh, english, '共有 / 投稿', '공유 / 제출', revision(en), revision(ja), revision(ko)],
    ['site.count', 'one', '', '{count} guide', '', '', revision(COUNT), revision(COUNT), revision(COUNT)],
    ['site.count', 'other', COUNT.other, '{count} guides', '{count} 件', '응원법 {count}개', '', '', ''],
  ]);
}

function repository(t, text) {
  const root = tempDirectory('cheerbook-revisions-', t);
  writeFile(root, TABLE, text);
  return root;
}

const problems = (t, text) => C.checkCatalogs(C.loadCatalogs(repository(t, text))).problems;
const stale = locale =>
  `${TABLE} (${locale})：site.share 的中文原文已改，译文需要更新：照现在的中文改好译文，再把 ${locale}.src 改为 ${revision(AFTER)}`;

test('a table whose every language was reviewed against the current Chinese passes', t => {
  assert.deepEqual(problems(t, sheet()), []);
});

test('changing the Chinese and updating only English reports Japanese and Korean once each', t => {
  const text = sheet({ zh: AFTER, en: AFTER, english: 'Share / send' });
  assert.deepEqual(problems(t, text), [stale('ja'), stale('ko')]);
});

test('once every language is reviewed against the new Chinese, the table passes again', t => {
  assert.deepEqual(problems(t, sheet({ zh: AFTER, en: AFTER, ja: AFTER, ko: AFTER })), []);
});

test('every translation carries exactly one revision of its own, and only translations carry one', () => {
  const rows = CSV.readRows(sheet());
  const edit = (row, column, value) => {
    const copy = rows.map(cells => [...cells]);
    copy[row][rows[0].indexOf(column)] = value;
    return CSV.formatRows(copy);
  };
  assert.throws(() => CSV.readTable(edit(2, 'ja.src', '')), /site\.share 的 ja 有译文.*ja\.src/);
  assert.throws(() => CSV.readTable(edit(2, 'ja', '')), /site\.share 的 ja 没有译文.*ja\.src 留空/);
  assert.throws(() => CSV.readTable(edit(4, 'ko.src', revision(COUNT))), /site\.count 的 ko\.src 重复/);
  assert.throws(() => CSV.readTable(edit(2, 'en.src', '1E+5')), /site\.share 的 en\.src 须以 sha256: 开头/);
  assert.throws(
    () => CSV.readTable(edit(0, 'ko.src', 'zh-Hans.src')),
    /表头须写成 key,form,zh-Hans,en,ja,ko,en\.src,ja\.src,ko\.src/
  );
  assert.throws(() => CSV.readTable(edit(1, 'ja.src', 'machine')), /第二行.*版本栏留空/);
});
