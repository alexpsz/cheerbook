'use strict';
// lib/mixes.js gives each problem a stable `code` and its
// `params`; the MIX form says it from its page's catalog (mixForm.problem.<code>), and in Chinese it
// reads exactly as the checks' `message`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const X = require('../lib/mixes');
const I = require('../lib/i18n');
const C = require('../tools/i18n');

const ROOT = path.join(__dirname, '..');
const zh = C.flatten(C.loadCatalogs(ROOT), 'zh-Hans', ['mix-form']);
const tZh = I.translator({ locale: 'zh-Hans', messages: zh, strict: true });
const PROBLEM = 'mixForm.problem.';

test('every problem code has the same Chinese sentence in lib/mixes.js and in i18n/zh-Hans/mix-form.json', () => {
  const inCatalog = Object.keys(zh).filter(key => key.startsWith(PROBLEM)).map(key => key.slice(PROBLEM.length)).sort();
  assert.deepEqual(inCatalog, Object.keys(X.PROBLEMS).sort());
  for (const [code, sentence] of Object.entries(X.PROBLEMS)) assert.equal(zh[PROBLEM + code], sentence, code);
  for (const position of X.POSITIONS) assert.equal(zh[X.POSITION_KEYS[position]], X.POSITION_TITLES[position], position);
});

// Files that break many rules at once, so between them every code comes up.
const library = { entries: [{ id: 'taken', name: 'タイガー', text: 'タイガー！ファイヤー！' }] };
const proposals = [
  null,
  { format: 'x', zzz: 1, id: 'Bad Id', name: '', kind: 'x', text: '{', romaji: '', bars: [0], positions: ['bogus'], note: '', readingNote: '', sources: ['x'], retrieved: '2099-01-01' },
  { format: X.PROPOSAL_FORMAT, version: 1, id: 'con', name: 'n', kind: 'mix', text: 'タイガー！ファイヤー！', romaji: 'r', bars: [4, 4], positions: [], readings: { kana: ['a'] }, sources: ['https://a.example.com', 'https://a.example.com'], retrieved: '2026-01-01' },
  { format: X.PROPOSAL_FORMAT, version: 1, id: 'taken', name: 'n', kind: 'mix', text: 'あ！い！', romaji: 'r', bars: [4, 4], positions: [], sources: ['https://a.example.com', 'https://b.example.com'], retrieved: '2026-01-01' },
  { format: X.PROPOSAL_FORMAT, version: 1, id: 'ok', name: 'n', kind: 'mix', text: '{', romaji: 'r', bars: [4, 4], positions: [], readings: 'x', sources: ['https://a.example.com', 'https://b.example.com'], retrieved: '2026-01-01' },
];
const artistMixes = [
  { format: X.ARTIST_FORMAT, version: 1, artist: '', songs: [], id: 'ok', name: 'n', kind: 'mix', text: 'あ！', bars: [4, 4], positions: [], readings: { kana: ['a', 'b'] } },
  { format: X.ARTIST_FORMAT, version: 1, artist: 'A', songs: ['x', 'X'], id: 'ok', name: 'n', kind: 'mix', text: '{', bars: [4, 4], positions: [], readings: { kana: ['a'] }, credits: 1 },
  { format: X.ARTIST_FORMAT, version: 1, artist: 'A', id: 'ok', name: 'n', kind: 'mix', text: 'タイガー！ファイヤー！', bars: [4, 4], positions: [],
    credits: { authors: [1, { name: '' }, { name: 'a', url: 'bad', q: 1 }], permission: 'original', sources: [{ kind: 'video' }, 1, { kind: 'bad', title: '', url: 'x', retrieved: 'x', w: 1 }], references: [1, { kind: 'bad', title: '', url: 'x', retrieved: 'x' }], license: 'bad', note: '' } },
  { format: X.ARTIST_FORMAT, version: 1, artist: 'A', id: 'ok', name: 'n', kind: 'mix', text: 'あ', bars: [4, 4], positions: [], credits: { authors: [], permission: 'open-license', sources: 'x', references: new Array(11).fill({}) } },
  { format: X.ARTIST_FORMAT, version: 1, artist: 'A', id: 'ok', name: 'n', kind: 'mix', text: 'あ', bars: [4, 4], positions: [], credits: { authors: [{ name: 'a' }], permission: 'nope' } },
];
const bytes = [new Uint8Array(X.MAX_BYTES + 1), new Uint8Array([0xEF, 0xBB, 0xBF, 0x7B, 0x7D]), new Uint8Array([0xFF]), new TextEncoder().encode('{"a":1,"a":2}'), new TextEncoder().encode('{"a":"\\ud800"}')];

