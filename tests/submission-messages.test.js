'use strict';
// What the submission service and the format check say has one Chinese source per
// sentence and a catalog entry for every code, word for word, so another language can say each one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const I = require('../lib/i18n');
const M = require('../lib/messages');
const library = require('../lib/library');
const C = require('../tools/i18n');

const ROOT = path.join(__dirname, '..');
const zh = C.flatten(C.loadCatalogs(ROOT), 'zh-Hans', ['messages']);
const say = (key, params = {}) => I.format(zh, key, params, { strict: true });
const workerKeys = () => Object.keys(zh).filter(key => key.startsWith('messages.worker.'));

// Every literal refusal in worker/: reject(<status>, '<code>', '<sentence>').
function workerSentences() {
  const found = new Map();
  for (const file of fs.readdirSync(path.join(ROOT, 'worker')).filter(name => name.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(ROOT, 'worker', file), 'utf8');
    for (const [, code, sentence] of source.matchAll(/reject\(\d{3}, '([a-zA-Z]+)', '([^']*)'/g)) {
      assert.ok(!found.has(code) || found.get(code) === sentence, `${code} 有两种说法`);
      found.set(code, sentence);
    }
  }
  return found;
}

test('each refusal of the service has its Chinese sentence in the catalog, word for word, and the fallback too', () => {
  const sentences = workerSentences();
  assert.ok(sentences.size >= 39, String(sentences.size));
  for (const [code, sentence] of sentences) assert.equal(say('messages.worker.' + code), sentence, code);
  const index = fs.readFileSync(path.join(ROOT, 'worker/index.js'), 'utf8');
  const fallback = /reply\(\{ error: '([^']+)', code: 'unavailable' \}/.exec(index);
  assert.ok(fallback);
  assert.equal(say('messages.worker.unavailable'), fallback[1]);
});

// One file per community rule checkFile can refuse, with its code and the params it must bring.
const FOLDER = 'cheers/合成团/合成星/';
const base = (overrides = {}) => ({
  format: 'liveglow-cheer', version: 1, song: { title: '合成星', artist: '合成团', duration: 66 }, events: [],
  credits: { authors: [{ name: '时间轴作者' }], permission: 'original', sources: [{ kind: 'self' }] }, ...overrides,
});
const bytes = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
const LIBRARY_CASES = [
  ['pathNotNFC', 'cheers/合成团/合成星/Café.cheer.json', base()],
  ['path', 'cheers/合成团/合成星.cheer.json', base()],
  ['fileName', FOLDER + 'CON.cheer.json', base()],
  ['bom', FOLDER + '作者.cheer.json', '﻿' + JSON.stringify(base())],
  ['videoFields', FOLDER + '作者.cheer.json', base({ videos: [{ platform: 'youtube', id: 'Synth0Video', start: 0, title: '合成' }] })],
  ['notShareable', FOLDER + '作者.cheer.json', base({ credits: { authors: [{ name: '时间轴作者' }], permission: 'unknown' } })],
  ['license', FOLDER + '作者.cheer.json', base({ credits: { authors: [{ name: '时间轴作者' }], permission: 'original', sources: [{ kind: 'self' }], license: 'MIT' } })],
  ['album', FOLDER + '作者.cheer.json', base({ song: { title: '合成星', artist: '合成团', duration: 66, album: '专'.repeat(201) } })],
  ['authors', FOLDER + '作者.cheer.json', base({ credits: { authors: Array.from({ length: 21 }, (_, i) => ({ name: '作者' + i })), permission: 'original', sources: [{ kind: 'self' }] } })],
  ['folder', 'cheers/别的团/合成星/作者.cheer.json', base()],
];

