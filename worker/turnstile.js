import { reject } from './common.js';
import text from './zh.json' with { type: 'json' };

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const HOSTNAME = 'cheerbook.kozueginko.com';

/**
 * Checks a Turnstile token with Siteverify: it must be fresh, for this site, and for `action`, so a
 * token earned on one form cannot be spent on another (the editor's is `submit_chart`).
 */
export async function siteverify(token, action, env, ip, fetcher) {
  if (typeof token !== 'string' || !token || token.length > 2048) reject(403, 'challengeMissing', text.challengeMissing);
  const response = await fetcher(SITEVERIFY, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, remoteip: ip }),
  });
  if (!response.ok) reject(503, 'challengeUnavailable', text.challengeUnavailable);
  const result = await response.json();
  if (result.success !== true || result.hostname !== HOSTNAME || result.action !== action) {
    reject(403, 'challengeFailed', text.challengeFailed);
  }
}
