import { createHash } from 'node:crypto';
import { reject } from './common.js';
import text from './zh.json' with { type: 'json' };

// Edit keys. The editor makes one random key per browser and sends
// it with every accountless submission. For a new file the Worker records only the key's hash beside
// the file's path and its pull request, in Workers KV (binding SUBMISSION_KV). A later change to that
// file that brings the same key is marked on its pull request as the original author's own. Nothing
// else changes: a change is still merged by the maintainer by hand, and a key that does not
// match is no refusal, only no mark. A lost key cannot be recovered; the editor says so.
//
// Which claim counts: anyone may submit a new file to a path that main does not have yet, so a path can
// collect claims from pull requests that were never merged. The file on main is the one whose pull
// request was merged last, so only that claim's key is the author's. A claim never makes a key count
// for a file its pull request did not add: an evicted or unknown claim only means no mark.
export const KEY_FORMAT = /^cbk1_[A-Za-z0-9_-]{43}$/;
const REPO = '/repos/alexpsz/cheerbook';
const MAX_CLAIMS = 8;
const sha256 = value => createHash('sha256').update(value).digest('hex');
export const keyHash = key => sha256('cheerbook-edit-key\0' + key);
export const recordName = path => 'edit-key:' + sha256(path);
const validClaim = claim => claim && /^[a-f\d]{64}$/.test(claim.h) && Number.isSafeInteger(claim.pr) && claim.pr > 0;

/** The key a request brings: null without one; a refusal when it is not one the editor could have made. */
export function editKeyOf(input) {
  if (input.editKey === undefined || input.editKey === null || input.editKey === '') return null;
  if (typeof input.editKey !== 'string' || !KEY_FORMAT.test(input.editKey)) reject(422, 'editKeyInvalid', text.editKeyInvalid);
  return input.editKey;
}

async function claimsFor(store, path) {
  const record = await store.get(recordName(path), 'json');
  return Array.isArray(record?.claims) ? record.claims.filter(validClaim) : [];
}

/** Whether `hash` is the key of the claim whose pull request was merged last. `call` is github.js's API helper. */
async function isAuthor(call, claims, hash) {
  if (!claims.some(claim => claim.h === hash)) return false;
  let owner = null;
  for (const claim of claims) {
    const { status, data } = await call(REPO + '/pulls/' + claim.pr, undefined, [404]);
    if (status !== 200 || data?.merged !== true || typeof data.merged_at !== 'string' || data.base?.ref !== 'main') continue;
    if (!owner || data.merged_at > owner.at) owner = { h: claim.h, at: data.merged_at };
  }
  return owner?.h === hash;
}

async function remember(store, path, hash, url) {
  const pr = Number(url.split('/').pop());
  const claims = await claimsFor(store, path);
  if (claims.some(claim => claim.pr === pr)) return;
  claims.push({ h: hash, pr, at: new Date().toISOString() });
  await store.put(recordName(path), JSON.stringify({ claims: claims.slice(-MAX_CLAIMS) }));
}

/**
 * Opens the pull request through `open(note, sub)` (github.js openPull with the note) and answers
 * { url, editKey? }. `editKey` says what became of the key: `registered` (new file), `verified` or
 * `unverified` (change), `unavailable` (no store, or it failed: the submission itself stands).
 */
export async function submitWithKey(sub, key, env, open) {
  const store = env.SUBMISSION_KV?.get && env.SUBMISSION_KV?.put ? env.SUBMISSION_KV : null;
  if (!key) return { url: await open(null) };
  const hash = keyHash(key);
  // The key's own branch (github.js): what comes back is a pull request this key opened, with this note.
  sub = { ...sub, keyHash: hash };
  if (sub.expected) {
    let verdict = 'unavailable';
    const note = async call => {
      if (!store) return null;
      try { verdict = await isAuthor(call, await claimsFor(store, sub.path), hash) ? 'verified' : 'unverified'; }
      catch {
        // A claim that cannot be checked (GitHub busy, store down) is no reason to lose the change.
        verdict = 'unavailable';
        return null;
      }
      return verdict === 'verified' ? { title: text.editTitle, lines: [text.editAuthor] } : { lines: [text.editUnverified] };
    };
    const url = await open(note, sub);
    return { url, editKey: verdict };
  }
  const url = await open(null, sub);
  if (!store) return { url, editKey: 'unavailable' };
  try { await remember(store, sub.path, hash, url); }
  catch { return { url, editKey: 'unavailable' }; }
  return { url, editKey: 'registered' };
}
