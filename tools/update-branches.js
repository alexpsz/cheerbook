#!/usr/bin/env node
'use strict';
// Keeps contributions that are waiting to be merged automatically up to date with main.
//
// Review requires a pull request to be based on the current main (tools/review-policy.js), and the
// branch protection on main requires branches to be up to date. So once one contribution merges,
// the others stop at "等待原作者或维护者核准" until someone presses "Update branch". This program
// does that press for the contributions that would merge on their own, one at a time, and nothing
// else: it never approves, merges or changes a review rule.
//
// Run only from main by .github/workflows/update-branches.yml. It reads GitHub API data and never
// runs code or reads files from a pull request.
//
// Who presses the button matters. An update made with the workflow's GITHUB_TOKEN starts no new
// workflow runs, so the updated pull request would never be checked again. The update is therefore
// made with a token of the CheerBook submission GitHub App, which is what opens the contributions in
// the first place: GitHub then runs "检查" and "投稿审核" as for any new commit, and "自动合并"
// follows. Comments (conflicts, failed updates) use GITHUB_TOKEN so that they start nothing.
const crypto = require('node:crypto');
const { autoMergeDecision } = require('../lib/contributors');

const API = 'https://api.github.com';
const SHA = /^[0-9a-f]{40}$/;
// How long a contribution that was just brought up to date counts as being in progress: long enough
// for "检查", "投稿审核" and "自动合并" to start and finish. A contribution that is up to date but
// still open after this does not hold back the next one; the hourly run moves the queue on.
const IN_FLIGHT_MS = 30 * 60 * 1000;
const MARKER = 'cheerbook:update-branch';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The tests that need only the pull request list: an open, non-draft pull request into the
 * default branch, opened by the submission App from one of its submission/ branches in this
 * repository (not by the maintainer). Pull requests from other repositories are left to their
 * authors: the App is installed only here. Returns the reason it is left alone, or null. */
function basicSkip({ pull, branch, ownerId, repoId }) {
  if (!isObject(pull) || pull.state !== 'open') return '不是打开的 Pull Request。';
  if (!isObject(pull.base) || pull.base.ref !== branch) return '不是合并到默认分支。';
  if (pull.draft !== false) return '草稿不自动更新。';
  if (!isObject(pull.user) || pull.user.id === ownerId) return '维护者自己的 Pull Request 不自动更新。';
  if (!isObject(pull.head) || !SHA.test(pull.head.sha || '')) return '最新提交的编号格式不对。';
  if (!isObject(pull.head.repo) || pull.head.repo.id !== repoId) return '来自其他仓库，须投稿者或维护者自己更新。';
  if (typeof pull.head.ref !== 'string' || !pull.head.ref.startsWith('submission/')) return '不是投稿服务的 submission/ 分支。';
  return null;
}

/** Whether a pull request is a contribution that could merge on its own once it is up to date:
 * the same test "自动合并" applies (only first-time additions of contribution files, complete file
 * list, not a draft), apart from the base. The maintainer's own pull requests are left alone.
 * compare is GitHub's comparison of the current default branch with the pull request's head. */
function candidate({ pull, compare, branch, ownerId, repoId }) {
  const no = reason => ({ eligible: false, reason });
  const skip = basicSkip({ pull, branch, ownerId, repoId });
  if (skip) return no(skip);
  if (!isObject(compare) || !Number.isSafeInteger(compare.behind_by) || compare.behind_by < 0) return no('无法比较与默认分支的差异。');
  const decision = autoMergeDecision({
    files: compare.files, changedFiles: pull.changed_files, draft: pull.draft,
    headSha: pull.head.sha, checkedSha: pull.head.sha, baseSha: pull.head.sha, expectedBase: pull.head.sha,
  });
  if (!decision.merge) return no(decision.reason);
  return { eligible: true, behind: compare.behind_by > 0, reason: decision.reason };
}