test('each community rule a submitter can meet is said from the catalog with its params, exactly as the check says it', () => {
  const seen = new Set();
  for (const [code, file, content] of LIBRARY_CASES) {
    const found = library.checkFile(file, bytes(content)).problems.filter(problem => problem.code === code);
    assert.equal(found.length, 1, `${code}: ${JSON.stringify(library.checkFile(file, bytes(content)).problems.map(p => p.code))}`);
    const [problem] = found;
    const key = M.workerKey(problem.code, problem.params);
    assert.equal(say(key, problem.params || {}), problem.message, code);
    // Params are language-free: numbers, or values written as the check quotes them.
    for (const value of Object.values(problem.params || {})) assert.ok(typeof value === 'number' || /^[a-z]+$|^".*"$/s.test(value), `${code}: ${value}`);
    seen.add(key);
  }
  // The original-but-borrowed case has its own sentence.
  const borrowed = base({ credits: { authors: [{ name: '时间轴作者' }], permission: 'original', sources: [{ kind: 'video', url: 'https://example.com/v' }] } });
  const problem = library.checkFile(FOLDER + '作者.cheer.json', bytes(borrowed)).problems.find(item => item.code === 'notShareable');
  assert.deepEqual(problem.params, { permission: '"original"', variant: 'original' });
  assert.equal(say(M.workerKey(problem.code, problem.params), problem.params), problem.message);
  seen.add('messages.worker.notShareable.original');
  // And every worker entry in the catalog is a code the service or the check can send: nothing stray.
  const sentences = workerSentences();
  for (const key of workerKeys()) {
    const code = key.slice('messages.worker.'.length);
    assert.ok(seen.has(key) || sentences.has(code) || code === 'unavailable', `词条 ${key} 没有对应的代码`);
  }
});

test('the catalog holds lib/messages.js’s sentences and places word for word, so translators start from the same Chinese', () => {
  for (const code of M.SENTENCE_CODES) {
    if (code === 'lyricOverlap') {
      for (const issuePath of ['events[0].text', 'events[0].readings.kana[0]', 'credits.note']) {
        const issue = { code, path: issuePath };
        assert.equal(say(M.sentenceKey(issue)), M.issueSentence(issue), issuePath);
      }
      continue;
    }
    if (code === 'unusableVideo') {
      for (const detail of M.UNUSABLE_DETAILS) {
        const issue = { code, path: 'videos[0]', detail };
        assert.equal(say(M.sentenceKey(issue)), M.issueSentence(issue), detail);
      }
    }
    const issue = { code, path: '', detail: '合成细节' };
    assert.equal(say(M.sentenceKey(issue), { detail: issue.detail }), M.issueSentence(issue), code);
  }
  const places = { event: 'events', member: 'members', source: 'credits.sources', reference: 'credits.references', video: 'videos', authorURL: 'credits.authors' };
  for (const kind of M.PLACE_KINDS) {
    const issue = { code: kind === 'authorURL' ? 'url' : 'note', path: `${places[kind]}[4].x` };
    assert.equal(say('messages.place.' + kind, { n: 5 }), M.issuePlace(issue), kind);
  }
  const issueKeys = Object.keys(zh).filter(key => key.startsWith('messages.issue.'));
  assert.equal(issueKeys.length, M.SENTENCE_CODES.length + 2 + M.UNUSABLE_DETAILS.length);
});

