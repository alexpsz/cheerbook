'use strict';
// What the submission Worker's tests share: its synthetic settings, the song they all submit, and a request to it.
const { generateKeyPairSync } = require('node:crypto');

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const origin = 'https://cheerbook.kozueginko.com';

/** The Worker's settings: synthetic keys and a rate limiter that lets everyone through, with `extra` on top. */
const env = (extra = {}) => ({
  TURNSTILE_SITE_KEY: 'synthetic-site', TURNSTILE_SECRET: 'synthetic-secret', GITHUB_APP_ID: '12', GITHUB_INSTALLATION_ID: '34',
  GITHUB_PRIVATE_KEY: privateKey.export({ type: 'pkcs1', format: 'pem' }),
  SUBMISSION_RATE_LIMITER: { limit: async () => ({ success: true }) }, ...extra,
});

/** A cheer file for the one synthetic song, without events, with `overrides` on top. */
const chart = (overrides = {}) => ({
  format: 'liveglow-cheer', version: 1, song: { title: '合成星', artist: '合成团', duration: 66 }, events: [],
  credits: { authors: [{ name: '时间轴作者' }], permission: 'original', sources: [{ kind: 'self' }] }, ...overrides,
});

/** A submission as the page posts it from the site: `payload` as JSON (a string goes as it is). */
const post = (payload, headers = {}) => new Request(origin + '/api/submissions', { method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: origin, 'CF-Connecting-IP': '192.0.2.1', ...headers },
  body: typeof payload === 'string' ? payload : JSON.stringify(payload) });

module.exports = { publicKey, origin, env, chart, post };
