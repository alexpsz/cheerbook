'use strict';
// Every refusal of the submission Worker carries a stable code beside its Chinese `error`,
// so the page can say it in its own language; the `error` sentences themselves do not change.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { generateKeyPairSync } = require('node:crypto');

const WORKER = path.join(__dirname, '../worker');
const sources = () => fs.readdirSync(WORKER).filter(file => file.endsWith('.js')).map(file => [file, fs.readFileSync(path.join(WORKER, file), 'utf8')]);

test('each reject call names a code: a literal camelCase word, or the code of a library problem', () => {
  const codes = new Map();
  let calls = 0;
  for (const [file, source] of sources()) {
    for (const match of source.matchAll(/\breject\(([^)]*)/g)) {
      if (/function reject\(/.test(source.slice(match.index - 9, match.index + 7))) continue;
      calls++;
      const literal = /^\s*\d{3},\s*'([a-z][A-Za-z]*)',\s*\S/.exec(match[1]);
      const library = /^\s*422,\s*problem\.code,/.exec(match[1]);
      assert.ok(literal || library, `${file}: reject(${match[1].slice(0, 60)}…) 没有 code`);
      if (literal) codes.set(literal[1], (codes.get(literal[1]) || []).concat(file));
    }
  }
  assert.ok(calls >= 45, String(calls));
  // Worker codes never collide with the codes of lib/library.js problems, which are passed through as they are.
  const libraryCodes = [...fs.readFileSync(path.join(__dirname, '../lib/library.js'), 'utf8').matchAll(/(?:problem|add)\('([A-Za-z]+)[:']/g)].map(m => m[1]);
  for (const code of libraryCodes) assert.ok(!codes.has(code), code);
  // 'unavailable' is the fallback's alone (worker/index.js), never a refusal's.
  assert.ok(!codes.has('unavailable'));
});

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const env = () => ({
  TURNSTILE_SITE_KEY: 'synthetic-site', TURNSTILE_SECRET: 'synthetic-secret', GITHUB_APP_ID: '12', GITHUB_INSTALLATION_ID: '34',
  GITHUB_PRIVATE_KEY: privateKey.export({ type: 'pkcs1', format: 'pem' }),
  SUBMISSION_RATE_LIMITER: { limit: async () => ({ success: true }) },
});
const origin = 'https://cheerbook.kozueginko.com';
const chart = (overrides = {}) => ({
  format: 'liveglow-cheer', version: 1, song: { title: '合成星', artist: '合成团', duration: 66 },
  events: [{ kind: 'note', start: 9, end: 10, text: '合成' }],
  credits: { authors: [{ name: '时间轴作者' }], permission: 'original', sources: [{ kind: 'self' }] }, ...overrides,
});
const post = (payload, headers = {}) => new Request(origin + '/api/submissions', { method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: origin, 'CF-Connecting-IP': '192.0.2.1', ...headers }, body: JSON.stringify(payload) });
const challenge = async () => Response.json({ success: true, hostname: 'cheerbook.kozueginko.com', action: 'submit_chart' });
const body = (overrides = {}) => ({ chart: JSON.stringify(chart()), token: 'synthetic', nickname: '投稿昵称', rightsConfirmed: true, ...overrides });

test('responses carry { error, code }: refusals, a format issue with its details, a library problem, and the fallback', async () => {
  const { handle } = await import('../worker/index.js');
  const read = async response => ({ status: response.status, ...(await response.json()) });
  assert.deepEqual(await read(await handle(new Request(origin + '/api/nothing'), env())), { status: 404, error: '找不到此接口。', code: 'notFound' });
  assert.deepEqual(await read(await handle(post(body(), { Origin: 'https://example.com' }), env())), { status: 403, error: '请从 CheerBook 制作页投稿。', code: 'origin' });
  assert.equal((await read(await handle(post(body({ rightsConfirmed: false })), env(), challenge))).code, 'rightsNotConfirmed');
  // A format problem: the Chinese sentence as before, and the issue the page can name in its own language.
  const broken = await read(await handle(post(body({ chart: JSON.stringify(chart({ song: { title: '', artist: '合成团', duration: 66 } })) })), env(), challenge));
  assert.equal(broken.status, 422);
  assert.equal(broken.code, 'issue');
  assert.deepEqual(broken.issue, { code: 'songTitle', path: 'song.title' });
  assert.equal(broken.error, '缺少歌名。');
  // A library rule: its own code, passed through.
  const shared = await read(await handle(post(body({ chart: JSON.stringify(chart({ credits: { authors: [{ name: '时间轴作者' }], permission: 'unknown' } })) })), env(), challenge));
  assert.equal(shared.status, 422);
  assert.equal(shared.code, 'notShareable');
  // A format warning the library refuses: its sentence as before, sent as an issue the page can name.
  const derived = chart({ credits: { authors: [{ name: '时间轴作者' }], permission: 'original', sources: [{ kind: 'video', url: 'https://example.com/v' }] } });
  const warned = await read(await handle(post(body({ chart: JSON.stringify(derived) })), env(), challenge));
  assert.equal(warned.status, 422);
  assert.equal(warned.code, 'issue');
  assert.deepEqual(warned.issue, { code: 'derivedMarkedOriginal', path: 'credits.permission' });
  assert.match(warned.error, /^格式警告 derivedMarkedOriginal/);
  // Anything unforeseen: the same sentence as before, and a code.
  const failing = async () => { throw new Error('network'); };
  assert.deepEqual(await read(await handle(post(body()), env(), failing)), { status: 503, error: '投稿服务暂时不可用。草稿还在，请稍后重试。', code: 'unavailable' });
});

test('the submitter’s page language is accepted and only noted in the pull request; anything else is ignored', async () => {
  const { submission } = await import('../worker/chart.js');
  assert.equal(submission(body({ locale: 'ja' })).locale, 'ja');
  assert.equal(submission(body({ locale: 'fr' })).locale, null);
  assert.equal(submission(body({ locale: { toString: () => 'ja' } })).locale, null);
  assert.equal(submission(body()).locale, null);
});

test('a refusal’s extra fields never replace its error or code', () => {
  const index = fs.readFileSync(path.join(WORKER, 'index.js'), 'utf8');
  const replies = [...index.matchAll(/reply\(\{([^}]*error\.extra[^}]*)\}/g)].map(match => match[1].replace(/\s+/g, ' ').trim());
  assert.deepEqual(replies, ['...error.extra, error: error.message, code: error.code']);
});
