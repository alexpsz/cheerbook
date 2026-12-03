import { createHash } from 'node:crypto';
import { reject } from './common.js';
import text from './zh.json' with { type: 'json' };

// Edit keys. The editor makes one random key per browser and sends it with every accountless
// submission. For a new file the Worker records only the key's hash, under the
// file's path and the number of the pull request that submission opened, in Workers KV (binding
// SUBMISSION_KV): one record per pull request, written once and never changed, so no record can push out
// or overwrite another. A later change to that file that brings the same key is marked on its pull request
// as the original author's own. Nothing else changes: a change is still merged by the maintainer by hand,
// and a key that does not match is no refusal, only no mark. A lost key cannot be recovered.
//
// Whose key counts: the file on main is matched to the pull request that added it, from main's own history
// (the latest commit that added the path, and the pull request merged into main that holds it), read at the
// parent of the submission commit. If a retry recovers an older branch, the main revision used to check
// the original file must still identify the same adding pull request. Only its recorded key counts.
// A file added by hand, added again after a takedown by someone without a key, moved in by a rename,
// or whose history cannot be read, gets no mark.
export const KEY_FORMAT = /^cbk1_[A-Za-z0-9_-]{43}$/;
const REPO = '/repos/alexpsz/cheerbook';
// How many of the path's newest commits are read to find the one that added it; past that, no mark.
const HISTORY = 20;
const VERDICTS = ['verified', 'unverified', 'unavailable'];
// What a retry answers when the pull request exists but what it was told cannot be read back.
const UNKNOWN = 'unknown';
const hex = /^[a-f\d]{40}$/;
const sha256 = value => createHash('sha256').update(value).digest('hex');
export const keyHash = key => sha256('cheerbook-edit-key\0' + key);
/** The record of the key a new file's pull request `pr` brought, for `path`. */
export const recordName = (path, pr) => 'edit-key:' + sha256(path) + ':' + pr;
/** What a change's pull request `pr` was told about its key when it was opened. */
export const verdictName = pr => 'edit-verdict:' + pr;
const prNumber = url => Number(url.split('/').pop());

/** The key a request brings: null without one; a refusal when it is not one the editor could have made. */
export function editKeyOf(input) {
  if (input.editKey === undefined || input.editKey === null || input.editKey === '') return null;
  if (typeof input.editKey !== 'string' || !KEY_FORMAT.test(input.editKey)) reject(422, 'editKeyInvalid', text.editKeyInvalid);
  return input.editKey;
}

/**
 * The number of the pull request, merged into main, that added the file at `path` as of main's commit `head`;
 * null when that cannot be told. `call` is github.js's API helper (it throws on a GitHub error; the caller catches).
 */
export async function originPull(call, path, head) {
  if (!hex.test(head)) return null;
  const { data: commits } = await call(REPO + '/commits?sha=' + head + '&per_page=' + HISTORY + '&path=' + encodeURIComponent(path));
  if (!Array.isArray(commits)) return null;
  for (const entry of commits) {
    if (!hex.test(entry?.sha)) return null;
    const { data: commit } = await call(REPO + '/commits/' + entry.sha);
    const file = Array.isArray(commit?.files) ? commit.files.find(item => item?.filename === path) : null;
    if (!file) return null;
    if (file.status === 'modified' || file.status === 'changed') continue;
    if (file.status !== 'added') return null;
    const { data: pulls } = await call(REPO + '/commits/' + entry.sha + '/pulls');
    const merged = Array.isArray(pulls) ? pulls.filter(pr => Number.isSafeInteger(pr?.number) && pr.number > 0 &&
      pr.base?.ref === 'main' && typeof pr.merged_at === 'string' && pr.merged_at) : [];
    return new Set(merged.map(pr => pr.number)).size === 1 ? merged[0].number : null;
  }
  return null;
}

async function isAuthor(call, store, path, hash, branchParent, mainHead) {
  const pr = await originPull(call, path, branchParent);
  if (pr === null) return false;
  const record = await store.get(recordName(path, pr), 'json');
  if (record?.h !== hash) return false;
  return branchParent === mainHead || await originPull(call, path, mainHead) === pr;
}

/**
 * Opens the pull request through `open(note, sub)` (github.js openPull) and answers { url, editKey? }.
 * `editKey` says what became of the key: `registered` (new file), `verified` or `unverified` (change),
 * `unavailable` (no store, or it or GitHub failed, or a record for that pull request already holds another
 * key: the submission itself stands). A retry that finds the pull request already open answers what that pull
 * request was told when it was opened, or `unknown` when that cannot be read back.
 */
export async function submitWithKey(sub, key, env, open) {
  const store = env.SUBMISSION_KV?.get && env.SUBMISSION_KV?.put ? env.SUBMISSION_KV : null;
  if (!key) return { url: await open(null) };
  const hash = keyHash(key);
  // The key's own branch (github.js): what comes back is a pull request this key opened.
  sub = { ...sub, keyHash: hash };
  if (sub.expected) {
    let verdict = 'unavailable', created = false;
    const note = async (call, branchParent, mainHead) => {
      if (!store) return null;
      // A key that cannot be checked (GitHub busy, store down) is no reason to lose the change.
      try { verdict = await isAuthor(call, store, sub.path, hash, branchParent, mainHead) ? 'verified' : 'unverified'; }
      catch { verdict = 'unavailable'; return null; }
      return verdict === 'verified' ? { title: text.editTitle, lines: [text.editAuthor] } : { lines: [text.editUnverified] };
    };
    note.created = () => { created = true; };
    const url = await open(note, sub);
    if (!store) return { url, editKey: 'unavailable' };
    try {
      if (created) await store.put(verdictName(prNumber(url)), verdict);
      else {
        const told = await store.get(verdictName(prNumber(url)));
        verdict = VERDICTS.includes(told) ? told : UNKNOWN;
      }
    } catch { if (!created) verdict = UNKNOWN; }
    return { url, editKey: verdict };
  }
  const url = await open(null, sub);
  if (!store) return { url, editKey: 'unavailable' };
  try {
    const name = recordName(sub.path, prNumber(url));
    // Written once, only where there is none. The same key there is this key's own, from a retry; another key
    // there is kept as it is, and this one is not registered.
    const record = await store.get(name, 'json');
    if (record) return { url, editKey: record.h === hash ? 'registered' : 'unavailable' };
    await store.put(name, JSON.stringify({ h: hash, at: new Date().toISOString() }));
  } catch { return { url, editKey: 'unavailable' }; }
  return { url, editKey: 'registered' };
}