/** The latest "check" run on a commit, or null. */
function latestCheck(runs) {
  const list = (Array.isArray(runs) ? runs : []).filter(run => isObject(run) && run.name === 'check' &&
    isObject(run.app) && run.app.slug === 'github-actions');
  list.sort((a, b) => (b.id || 0) - (a.id || 0));
  const run = list[0];
  return run ? { status: run.status, conclusion: run.conclusion, started_at: run.started_at } : null;
}

/** A contribution that is up to date and still on its way through check, review and merge, for at
 * most IN_FLIGHT_MS: a check stuck in the queue must not hold back the others for ever. */
function inFlight({ pull, check }, now) {
  if (check && check.status === 'completed' && check.conclusion !== 'success') return false;
  const since = Date.parse((check && check.status !== 'completed' && check.started_at) || pull.updated_at);
  return Number.isFinite(since) && now - since < IN_FLIGHT_MS;
}

/** Whether a refused update means no other contribution can be updated either: the App may not
 * write (403), or main changed workflow files, which an App without the workflows permission may not
 * bring into a branch. Trying the rest of the queue would only leave the same comment on each. */
function stopsQueue(status, message) {
  return status === 403 || status === 401 || (status === 422 && /workflow/i.test(String(message || '')));
}

/**
 * Decides what one run does. entries: [{ pull, compare, check }] for the open pull requests.
 * Returns the contributions to try updating, oldest first (the run stops at the first update that
 * succeeds), the ones in progress, and the ones skipped with the reason; `comment` marks a skip the
 * contributor should hear about. Nothing is updated while another contribution is in progress, so
 * contributions merge one after another instead of all racing for the same main.
 */
function plan({ entries, branch, ownerId, repoId, now }) {
  const queue = [], busy = [], skipped = [], stale = [];
  const sorted = [...entries].filter(entry => isObject(entry) && isObject(entry.pull))
    .sort((a, b) => a.pull.number - b.pull.number);
  for (const entry of sorted) {
    const { pull, compare, check } = entry;
    const found = candidate({ pull, compare, branch, ownerId, repoId });
    if (!found.eligible) {
      skipped.push({ number: pull.number, reason: found.reason, comment: false });
    } else if (!found.behind) {
      if (inFlight(entry, now)) busy.push(pull.number);
      else stale.push(pull.number);
    } else if (check && check.status === 'completed' && check.conclusion === 'failure') {
      skipped.push({ number: pull.number, reason: '检查未通过，等投稿者修改后再更新。', comment: false });
    } else if (pull.mergeable === false) {
      skipped.push({ number: pull.number, reason: '与默认分支有冲突。', comment: true, conflict: true });
    } else {
      queue.push(pull.number);
    }
  }
  return { update: busy.length ? [] : queue, waiting: busy.length ? queue : [], busy, stale, skipped };
}

/** The hidden line that makes a comment unique to one commit of one pull request. */
function commentMarker(kind, headSha) {
  return `<!-- ${MARKER} ${kind} ${headSha} -->`;
}

function hasComment(comments, marker) {
  return (Array.isArray(comments) ? comments : []).some(comment => isObject(comment) &&
    isObject(comment.user) && comment.user.login === 'github-actions[bot]' &&
    typeof comment.body === 'string' && comment.body.includes(marker));
}

function conflictComment(branch, headSha) {
  return `${commentMarker('conflict', headSha)}\n这份投稿与 \`${branch}\` 的最新内容有冲突，机器人无法自动更新分支。` +
    '请解决冲突后推送新的提交（或在 Pull Request 页面使用 “Resolve conflicts”）；维护者也可以手动处理。';
}

function failedComment(branch, headSha, status) {
  return `${commentMarker('failed', headSha)}\n机器人未能把这份投稿更新到 \`${branch}\` 的最新内容（GitHub 返回 HTTP ${Number(status) || 0}）。` +
    '维护者可以在 Pull Request 页面点 “Update branch”，更新后检查、审核与自动合并会照常继续。';
}

