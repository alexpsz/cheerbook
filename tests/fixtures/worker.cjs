'use strict'; // Synthetic submission settings, requests and repository responses.
const { generateKeyPairSync } = require('node:crypto'),
  { submissionChart: chart } = require('./library.cjs');
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 }),
  origin = 'https://cheerbook.kozueginko.com';
/** The Worker's settings: synthetic keys and a rate limiter that lets everyone through, with `extra` on top. */
const env = (extra = {}) => ({
  TURNSTILE_SITE_KEY: 'synthetic-site',
  TURNSTILE_SECRET: 'synthetic-secret',
  GITHUB_APP_ID: '12',
  GITHUB_INSTALLATION_ID: '34',
  GITHUB_PRIVATE_KEY: privateKey.export({ type: 'pkcs1', format: 'pem' }),
  SUBMISSION_RATE_LIMITER: { limit: async () => ({ success: true }) },
  ...extra,
});
/** A submission as the page posts it from the site: `payload` as JSON (a string goes as it is). */
const post = (payload, headers = {}) =>
  new Request(origin + '/api/submissions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, 'CF-Connecting-IP': '192.0.2.1', ...headers },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
const resp = (data = {}, status = 200) => Response.json(data, { status });
const sha = n => String(n).repeat(40).slice(0, 40),
  verified = { success: true, hostname: 'cheerbook.kozueginko.com', action: 'submit_chart' };
const repo = '/repos/alexpsz/cheerbook',
  token = '/app/installations/34/access_tokens';
const file = original =>
  original
    ? resp({ type: 'file', encoding: 'base64', content: Buffer.from(original).toString('base64') })
    : resp({}, 404);
/** Give each submission its own branch. Keep the commit when opening the pull request is interrupted. */
function repository({ original, first = 42, interrupt } = {}, commitId = () => sha(4)) {
  const refs = new Map(),
    commits = new Map([[sha(1), { tree: { sha: sha(2) } }]]),
    prs = new Map();
  const state = {
    base: sha(1),
    refs,
    prs,
    commits,
    get pr() {
      return [...prs.values()].at(-1) ?? null;
    },
  };
  function reply(route, body, url) {
    // Match concurrent edit-key submissions by head.
    if (route === '/branches/main') return resp({ commit: { sha: state.base, commit: { tree: { sha: sha(2) } } } });
    if (route.startsWith('/contents/')) return file(original);
    if (route === '/git/trees') return resp({ sha: sha(3) }, 201);
    if (route === '/git/commits' && body) {
      const id = commitId(body);
      state.committed = body;
      if (!commits.has(id)) commits.set(id, { tree: { sha: body.tree }, parents: body.parents.map(sha => ({ sha })) });
      return resp({ sha: id }, 201);
    }
    if (route === '/git/refs') {
      if (refs.has(body.ref)) return resp({}, 422);
      refs.set(body.ref, body.sha);
      return resp({}, 201);
    }
    if (route.startsWith('/git/ref/heads/submission/'))
      return resp({ object: { sha: refs.get('refs/' + route.slice('/git/ref/'.length)) } });
    if (route === '/compare/' + sha(1) + '...' + sha(5)) return resp({ merge_base_commit: { sha: sha(1) } });
    const commit = route.startsWith('/git/commits/') && commits.get(route.slice('/git/commits/'.length));
    if (commit) return resp(commit);
    if (route !== '/pulls') return null;
    if (!body) {
      const match = url ? prs.get(url.searchParams.get('head').split(':')[1]) : state.pr;
      return resp(match ? [match] : []);
    }
    if (interrupt) {
      interrupt = false;
      return resp({}, 502);
    }
    const pr = {
      ...body,
      head: { ref: body.head, repo: { full_name: 'alexpsz/cheerbook' } },
      base: { ref: body.base },
      number: first + prs.size,
    };
    prs.set(body.head, pr);
    return resp(pr, 201);
  }
  return { state, reply };
}
module.exports = { publicKey, origin, env, chart, post, resp, sha, verified, repo, token, repository };
