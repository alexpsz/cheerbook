'use strict'; // Verify each MIX issue code and its parameters against localized form messages.
const { suite, assert, expectAll, ROOT, repoText } = require('./helpers.cjs');
const X = require('../lib/mixes'),
  I = require('../lib/i18n'),
  C = require('../tools/i18n');
const zh = C.flatten(C.loadCatalogs(ROOT), 'zh-Hans', ['mix-form']),
  tZh = I.translator({ locale: 'zh-Hans', messages: zh, strict: true });
const PROBLEM = 'mixForm.problem.';
suite.test('every problem code has the same Chinese sentence in lib/mixes.js and in i18n/zh-Hans/mix-form.json', () => {
  const inCatalog = Object.keys(zh)
    .filter(key => key.startsWith(PROBLEM))
    .map(key => key.slice(PROBLEM.length))
    .sort();
  assert.deepEqual(inCatalog, Object.keys(X.PROBLEMS).sort());
  for (const [code, sentence] of Object.entries(X.PROBLEMS)) assert.equal(zh[PROBLEM + code], sentence, code);
  for (const position of X.POSITIONS)
    assert.equal(zh[X.POSITION_KEYS[position]], X.POSITION_TITLES[position], position);
});
const library = { entries: [{ id: 'taken', name: 'タイガー', text: 'タイガー！ファイヤー！' }] }; // Use overlapping failures to cover every code.
const sourceA = 'https://a.example.com',
  sourceB = 'https://b.example.com';
