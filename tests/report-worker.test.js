'use strict';
// Takedown requests and corrections without an account (worker/reports.js): Turnstile, then the
// submission App opens an issue. Synthetic paths and text only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, verify } = require('node:crypto');

const worker = import('../worker/index.js');
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs1', format: 'pem' });
const origin = 'https://cheerbook.kozueginko.com';
const env = (extra = {}) => ({
  TURNSTILE_SITE_KEY: 'synthetic-site', TURNSTILE_SECRET: 'synthetic-secret', GITHUB_APP_ID: '12',
  GITHUB_INSTALLATION_ID: '34', GITHUB_PRIVATE_KEY: pem,
  SUBMISSION_RATE_LIMITER: { limit: async input => ({ success: input.key === 'report:192.0.2.1' }) }, ...extra,
});
const valid = () => ({
  kind: 'takedown', files: 'cheers/合成团/合成星/投稿昵称.cheer.json\nhttps://example.com/other',
  relation: 'sourceAuthor', reason: '这份转自我的 call 表。\n\n原表：https://example.com/table', contact: '@Synthetic',
  privateContact: true, confirmed: true, token: 'synthetic', locale: 'ja',
});
const request = (payload, headers = {}, method = 'POST') => new Request(origin + '/api/submissions/report', {
  method, headers: { 'Content-Type': 'application/json', Origin: origin, 'CF-Connecting-IP': '192.0.2.1', ...headers },
  body: method === 'POST' ? (typeof payload === 'string' ? payload : JSON.stringify(payload)) : undefined,
});
const resp = (data = {}, status = 200) => Response.json(data, { status });

function upstream({ challenge, token = 201, create = [201] } = {}) {
  const state = { calls: [], issues: [], tokenBodies: [] };
  async function fetcher(address, init = {}) {
    const url = new URL(address);
    state.calls.push(url.hostname + url.pathname);
    assert.equal(init.redirect, 'manual');
    if (url.hostname === 'challenges.cloudflare.com') {
      assert.equal(init.body.get('remoteip'), '192.0.2.1');
      return resp(challenge || { success: true, hostname: 'cheerbook.kozueginko.com', action: 'report_issue' });
    }
    assert.equal(url.origin, 'https://api.github.com');
    const body = JSON.parse(init.body);
    if (url.pathname === '/app/installations/34/access_tokens') {
      const [header, payload, signature] = init.headers.Authorization.slice(7).split('.');
      assert.ok(verify('RSA-SHA256', Buffer.from(header + '.' + payload), publicKey, Buffer.from(signature, 'base64url')));
      state.tokenBodies.push(body);
      return token === 201 ? resp({ token: 'temporary' }, 201) : resp({ message: 'synthetic refusal' }, token);
    }
    assert.equal(url.pathname, '/repos/alexpsz/cheerbook/issues');
    assert.equal(init.headers.Authorization, 'Bearer temporary');
    state.issues.push(body);
    const status = create[Math.min(state.issues.length - 1, create.length - 1)];
    return status === 201 ? resp({ number: 9 }, 201) : resp({ message: 'synthetic refusal' }, status);
  }
  return { state, fetcher };
}

test('a valid request opens one issue with an issues-only token, the words kept inert', async () => {
  const { handle } = await worker;
  const u = upstream();
  const response = await handle(request(valid()), env(), u.fetcher);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { url: 'https://github.com/alexpsz/cheerbook/issues/9' });
  assert.deepEqual(u.state.tokenBodies, [{ repositories: ['cheerbook'], permissions: { issues: 'write' } }]);
  const [issue] = u.state.issues;
  assert.equal(issue.title, '下架请求（免账号）');
  assert.deepEqual(issue.labels, ['takedown']);
  // Every line the person wrote is indented code: no link, mention, image or HTML is rendered.
  for (const line of ['cheers/合成团/合成星/投稿昵称.cheer.json', 'https://example.com/other', '这份转自我的 call 表。', '原表：https://example.com/table', 'https://x.com/Synthetic']) {
    assert.ok(issue.body.split('\n').includes('    ' + line), line);
  }
  assert.match(issue.body, /文件所依据的 call 表/);
  assert.match(issue.body, /希望私下沟通/);
  assert.match(issue.body, /页面语言：ja/);
  assert.match(issue.body, /7 天内处理/);
});

test('a correction gets its own title and label; markup, mentions and hidden characters stay inert', async () => {
  const { handle } = await worker;
  const u = upstream();
  const payload = { ...valid(), kind: 'erratum', relation: 'reader', contact: '', privateContact: false,
    reason: '@someone <img src=x> ```\n# 标题‮反转​' };
  assert.equal((await handle(request(payload), env(), u.fetcher)).status, 201);
  const [issue] = u.state.issues;
  assert.equal(issue.title, '勘误（免账号）');
  assert.deepEqual(issue.labels, ['erratum']);
  const lines = issue.body.split('\n');
  assert.ok(lines.includes('    @someone <img src=x> ```'));
  assert.ok(lines.includes('    # 标题反转'), 'bidi and zero-width characters are removed');
  assert.doesNotMatch(issue.body, /公开联系方式/);
  assert.doesNotMatch(issue.body, /私下沟通/);
});

