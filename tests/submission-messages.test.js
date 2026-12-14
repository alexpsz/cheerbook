'use strict'; // Share the Chinese wording of issues reported by the service and format checks.
const { suite, checkEach, assert, expectAll, ROOT, repoText, scriptsAt } = require('./helpers.cjs');
const I = require('../lib/i18n'),
  M = require('../lib/messages'),
  library = require('../lib/library'),
  C = require('../tools/i18n');
const zh = C.flatten(C.loadCatalogs(ROOT), 'zh-Hans', ['messages']),
  say = (key, params = {}) => I.format(zh, key, params, { strict: true });
const workerKeys = () => Object.keys(zh).filter(key => key.startsWith('messages.worker.'));
/** Every literal refusal in worker/: reject(<status>, '<code>', '<sentence>'). */ function workerSentences() {
  const found = new Map();
  for (const file of scriptsAt(ROOT, 'worker')) {
    for (const [, code, sentence] of repoText('worker', file).matchAll(/reject\(\d{3}, '([a-zA-Z]+)', '([^']*)'/g)) {
      assert.ok(!found.has(code) || found.get(code) === sentence, `${code} 有两种说法`);
      found.set(code, sentence);
    }
  }
  return found;
}
suite.from(
  'each refusal of the service has its Chinese sentence in the catalog, word for word, and the fallback too',
  () => workerSentences(),
  sentences => {
    assert.ok(sentences.size >= 39, String(sentences.size));
    for (const [code, sentence] of sentences) assert.equal(say('messages.worker.' + code), sentence, code);
    const index = repoText('worker/index.js'),
      fallback = /reply\(\{ error: '([^']+)', code: 'unavailable' \}/.exec(index);
    assert.ok(fallback);
    assert.equal(say('messages.worker.unavailable'), fallback[1]);
  }
);

const FOLDER = 'cheers/合成团/合成星/'; // One file per community rule checkFile can refuse, with its code and the params it must bring.
const { submissionChart: base } = require('./fixtures/library.cjs');
const bytes = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)),
  FILE = FOLDER + '作者.cheer.json';
