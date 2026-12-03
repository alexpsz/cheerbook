import { createHash, sign } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { boundedText, reject, SubmissionError } from './common.js';
import { siteverify } from './turnstile.js';
import text from './zh.json' with { type: 'json' };

// Takedown requests and corrections without a GitHub account, beside the GitHub issue form.
// After a Turnstile check (action `report_issue`) the submission App opens the issue. That needs
// the App's Issues permission (Read and write); without it GitHub refuses the token, and the page is told
// `issuesPermissionMissing`, so it can point to the issue form instead.
// What the person wrote goes into the issue as indented code: GitHub shows it as written, with no link,
// image, mention or HTML. The title is fixed, so nothing they wrote is in a notification's subject.
export const REPORT_ROUTE = '/api/submissions/report';
const ORIGIN = 'https://cheerbook.kozueginko.com';
const API = 'https://api.github.com';
const REPO = '/repos/alexpsz/cheerbook';
const ACTION = 'report_issue';
const KINDS = ['takedown', 'erratum'];
// Who may ask (docs/takedown.md). A correction may also come from someone who only uses the file.
export const RELATIONS = {
  takedown: ['rightsHolder', 'sourceAuthor', 'videoRightsHolder', 'submitter', 'other'],
  erratum: ['submitter', 'sourceAuthor', 'reader', 'other'],
};
const LABELS = { takedown: 'takedown', erratum: 'erratum' };
const LOCALES = ['zh-Hans', 'ja', 'en', 'ko'];
// A repeated request (a retry after a lost answer) gets the same issue for a day, when the store is bound. Two
// identical requests at the same moment can still open two issues; the maintainer closes the duplicate.
const REPEAT_SECONDS = 24 * 60 * 60;
const reply = (body, status = 200) => Response.json(body, {
  status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});

function configured(env) {
  return !!(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET && env.GITHUB_PRIVATE_KEY &&
    /^\d+$/.test(env.GITHUB_APP_ID) && /^\d+$/.test(env.GITHUB_INSTALLATION_ID) && env.SUBMISSION_RATE_LIMITER?.limit);
}

// Line breaks stay; every other control, format or separator character that could hide or reorder text goes.
const clean = value => value.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[^\P{C}\n]|[\p{Zl}\p{Zp}]/gu, '').trim();
const length = value => [...value].length;

function publicContact(contact) {
  if (contact === undefined || contact === null || contact === '') return null;
  if (typeof contact !== 'string' || contact.length > 300 || /[\p{C}\s]/u.test(contact)) reject(422, 'reportContact', text.reportContact);
  if (/^@[A-Za-z0-9_]{1,15}$/.test(contact)) return 'https://x.com/' + contact.slice(1);
  let url;
  try { url = new URL(contact); } catch { /* handled below */ }
  if (!url || url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) reject(422, 'reportContact', text.reportContact);
  return url.href;
}

/** The checked request: { kind, files, relation, reason, contact, private, locale }. */
export function report(input) {
  const kind = input.kind;
  if (!KINDS.includes(kind)) reject(422, 'reportKind', text.reportKind);
  if (typeof input.files !== 'string') reject(422, 'reportFiles', text.reportFiles);
  const files = clean(input.files).split('\n').map(line => line.trim()).filter(Boolean);
  if (!files.length || files.length > 20 || length(files.join('\n')) > 2000) reject(422, 'reportFiles', text.reportFiles);
  if (!RELATIONS[kind].includes(input.relation)) reject(422, 'reportRelation', text.reportRelation);
  const reason = typeof input.reason === 'string' ? clean(input.reason) : '';
  if (!reason || length(reason) > 4000) reject(422, 'reportReason', text.reportReason);
  const contact = publicContact(input.contact);
  if (input.confirmed !== true) reject(422, 'reportConfirm', text.reportConfirm);
  return {
    kind, files, relation: input.relation, reason, contact, private: input.privateContact === true,
    locale: LOCALES.includes(input.locale) ? input.locale : null,
  };
}

const block = lines => lines.map(line => '    ' + line);
/** The issue GitHub gets: { title, body, labels }. The maintainer reads Chinese; the person's words stay as written. */
export function issueOf(request) {
  const words = text.issue;
  const body = [
    words.intro, '', request.kind === 'takedown' ? words.takedownRule : words.erratumRule,
    '', '### ' + words.files, '', ...block(request.files),
    '', '### ' + words.relation, '', words.relations[request.relation],
    '', '### ' + words.reason, '', ...block(request.reason.split('\n')),
    ...(request.contact ? ['', '### ' + words.contact, '', ...block([request.contact])] : []),
    ...(request.private ? ['', words.private] : []),
    ...(request.locale ? ['', words.locale + request.locale] : []),
    '', words.follow,
  ].join('\n');
  return { title: request.kind === 'takedown' ? words.takedownTitle : words.erratumTitle, body, labels: [LABELS[request.kind]] };
}