test('workerMessage: the code in the page’s language, with its params; the Chinese sentence whenever a word is missing', () => {
  const en = {
    'messages.worker.rateLimited': { text: 'Too many submissions. Try again in a minute.', src: 'x' },
    'messages.worker.folder': 'Put it under {folder}.',
    'messages.worker.notShareable': 'Permission {permission} cannot be shared.',
    'messages.worker.notShareable.original': 'Marked {permission} but uses others’ material.',
    'messages.issue.textTooLong': 'Too long: at most {detail} characters.',
    'messages.place.event': 'Cheer {n}', 'messages.place.join': '{place}: {sentence}',
  };
  const reply = (code, extra = {}) => ({ error: '中文原句。', code, ...extra });
  assert.equal(M.workerMessage(reply('rateLimited'), 'en', en), 'Too many submissions. Try again in a minute.');
  assert.equal(M.workerMessage(reply('folder', { params: { folder: '"cheers/a/b/"' } }), 'en', en), 'Put it under "cheers/a/b/".');
  assert.equal(M.workerMessage(reply('notShareable', { params: { permission: '"original"', variant: 'original' } }), 'en', en), 'Marked "original" but uses others’ material.');
  assert.equal(M.workerMessage(reply('notShareable', { params: { permission: '"unknown"' } }), 'en', en), 'Permission "unknown" cannot be shared.');
  // A format issue as the editor says it, in the page's language or in Chinese.
  const issue = reply('issue', { issue: { code: 'textTooLong', path: 'events[2].text', detail: 60 } });
  assert.equal(M.workerMessage(issue, 'en', en), 'Cheer 3: Too long: at most 60 characters.');
  assert.equal(M.workerMessage(issue), '第 3 条应援：文字太长了，最多 60 个字。');
  // The Chinese sentence: no word, a word needing a param the reply lacks, an unknown or odd code, a malformed issue.
  assert.equal(M.workerMessage(reply('fileExists'), 'en', en), '中文原句。');
  assert.equal(M.workerMessage(reply('folder'), 'en', en), '中文原句。');
  assert.equal(M.workerMessage(reply('folder', { params: { folder: { toString: () => 'x' } } }), 'en', en), '中文原句。');
  assert.equal(M.workerMessage(reply('format:songTitle'), 'en', en), '中文原句。');
  assert.equal(M.workerMessage(reply('__proto__'), 'en', en), '中文原句。');
  assert.equal(M.workerMessage(reply('issue', { issue: { code: 'notACode', path: '' } }), 'en', en), '中文原句。');
  assert.equal(M.workerMessage(reply('issue', { issue: 'textTooLong' }), 'en', en), '中文原句。');
  assert.equal(M.workerMessage(reply('rateLimited'), 'en', null), '中文原句。');
  // Nothing usable at all.
  assert.equal(M.workerMessage({ code: 'fileExists' }, 'en', en), null);
  assert.equal(M.workerMessage(null), null);
  // The Chinese page with its own catalog says exactly what the service says.
  for (const [code, sentence] of workerSentences()) assert.equal(M.workerMessage({ error: sentence, code }, 'zh-Hans', zh), sentence, code);
});

test('the challenge is asked for in the page’s language', () => {
  assert.deepEqual(I.LOCALES.map(M.challengeLanguage), ['zh-cn', 'ja', 'en', 'ko']);
  assert.equal(M.challengeLanguage('fr'), 'auto');
});

test('the service passes a community rule’s params on with its code', async () => {
  const { submission } = await import('../worker/chart.js');
  const chart = base({ song: { title: '合成星', artist: '合成团', duration: 66 } });
  const input = { chart: JSON.stringify(chart), nickname: '投稿昵称', rightsConfirmed: true, target: { path: 'cheers/别的团/合成星/作者.cheer.json', sha256: 'a'.repeat(64) } };
  assert.throws(() => submission(input), error => error.code === 'folder' && error.extra.params.folder === '"cheers/合成团/合成星/"' &&
    M.workerMessage({ error: error.message, code: error.code, ...error.extra }, 'zh-Hans', zh) === error.message);
});

test('an issue whose sentence names its detail is said only with that detail; without it, the service’s sentence', () => {
  // The list is exactly the sentences that would otherwise say "undefined".
  const needs = M.SENTENCE_CODES.filter(code => M.issueSentence({ code, path: '' }).includes('undefined'));
  assert.deepEqual([...M.DETAIL_CODES].sort(), needs.sort());
  for (const code of M.DETAIL_CODES) {
    assert.equal(M.workerMessage({ error: '中文原句。', code: 'issue', issue: { code, path: 'events[0].text' } }), '中文原句。', code);
    assert.doesNotMatch(M.workerMessage({ error: '中文原句。', code: 'issue', issue: { code, path: 'events[0].text', detail: 9 } }), /undefined|中文原句/, code);
  }
});

