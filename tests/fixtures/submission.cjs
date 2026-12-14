'use strict'; // Both submission pages use a fresh service for each session under test.
const accepted = body => ({ ok: true, json: async () => structuredClone(body) }),
  refused = body => ({ ok: false, json: async () => structuredClone(body) });
const success = accepted({ url: 'https://github.com/alexpsz/cheerbook/pull/17' }),
  rateLimited = refused({ error: '投稿次数过多，请一分钟后再试。', code: 'rateLimited' });
function service({ configured = true, indexes, replies = [] }) {
  const requests = [];
  async function fetch(url, options) {
    requests.push({ url, options });
    if (indexes && url === '/index.json') return indexes.shift() ?? { ok: false };
    if (url.endsWith('/config')) return { ok: configured, json: async () => ({ siteKey: 'test-only' }) };
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return reply;
  }
  return { requests, fetch };
}
module.exports = { service, success, rateLimited, accepted, refused };