const LIBRARY_CASES = [
  ['pathNotNFC', 'cheers/合成团/合成星/Café.cheer.json', base()],
  ['path', 'cheers/合成团/合成星.cheer.json', base()],
  ['fileName', FOLDER + 'CON.cheer.json', base()],
  ['bom', FILE, '\uFEFF' + JSON.stringify(base())],
  ['videoFields', FILE, base({ videos: [{ platform: 'youtube', id: 'Synth0Video', start: 0, title: '合成' }] })],
  ['notShareable', FILE, base({ credits: { authors: base().credits.authors, permission: 'unknown' } })],
  ['license', FILE, base({ credits: { ...base().credits, license: 'MIT' } })],
  ['album', FILE, base({ song: { ...base().song, album: '专'.repeat(201) } })],
  [
    'authors',
    FILE,
    base({ credits: { ...base().credits, authors: Array.from({ length: 21 }, (_, i) => ({ name: '作者' + i })) } }),
  ],
  ['folder', 'cheers/别的团/合成星/作者.cheer.json', base()],
];
suite
  .from(
    'each community rule a submitter can meet is said from the catalog with its params, exactly as the check says it',
    () => new Set(),
    seen => {
      for (const [code, file, content] of LIBRARY_CASES) {
        const { problems } = library.checkFile(file, bytes(content)),
          found = problems.filter(problem => problem.code === code);
        assert.equal(found.length, 1, `${code}: ${JSON.stringify(problems.map(p => p.code))}`);
        const [problem] = found,
          key = M.workerKey(problem.code, problem.params);
        assert.equal(say(key, problem.params || {}), problem.message, code);
        // Params are language-free: numbers, or values written as the check quotes them.
        for (const value of Object.values(problem.params || {}))
          assert.ok(typeof value === 'number' || /^[a-z]+$|^".*"$/s.test(value), `${code}: ${value}`);
        seen.add(key);
      }
      const borrowed = base({
        credits: {
          authors: [{ name: '时间轴作者' }],
          permission: 'original',
          sources: [{ kind: 'video', url: 'https://example.com/v' }],
        },
      });
      const problem = library.checkFile(FILE, bytes(borrowed)).problems.find(item => item.code === 'notShareable');
      assert.deepEqual(
        problem.params,
        { permission: '"original"', variant: 'original' },
        'Use the message specific to a borrowed original'
      );
      assert.equal(say(M.workerKey(problem.code, problem.params), problem.params), problem.message);
      seen.add('messages.worker.notShareable.original');
      const sentences = workerSentences(); // Every catalog entry must have a corresponding worker or checker code.
      checkEach(
        workerKeys(),
        key => key.slice('messages.worker.'.length),
        (code, key) =>
          assert.ok(seen.has(key) || sentences.has(code) || code === 'unavailable', `词条 ${key} 没有对应的代码`)
      );
    }
  )
  .test(
    'the catalog holds lib/messages.js’s sentences and places word for word, so translators start from the same Chinese',
    () => {
      for (const code of M.SENTENCE_CODES) {
        if (code === 'lyricOverlap') {
          checkEach(
            ['events[0].text', 'events[0].readings.kana[0]', 'credits.note'],
            issuePath => ({ code, path: issuePath }),
            (issue, issuePath) => assert.equal(say(M.sentenceKey(issue)), M.issueSentence(issue), issuePath)
          );
          continue;
        }
        if (code === 'unusableVideo')
          checkEach(
            M.UNUSABLE_DETAILS,
            detail => ({ code, path: 'videos[0]', detail }),
            (issue, detail) => assert.equal(say(M.sentenceKey(issue)), M.issueSentence(issue), detail)
          );
        const issue = { code, path: '', detail: '合成细节' };
        assert.equal(say(M.sentenceKey(issue), { detail: issue.detail }), M.issueSentence(issue), code);
      }
      const places = {
        event: 'events',
        member: 'members',
        source: 'credits.sources',
        reference: 'credits.references',
        video: 'videos',
        authorURL: 'credits.authors',
      };
      checkEach(
        M.PLACE_KINDS,
        kind => ({ code: kind === 'authorURL' ? 'url' : 'note', path: `${places[kind]}[4].x` }),
        (issue, kind) => assert.equal(say('messages.place.' + kind, { n: 5 }), M.issuePlace(issue), kind)
      );
      assert.equal(
        Object.keys(zh).filter(key => key.startsWith('messages.issue.')).length,
        M.SENTENCE_CODES.length + 2 + M.UNUSABLE_DETAILS.length
      );
    }
  )
  .from(
    'workerMessage: the code in the page’s language, with its params; the Chinese sentence whenever a word is missing',
    () => ({
      'messages.worker.rateLimited': { text: 'Too many submissions. Try again in a minute.', src: 'x' },
      'messages.worker.folder': 'Put it under {folder}.',
      'messages.worker.notShareable': 'Permission {permission} cannot be shared.',
      'messages.worker.notShareable.original': 'Marked {permission} but uses others’ material.',
      'messages.issue.textTooLong': 'Too long: at most {detail} characters.',
      'messages.place.event': 'Cheer {n}',
      'messages.place.join': '{place}: {sentence}',
    }),
    en => {
      const reply = (code, extra = {}) => ({ error: '中文原句。', code, ...extra });
      assert.equal(M.workerMessage(reply('rateLimited'), 'en', en), 'Too many submissions. Try again in a minute.');
      assert.equal(
        M.workerMessage(reply('folder', { params: { folder: '"cheers/a/b/"' } }), 'en', en),
        'Put it under "cheers/a/b/".'
      );
      assert.equal(
        M.workerMessage(reply('notShareable', { params: { permission: '"original"', variant: 'original' } }), 'en', en),
        'Marked "original" but uses others’ material.'
      );
      assert.equal(
        M.workerMessage(reply('notShareable', { params: { permission: '"unknown"' } }), 'en', en),
        'Permission "unknown" cannot be shared.'
      );
      const issue = reply('issue', { issue: { code: 'textTooLong', path: 'events[2].text', detail: 60 } });
      assert.equal(
        M.workerMessage(issue, 'en', en),
        'Cheer 3: Too long: at most 60 characters.',
        'Use the editor’s language or Chinese fallback'
      );
      assert.equal(M.workerMessage(issue), '第 3 条应援：文字太长了，最多 60 个字。');
      assert.equal(
        M.workerMessage(reply('fileExists'), 'en', en),
        '中文原句。',
        'Use source text when the localized reply cannot be filled'
      );
      assert.equal(M.workerMessage(reply('folder'), 'en', en), '中文原句。');
      assert.equal(
        M.workerMessage(reply('folder', { params: { folder: { toString: () => 'x' } } }), 'en', en),
        '中文原句。'
      );
      expectAll
        .equal(M.workerMessage(reply('format:songTitle'), 'en', en), '中文原句。')
        .equal(M.workerMessage(reply('__proto__'), 'en', en), '中文原句。');
      assert.equal(M.workerMessage(reply('issue', { issue: { code: 'notACode', path: '' } }), 'en', en), '中文原句。');
      assert.equal(M.workerMessage(reply('issue', { issue: 'textTooLong' }), 'en', en), '中文原句。');
      assert.equal(M.workerMessage(reply('rateLimited'), 'en', null), '中文原句。');
      expectAll
        .equal(M.workerMessage({ code: 'fileExists' }, 'en', en), null, 'Return no message for an unusable reply')
        .equal(M.workerMessage(null), null);
      // The Chinese page with its own catalog says exactly what the service says.
      for (const [code, sentence] of workerSentences())
        assert.equal(M.workerMessage({ error: sentence, code }, 'zh-Hans', zh), sentence, code);
    }
  )
  .test('the challenge is asked for in the page’s language', () => {
    expectAll
      .deepEqual(I.LOCALES.map(M.challengeLanguage), ['zh-cn', 'ja', 'en', 'ko'])
      .equal(M.challengeLanguage('fr'), 'auto');
  })
  .from(
    'the service passes a community rule’s params on with its code',
    () => import('../worker/chart.js'),
    async ({ submission }) => {
      const input = {
        chart: JSON.stringify(base()),
        nickname: '投稿昵称',
        rightsConfirmed: true,
        target: { path: 'cheers/别的团/合成星/作者.cheer.json', sha256: 'a'.repeat(64) },
      };
      assert.throws(
        () => submission(input),
        error =>
          error.code === 'folder' &&
          error.extra.params.folder === '"cheers/合成团/合成星/"' &&
          M.workerMessage({ error: error.message, code: error.code, ...error.extra }, 'zh-Hans', zh) === error.message
      );
    }
  )
  .test(
    'an issue whose sentence names its detail is said only with that detail; without it, the service’s sentence',
    () => {
      const needs = M.SENTENCE_CODES.filter(code => M.issueSentence({ code, path: '' }).includes('undefined'));
      assert.deepEqual(
        [...M.DETAIL_CODES].sort(),
        needs.sort(),
        'Identify exactly the messages that would otherwise contain “undefined”'
      );
      for (const code of M.DETAIL_CODES) {
        assert.equal(
          M.workerMessage({ error: '中文原句。', code: 'issue', issue: { code, path: 'events[0].text' } }),
          '中文原句。',
          code
        );
        assert.doesNotMatch(
          M.workerMessage({ error: '中文原句。', code: 'issue', issue: { code, path: 'events[0].text', detail: 9 } }),
          /undefined|中文原句/,
          code
        );
      }
    }
  );