/** A JSON Web Token that identifies the GitHub App, valid for nine minutes. */
function appJwt(appId, privateKey, nowSeconds) {
  if (!/^[1-9][0-9]*$/.test(String(appId))) throw Error('GitHub App 编号格式不对');
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const data = encode({ alg: 'RS256', typ: 'JWT' }) + '.' +
    encode({ iat: nowSeconds - 60, exp: nowSeconds + 540, iss: String(appId) });
  return data + '.' + crypto.sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url');
}

function client(fetchImpl) {
  async function request(token, method, path, body, accept = [200]) {
    const response = await fetchImpl(API + path, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: 'Bearer ' + token,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'cheerbook-update-branches',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    if (!accept.includes(response.status)) {
      // Only the method, the path and GitHub's own message: never a token.
      let message = '';
      try { message = String(JSON.parse(text).message || '').slice(0, 200); } catch { /* not JSON */ }
      const error = Error(`${method} ${path}: HTTP ${response.status}${message ? ' ' + JSON.stringify(message) : ''}`);
      error.status = response.status;
      error.githubMessage = message;
      throw error;
    }
    return { status: response.status, data: text ? JSON.parse(text) : null };
  }
  async function paginate(token, path) {
    const items = [];
    for (let page = 1; page <= 20; page++) {
      const { data } = await request(token, 'GET', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
      const list = Array.isArray(data) ? data : data.check_runs;
      items.push(...list);
      if (list.length < 100) break;
    }
    return items;
  }
  return { request, paginate };
}

/**
 * One run. env: GITHUB_REPOSITORY, GITHUB_TOKEN, APP_ID, APP_PRIVATE_KEY. The App token is made
 * here from the App's key, for this repository only and limited to what "Update branch" needs; it
 * stays in this function and is never printed. Returns the summary lines, which are printed even
 * when the run fails part-way.
 */
async function run({ env = process.env, fetch: fetchImpl = fetch, now = Date.now, log = console.log } = {}) {
  const { request, paginate } = client(fetchImpl);
  const repo = env.GITHUB_REPOSITORY;
  const token = env.GITHUB_TOKEN;
  const appId = env.APP_ID, privateKey = env.APP_PRIVATE_KEY;
  const summary = [];
  try {
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo || '') || !token) throw Error('缺少仓库或令牌');
    const { data: repository } = await request(token, 'GET', `/repos/${repo}`);
    const branch = repository.default_branch;
    const { data: main } = await request(token, 'GET', `/repos/${repo}/commits/${encodeURIComponent(branch)}`);
    if (!SHA.test(main.sha)) throw Error('默认分支提交编号格式不对');
    summary.push(`默认分支 ${branch} 当前提交 ${main.sha}。`);

    const entries = [];
    for (const listed of await paginate(token, `/repos/${repo}/pulls?state=open&base=${encodeURIComponent(branch)}`)) {
      // Cheap tests first; only possible contributions cost further API calls.
      if (basicSkip({ pull: listed, branch, ownerId: repository.owner.id, repoId: repository.id })) {
        entries.push({ pull: listed, compare: null, check: null });
        continue;
      }
      const { data: pull } = await request(token, 'GET', `/repos/${repo}/pulls/${listed.number}`);
      if (!SHA.test(pull.head.sha)) throw Error('投稿提交编号格式不对');
      const { data: compare } = await request(token, 'GET', `/repos/${repo}/compare/${main.sha}...${pull.head.sha}`);
      const runs = await paginate(token, `/repos/${repo}/commits/${pull.head.sha}/check-runs?check_name=check`);
      entries.push({ pull, compare, check: latestCheck(runs) });
    }

    const decided = plan({ entries, branch, ownerId: repository.owner.id, repoId: repository.id, now: now() });
    for (const skip of decided.skipped) summary.push(`#${skip.number} 跳过：${skip.reason}`);
    for (const number of decided.stale) summary.push(`#${number} 已是最新但仍未合并，请维护者查看它的“检查”“投稿审核”“自动合并”运行。`);
    if (decided.busy.length) summary.push(`#${decided.busy.join('、#')} 正在检查或合并，先不更新其他投稿：${decided.waiting.map(n => '#' + n).join('、') || '无'}。`);

    const comment = async (number, marker, body) => {
      const comments = await paginate(token, `/repos/${repo}/issues/${number}/comments`);
      if (!hasComment(comments, marker)) await request(token, 'POST', `/repos/${repo}/issues/${number}/comments`, { body }, [201]);
    };
    const byNumber = new Map(entries.map(entry => [entry.pull.number, entry.pull]));
    for (const skip of decided.skipped.filter(item => item.conflict)) {
      const head = byNumber.get(skip.number).head.sha;
      await comment(skip.number, commentMarker('conflict', head), conflictComment(branch, head));
    }

    if (!decided.update.length) {
      if (!decided.busy.length) summary.push('没有需要更新的投稿。');
      return summary;
    }
    if (!appId || !privateKey) {
      summary.push(`有 ${decided.update.length} 份投稿等待更新（#${decided.update.join('、#')}），但没有配置投稿 App 的 CHEERBOOK_APP_ID 与 CHEERBOOK_APP_PRIVATE_KEY，未更新。见 docs/submission-service.md §5。`);
      return summary;
    }
    let appAuth;
    try {
      const jwt = appJwt(appId, privateKey, Math.floor(now() / 1000));
      const { data: installation } = await request(jwt, 'GET', `/repos/${repo}/installation`);
      const { data: issued } = await request(jwt, 'POST', `/app/installations/${installation.id}/access_tokens`, {
        repositories: [repo.split('/')[1]],
        permissions: { contents: 'write', pull_requests: 'write' },
      }, [201]);
      appAuth = issued.token;
    } catch (error) {
      summary.push('取不到投稿 App 的令牌：私钥可能已撤销、App ID 不对，或 App 不再装在本仓库。见 docs/submission-service.md §5。');
      throw error;
    }
    for (const number of decided.update) {
      const head = byNumber.get(number).head.sha;
      try {
        // expected_head_sha: if the contributor pushed meanwhile, GitHub refuses instead of updating
        // a commit this run did not look at.
        await request(appAuth, 'PUT', `/repos/${repo}/pulls/${number}/update-branch`, { expected_head_sha: head }, [202]);
        summary.push(`#${number} 已更新到最新 ${branch}，检查、审核与自动合并会随后进行。`);
        break;
      } catch (error) {
        if (!error.status) throw error;
        const { data: current } = await request(token, 'GET', `/repos/${repo}/pulls/${number}`);
        // A refusal because the head moved (the contributor pushed, or an earlier update is still
        // landing) needs no comment: the new commit is checked, and it counts as in progress.
        if (current.head.sha !== head || current.state !== 'open') {
          summary.push(`#${number} 在更新时已有新的提交或已关闭，本次不再更新其他投稿。`);
          break;
        }
        if (error.status === 422 && current.mergeable === false) {
          summary.push(`#${number} 跳过：与默认分支有冲突。`);
          await comment(number, commentMarker('conflict', head), conflictComment(branch, head));
          continue;
        }
        summary.push(`#${number} 更新失败（HTTP ${error.status}）。`);
        await comment(number, commentMarker('failed', head), failedComment(branch, head, error.status));
        if (stopsQueue(error.status, error.githubMessage)) {
          summary.push('其余投稿同样无法由机器人更新，本次停止。');
          break;
        }
        summary.push('改试下一份。');
      }
    }
    return summary;
  } finally {
    log(summary.join('\n'));
  }
}

if (require.main === module) {
  run().catch(error => {
    console.error(`更新投稿分支失败：${error.message}`);
    process.exit(1);
  });
}
module.exports = { basicSkip, candidate, latestCheck, inFlight, stopsQueue, plan, run, commentMarker, hasComment, conflictComment, failedComment, appJwt, IN_FLIGHT_MS };