// GitHub also answers 403 for its secondary rate limits; those are a busy GitHub, not a missing permission.
const limited = response => response.headers.get('retry-after') !== null || response.headers.get('x-ratelimit-remaining') === '0';
async function api(fetcher, token, path, body) {
  return fetcher(API + path, {
    method: body === undefined ? 'GET' : 'POST', redirect: 'manual', signal: AbortSignal.timeout(12000),
    headers: {
      Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
      'User-Agent': 'CheerBook-Submissions', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const b64url = value => Buffer.from(JSON.stringify(value)).toString('base64url');
// A token for issues only. GitHub answers 422 when the installation was not granted what is asked for.
async function issueToken(env, fetcher) {
  const now = Math.floor(Date.now() / 1000);
  const payload = b64url({ alg: 'RS256', typ: 'JWT' }) + '.' + b64url({ iss: env.GITHUB_APP_ID, iat: now - 60, exp: now + 480 });
  const jwt = payload + '.' + sign('RSA-SHA256', Buffer.from(payload), env.GITHUB_PRIVATE_KEY).toString('base64url');
  const response = await api(fetcher, jwt, '/app/installations/' + env.GITHUB_INSTALLATION_ID + '/access_tokens', {
    repositories: ['cheerbook'], permissions: { issues: 'write' },
  });
  if (response.status === 403 && limited(response)) reject(502, 'githubFailed', text.githubFailed);
  if (response.status === 422 || response.status === 403) reject(503, 'issuesPermissionMissing', text.issuesPermissionMissing);
  if (!response.ok) reject(502, 'githubFailed', text.githubFailed);
  const data = await response.json();
  if (typeof data?.token !== 'string' || !data.token) reject(503, 'appNotReady', text.appNotReady);
  return data.token;
}

const issueURL = number => 'https://github.com/alexpsz/cheerbook/issues/' + number;
async function openIssue(issue, env, fetcher) {
  const token = await issueToken(env, fetcher);
  let response = await api(fetcher, token, REPO + '/issues', issue);
  // A label GitHub will not set (removed, or not allowed) must not lose the request: try once without.
  if (response.status === 422) response = await api(fetcher, token, REPO + '/issues', { title: issue.title, body: issue.body });
  if (response.status === 403 && limited(response)) reject(502, 'githubFailed', text.githubFailed);
  if (response.status === 403) reject(503, 'issuesPermissionMissing', text.issuesPermissionMissing);
  if (response.status === 410) reject(503, 'issuesDisabled', text.issuesDisabled);
  if (response.status !== 201) reject(502, 'githubFailed', text.githubFailed);
  const data = await response.json();
  if (!Number.isSafeInteger(data?.number) || data.number < 1) reject(502, 'githubFailed', text.githubFailed);
  return issueURL(data.number);
}

export async function handleReport(request, env, fetcher = fetch) {
  try {
    if (request.method !== 'POST') reject(405, 'method', text.method);
    if (!configured(env)) reject(503, 'notConfigured', text.notConfigured);
    if (request.headers.get('origin') !== ORIGIN) reject(403, 'origin', text.origin);
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') reject(415, 'contentType', text.contentType);
    const ip = request.headers.get('CF-Connecting-IP');
    if (!ip) reject(403, 'clientAddress', text.clientAddress);
    // Its own count, beside the submissions' (same limiter, another key).
    const limited = await env.SUBMISSION_RATE_LIMITER.limit({ key: 'report:' + ip });
    if (limited?.success !== true) reject(429, 'rateLimited', text.rateLimited);
    let input;
    try { input = JSON.parse(await boundedText(request, 32 * 1024)); }
    catch (error) {
      if (error instanceof SubmissionError) throw error;
      reject(400, 'invalidJSON', text.invalidJSON);
    }
    if (!input || Array.isArray(input) || typeof input !== 'object') reject(400, 'invalidBody', text.invalidBody);
    const checked = report(input);
    await siteverify(input.token, ACTION, env, ip, fetcher);
    const issue = issueOf(checked);
    const store = env.SUBMISSION_KV?.get && env.SUBMISSION_KV?.put ? env.SUBMISSION_KV : null;
    const repeat = 'report:' + createHash('sha256').update(JSON.stringify([issue.title, issue.body])).digest('hex');
    if (store) {
      const known = await store.get(repeat).catch(() => null);
      if (typeof known === 'string' && /^https:\/\/github\.com\/alexpsz\/cheerbook\/issues\/[1-9]\d*$/.test(known)) return reply({ url: known }, 200);
    }
    const url = await openIssue(issue, env, fetcher);
    if (store) await store.put(repeat, url, { expirationTtl: REPEAT_SECONDS }).catch(() => {});
    return reply({ url }, 201);
  } catch (error) {
    // Nothing the person wrote, no token, address or key enters logs.
    return error instanceof SubmissionError ? reply({ ...error.extra, error: error.message, code: error.code }, error.status) :
      reply({ error: text.unavailable, code: 'unavailable' }, 503);
  }
}