const proposal = (id, text, extra = {}, second = sourceB) => ({
  format: X.PROPOSAL_FORMAT,
  version: 1,
  id,
  name: 'n',
  kind: 'mix',
  text,
  romaji: 'r',
  bars: [4, 4],
  positions: [],
  ...extra,
  sources: [sourceA, second],
  retrieved: '2026-01-01',
});
const artistMix = (text, extra, scope = { artist: 'A' }) => ({
  format: X.ARTIST_FORMAT,
  version: 1,
  ...scope,
  id: 'ok',
  name: 'n',
  kind: 'mix',
  text,
  bars: [4, 4],
  positions: [],
  ...extra,
});
const proposals = [
  null,
  {
    format: 'x',
    zzz: 1,
    id: 'Bad Id',
    name: '',
    kind: 'x',
    text: '{',
    romaji: '',
    bars: [0],
    positions: ['bogus'],
    note: '',
    readingNote: '',
    sources: ['x'],
    retrieved: '2099-01-01',
  },
  proposal('con', 'タイガー！ファイヤー！', { readings: { kana: ['a'] } }, sourceA),
  proposal('taken', 'あ！い！'),
  proposal('ok', '{', { readings: 'x' }),
];
const artistMixes = [
  artistMix('あ！', { readings: { kana: ['a', 'b'] } }, { artist: '', songs: [] }),
  artistMix('{', { readings: { kana: ['a'] }, credits: 1 }, { artist: 'A', songs: ['x', 'X'] }),
  artistMix('タイガー！ファイヤー！', {
    credits: {
      authors: [1, { name: '' }, { name: 'a', url: 'bad', q: 1 }],
      permission: 'original',
      sources: [{ kind: 'video' }, 1, { kind: 'bad', title: '', url: 'x', retrieved: 'x', w: 1 }],
      references: [1, { kind: 'bad', title: '', url: 'x', retrieved: 'x' }],
      license: 'bad',
      note: '',
    },
  }),
  artistMix('あ', {
    credits: { authors: [], permission: 'open-license', sources: 'x', references: new Array(11).fill({}) },
  }),
  artistMix('あ', { credits: { authors: [{ name: 'a' }], permission: 'nope' } }),
];
const bytes = [
  new Uint8Array(X.MAX_BYTES + 1),
  new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d]),
  new Uint8Array([0xff]),
  new TextEncoder().encode('{"a":1,"a":2}'),
  new TextEncoder().encode('{"a":"\\ud800"}'),
];
const allProblems = () => [
  ...proposals.flatMap(value =>
    X.proposalProblems(value, { file: 'mix/proposals/elsewhere.mix.json', library, today: '2026-12-03' })
  ),
  ...artistMixes.flatMap(value => X.artistMixProblems(value, { file: 'mix/artists/other/ok.mix.json', library })),
  ...bytes.flatMap(data => X.readFile(data).problems),
];
suite
  .from(
    'each problem carries a known code and its parameters, and its Chinese message is the catalog’s sentence',
    () => allProblems(),
    problems => {
      const seen = new Set(problems.map(problem => problem.code));
      assert.deepEqual(
        Object.keys(X.PROBLEMS).filter(code => !seen.has(code)),
        [],
        'every code comes up in these files'
      );
      for (const problem of problems) {
        assert.ok(Object.hasOwn(X.PROBLEMS, problem.code), problem.code);
        expectAll
          .equal(typeof problem.field, 'string')
          .ok(problem.params !== null && typeof problem.params === 'object');
        expectAll
          .equal(problem.message, X.problemText(problem), problem.code)
          .equal(X.problemText(problem, tZh), problem.message, problem.code);
      }
    }
  )
  .from(
    'another language says a problem from its own catalog: its separator, its position names, the contributor’s text quoted',
    () => ({
      'mixForm.list.separator': ', ',
      'mixForm.list.position': '{id} ({title})',
      'mixForm.position.intro': 'Intro',
      'mixForm.position.afterMix': 'After a MIX',
      'mixForm.position.interlude': 'Interlude',
      'mixForm.position.chorusLead': 'Before the chorus',
      'mixForm.position.outro': 'Outro',
      'mixForm.position.verse': 'While someone sings',
      'mixForm.problem.positions': 'Positions are {positions}.',
      'mixForm.problem.unknownKey': 'Unknown field {key}; allowed: {allowed}.',
      'mixForm.problem.authorName': 'Author {n}: 1–{limit} characters.',
    }),
    messages => {
      const t = I.translator({ locale: 'en', messages, strict: true });
      const [positions] = X.proposalProblems({ ...proposals[3], positions: ['nope'] }, { library }).filter(
        problem => problem.code === 'positions'
      );
      assert.equal(
        X.problemText(positions, t),
        'Positions are intro (Intro), afterMix (After a MIX), interlude (Interlude), chorusLead (Before the chorus), outro (Outro), verse (While someone sings).'
      );
      const [unknown] = X.proposalProblems({ ...proposals[3], '<b>{x}</b>': 1 }, { library }).filter(
        problem => problem.code === 'unknownKey'
      );
      assert.equal(unknown.params.key, '<b>{x}</b>', 'parameters stay raw');
      assert.equal(X.problemText(unknown, t), `Unknown field "<b>{x}</b>"; allowed: ${X.PROPOSAL_KEYS.join(', ')}.`);
      assert.equal(unknown.message, `不认识的字段 "<b>{x}</b>"；这里只能有 ${X.PROPOSAL_KEYS.join('、')}。`);
      const [author] = X.artistMixProblems(artistMixes[2], { library }).filter(
        problem => problem.code === 'authorName'
      );
      expectAll
        .deepEqual(author.params, { n: 2, limit: 64 })
        .equal(X.problemText(author, t), 'Author 2: 1–64 characters.');
    }
  )
  .test('a page template keeps a rich word’s own <code> tags and literal braces, and escapes the rest', () => {
    const t = I.translator({
      messages: { 'mixForm.a': '写 <code>{{name}}</code> 与 <code>{{{{</code>、<b>x</b> & "q"' },
      strict: true,
    });
    assert.equal(
      C.renderTemplate('<p>{{rich:mixForm.a}}</p>', t),
      '<p>写 <code>{name}</code> 与 <code>{{</code>、&lt;b&gt;x&lt;/b&gt; &amp; &quot;q&quot;</p>'
    );
  })
  .test(
    'the MIX form page writes no language of its own on the chant field and takes every word from the catalog',
    () => {
      const markup = require('../tools/editor-markup').expandEditorMarkup(repoText('site/editor/mix.html'));
      expectAll.doesNotMatch(markup, /id="mf-text"[^>]*\slang=/).match(markup, /id="mf-text"[^>]*translate="no"/);
      assert.doesNotMatch(markup, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u);
      assert.doesNotMatch(
        repoText('site/editor/mix.js'),
        /problem\.message/,
        'problems are shown by code, in the page’s language'
      );
    }
  )
  .test('a word that happens to read like a marker is not replaced a second time', () => {
    const t = I.translator({
      messages: { 'mixForm.a': '<code>{{{{t:mixForm.b}}}}</code>', 'mixForm.b': 'B' },
      strict: true,
    });
    assert.equal(C.renderTemplate('{{rich:mixForm.a}} {{t:mixForm.b}}', t), '<code>{{t:mixForm.b}}</code> B');
  });