function allProblems() {
  return [
    ...proposals.flatMap(value => X.proposalProblems(value, { file: 'mix/proposals/elsewhere.mix.json', library, today: '2026-12-03' })),
    ...artistMixes.flatMap(value => X.artistMixProblems(value, { file: 'mix/artists/other/ok.mix.json', library })),
    ...bytes.flatMap(data => X.readFile(data).problems),
  ];
}

test('each problem carries a known code and its parameters, and its Chinese message is the catalog’s sentence', () => {
  const problems = allProblems();
  const seen = new Set(problems.map(problem => problem.code));
  assert.deepEqual(Object.keys(X.PROBLEMS).filter(code => !seen.has(code)), [], 'every code comes up in these files');
  for (const problem of problems) {
    assert.ok(Object.hasOwn(X.PROBLEMS, problem.code), problem.code);
    assert.equal(typeof problem.field, 'string');
    assert.ok(problem.params !== null && typeof problem.params === 'object');
    assert.equal(problem.message, X.problemText(problem), problem.code);
    assert.equal(X.problemText(problem, tZh), problem.message, problem.code);
  }
});

test('another language says a problem from its own catalog: its separator, its position names, the contributor’s text quoted', () => {
  const messages = {
    'mixForm.list.separator': ', ',
    'mixForm.list.position': '{id} ({title})',
    'mixForm.position.intro': 'Intro', 'mixForm.position.afterMix': 'After a MIX', 'mixForm.position.interlude': 'Interlude',
    'mixForm.position.chorusLead': 'Before the chorus', 'mixForm.position.outro': 'Outro', 'mixForm.position.verse': 'While someone sings',
    'mixForm.problem.positions': 'Positions are {positions}.',
    'mixForm.problem.unknownKey': 'Unknown field {key}; allowed: {allowed}.',
    'mixForm.problem.authorName': 'Author {n}: 1–{limit} characters.',
  };
  const t = I.translator({ locale: 'en', messages, strict: true });
  const [positions] = X.proposalProblems({ ...proposals[3], positions: ['nope'] }, { library }).filter(problem => problem.code === 'positions');
  assert.equal(X.problemText(positions, t), 'Positions are intro (Intro), afterMix (After a MIX), interlude (Interlude), chorusLead (Before the chorus), outro (Outro), verse (While someone sings).');
  const [unknown] = X.proposalProblems({ ...proposals[3], '<b>{x}</b>': 1 }, { library }).filter(problem => problem.code === 'unknownKey');
  assert.equal(unknown.params.key, '<b>{x}</b>', 'parameters stay raw');
  assert.equal(X.problemText(unknown, t), `Unknown field "<b>{x}</b>"; allowed: ${X.PROPOSAL_KEYS.join(', ')}.`);
  assert.equal(unknown.message, `不认识的字段 "<b>{x}</b>"；这里只能有 ${X.PROPOSAL_KEYS.join('、')}。`);
  const [author] = X.artistMixProblems(artistMixes[2], { library }).filter(problem => problem.code === 'authorName');
  assert.deepEqual(author.params, { n: 2, limit: 64 });
  assert.equal(X.problemText(author, t), 'Author 2: 1–64 characters.');
});

test('a page template keeps a rich word’s own <code> tags and literal braces, and escapes the rest', () => {
  const t = I.translator({ messages: { 'mixForm.a': '写 <code>{{name}}</code> 与 <code>{{{{</code>、<b>x</b> & "q"' }, strict: true });
  assert.equal(C.renderTemplate('<p>{{rich:mixForm.a}}</p>', t), '<p>写 <code>{name}</code> 与 <code>{{</code>、&lt;b&gt;x&lt;/b&gt; &amp; &quot;q&quot;</p>');
});

test('the MIX form page writes no language of its own on the chant field and takes every word from the catalog', () => {
  const markup = fs.readFileSync(path.join(ROOT, 'site/editor/mix.html'), 'utf8');
  assert.doesNotMatch(markup, /id="mf-text"[^>]*\slang=/);
  assert.match(markup, /id="mf-text"[^>]*translate="no"/);
  assert.doesNotMatch(markup, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u);
  const script = fs.readFileSync(path.join(ROOT, 'site/editor/mix.js'), 'utf8');
  assert.doesNotMatch(script, /problem\.message/, 'problems are shown by code, in the page’s language');
});

test('a word that happens to read like a marker is not replaced a second time', () => {
  const t = I.translator({ messages: { 'mixForm.a': '<code>{{{{t:mixForm.b}}}}</code>', 'mixForm.b': 'B' }, strict: true });
  assert.equal(C.renderTemplate('{{rich:mixForm.a}} {{t:mixForm.b}}', t), '<code>{{t:mixForm.b}}</code> B');
});