test('each field is checked before the challenge, each refusal with its code', async () => {
  const { handle } = await worker;
  const cases = [
    [{ kind: 'delete' }, 'reportKind'], [{ files: '' }, 'reportFiles'], [{ files: ' \n \n' }, 'reportFiles'],
    [{ files: Array.from({ length: 21 }, (_, i) => 'cheers/a/b/' + i).join('\n') }, 'reportFiles'],
    [{ files: 'x'.repeat(2001) }, 'reportFiles'], [{ files: ['cheers/a'] }, 'reportFiles'],
    [{ relation: 'reader' }, 'reportRelation'], [{ kind: 'erratum', relation: 'rightsHolder' }, 'reportRelation'],
    [{ reason: '   ' }, 'reportReason'], [{ reason: 'x'.repeat(4001) }, 'reportReason'],
    [{ contact: 'test@example.com' }, 'reportContact'], [{ contact: 'http://example.com' }, 'reportContact'],
    [{ confirmed: false }, 'reportConfirm'],
  ];
  for (const [fields, code] of cases) {
    const u = upstream();
    const response = await handle(request({ ...valid(), ...fields }), env(), u.fetcher);
    assert.equal(response.status, 422, code);
    const json = await response.json();
    assert.equal(json.code, code);
    assert.equal(typeof json.error, 'string');
    assert.deepEqual(u.state.calls, [], 'nothing leaves the Worker');
  }
});

test('the challenge must be for this form; method, origin, type, size, rate and setup fail closed', async () => {
  const { handle } = await worker;
  for (const challenge of [{ success: false }, { success: true, hostname: 'cheerbook.kozueginko.com', action: 'submit_chart' },
    { success: true, hostname: 'example.com', action: 'report_issue' }]) {
    const u = upstream({ challenge });
    const response = await handle(request(valid()), env(), u.fetcher);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'challengeFailed');
    assert.equal(u.state.issues.length, 0);
  }
  const code = async (r, e = env()) => { const res = await handle(r, e, upstream().fetcher); return [res.status, (await res.json()).code]; };
  assert.deepEqual(await code(request({ ...valid(), token: '' })), [403, 'challengeMissing']);
  assert.deepEqual(await code(request(valid(), {}, 'GET')), [405, 'method']);
  assert.deepEqual(await code(request(valid(), { Origin: 'https://example.com' })), [403, 'origin']);
  assert.deepEqual(await code(request(valid(), { 'Content-Type': 'text/plain' })), [415, 'contentType']);
  assert.deepEqual(await code(request(valid(), { 'CF-Connecting-IP': '192.0.2.2' })), [429, 'rateLimited']);
  assert.deepEqual(await code(request('x'.repeat(33 * 1024))), [413, 'bodyTooLarge']);
  assert.deepEqual(await code(request('{')), [400, 'invalidJSON']);
  assert.deepEqual(await code(request('[]')), [400, 'invalidBody']);
  assert.deepEqual(await code(request(valid()), {}), [503, 'notConfigured']);
});

test('without the Issues permission the page is told so by code, and other GitHub refusals are named', async () => {
  const { handle } = await worker;
  const outcome = async options => {
    const u = upstream(options);
    const res = await handle(request(valid()), env(), u.fetcher);
    return [res.status, (await res.json()).code, u.state.issues.length];
  };
  assert.deepEqual(await outcome({ token: 422 }), [503, 'issuesPermissionMissing', 0]);
  assert.deepEqual(await outcome({ token: 403 }), [503, 'issuesPermissionMissing', 0]);
  assert.deepEqual(await outcome({ token: 500 }), [502, 'githubFailed', 0]);
  assert.deepEqual(await outcome({ create: [403] }), [503, 'issuesPermissionMissing', 1]);
  assert.deepEqual(await outcome({ create: [410] }), [503, 'issuesDisabled', 1]);
  assert.deepEqual(await outcome({ create: [500] }), [502, 'githubFailed', 1]);
  // GitHub's secondary rate limit is also a 403: a busy GitHub, not a missing permission.
  const busy = upstream({ create: [403] });
  const inner = busy.fetcher;
  const fetcher = async (address, init) => {
    const response = await inner(address, init);
    if (response.status !== 403) return response;
    return new Response(await response.text(), { status: 403, headers: { 'retry-after': '60' } });
  };
  const slowed = await handle(request(valid()), env(), fetcher);
  assert.deepEqual([slowed.status, (await slowed.json()).code], [502, 'githubFailed']);
  // A label GitHub will not set does not lose the request.
  const u = upstream({ create: [422, 201] });
  assert.equal((await handle(request(valid()), env(), u.fetcher)).status, 201);
  assert.deepEqual(u.state.issues[1].labels, undefined);
});

test('a repeated request gets the same issue while the store remembers it', async () => {
  const { handle } = await worker;
  const map = new Map();
  const kv = { get: async name => map.get(name) ?? null, put: async (name, value, options) => { assert.equal(options.expirationTtl, 86400); map.set(name, value); } };
  const u = upstream();
  const first = await handle(request(valid()), env({ SUBMISSION_KV: kv }), u.fetcher);
  const again = await handle(request(valid()), env({ SUBMISSION_KV: kv }), u.fetcher);
  assert.equal(first.status, 201);
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { url: 'https://github.com/alexpsz/cheerbook/issues/9' });
  assert.equal(u.state.issues.length, 1);
  assert.ok(![...map.values()].some(value => value.includes('call 表')), 'only the issue address is kept');
});

test('the submission routes are unchanged beside the new one', async () => {
  const { handle } = await worker;
  const res = await handle(new Request(origin + '/api/submissions/reports', { method: 'POST' }), env());
  assert.equal(res.status, 404);
});
