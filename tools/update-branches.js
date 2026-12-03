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
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
// The branch name the submission service gives every contribution (worker/github.js).
const SUBMISSION_BRANCH = /^submission\/[0-9a-f]{64}$/;
const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const TIMEOUT_MS = 15 * 1000;
// Comments are read up to this many pages of 100.
const MAX_PAGES = 20;
// Open pull requests are read to the end; past this many pages the run fails instead of quietly
// leaving the later ones out.
const PULL_PAGES = 100;
// Reading the possible contributions stops after this long once one that can be updated has been
// found, so that a long queue still gets an update within the job's time limit (update-branches.yml).
// Without one found, reading goes on until SCAN_HARD_MS. The next run starts from the oldest again.
const SCAN_BUDGET_MS = 3 * 60 * 1000;
const SCAN_HARD_MS = 6 * 60 * 1000;
// A run started by "自动合并" scans only if main moved within this time: a run of "自动合并"
// that merged nothing (a contribution needing a person, a pull request from a fork) changed nothing.
const MAIN_MOVED_MS = 30 * 60 * 1000;
// How long a contribution that was just brought up to date counts as being in progress: long enough
// for "检查", "投稿审核" and "自动合并" to start and finish. A contribution that is up to date but
// still open after this does not hold back the next one; the hourly run moves the queue on.
const IN_FLIGHT_MS = 30 * 60 * 1000;
// A time this far ahead of the clock is not believed: it would hold back the queue until it passed.
const FUTURE_SLACK_MS = 5 * 60 * 1000;
const MARKER = 'cheerbook:update-branch';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The tests that need only the pull request list: an open, non-draft pull request into the
 * default branch, opened by the submission App itself (botLogin, "<app slug>[bot]") from one of
 * its submission/<sha256> branches in this repository. Anyone else's pull request is left alone,
 * even from a leftover submission/ branch: updating it with the App's token would start the
 * automatic-merge chain for a pull request the service never opened. Pull requests from other
 * repositories are left to their authors: the App is installed only here. botLogin is null when
 * the App is not configured; then nothing is updated, and any bot counts for the report.
 * Returns the reason it is left alone, or null. */
function basicSkip({ pull, branch, ownerId, repoId, botLogin = null }) {
  if (!isObject(pull) || !Number.isSafeInteger(pull.number) || pull.number <= 0) return 'Pull Request 编号格式不对。';
  if (pull.state !== 'open') return '不是打开的 Pull Request。';
  if (!isObject(pull.base) || pull.base.ref !== branch) return '不是合并到默认分支。';
  if (pull.draft !== false) return '草稿不自动更新。';
  if (!isObject(pull.user) || pull.user.id === ownerId) return '维护者自己的 Pull Request 不自动更新。';
  if (pull.user.type !== 'Bot' || typeof pull.user.login !== 'string' ||
      (botLogin ? pull.user.login !== botLogin : !pull.user.login.endsWith('[bot]'))) return '不是投稿服务开的 Pull Request。';
  if (!isObject(pull.head) || !SHA.test(pull.head.sha || '')) return '最新提交的编号格式不对。';
  if (!isObject(pull.head.repo) || pull.head.repo.id !== repoId) return '来自其他仓库，须投稿者或维护者自己更新。';
  if (typeof pull.head.ref !== 'string' || !SUBMISSION_BRANCH.test(pull.head.ref)) return '不是投稿服务的 submission/ 分支。';
  return null;
}

/** Whether a pull request is a contribution that could merge on its own once it is up to date:
 * the same test "自动合并" applies (only first-time additions of contribution files, complete file
 * list, not a draft), apart from the base. The maintainer's own pull requests are left alone.
 * compare is GitHub's comparison of the current default branch with the pull request's head. */
function candidate({ pull, compare, branch, ownerId, repoId, botLogin = null }) {
  const no = reason => ({ eligible: false, reason });
  const skip = basicSkip({ pull, branch, ownerId, repoId, botLogin });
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
  return run ? { status: run.status, conclusion: run.conclusion, started_at: run.started_at, completed_at: run.completed_at } : null;
}

/** When the head commit was made, from GitHub's comparison of the default branch with it: for the
 * App's own commits (the submission and every update) GitHub sets this time itself. Or null. */
function headCommitDate(compare, headSha) {
  const commits = isObject(compare) && Array.isArray(compare.commits) ? compare.commits : [];
  const found = commits.find(commit => isObject(commit) && commit.sha === headSha);
  const date = found && isObject(found.commit) && isObject(found.commit.committer) ? found.commit.committer.date : null;
  return typeof date === 'string' ? date : null;
}

/** A contribution that is up to date and still on its way through check, review and merge, for at
 * most IN_FLIGHT_MS: a check stuck in the queue must not hold back the others for ever. The window
 * runs from times nobody but GitHub and the App can set — when the check finished or started, or
 * when the head commit was made — never from the pull request's last change, which any comment
 * moves. With no such time the contribution does not hold back the queue. */
function inFlight({ check, headDate }, now) {
  if (check && check.status === 'completed' && check.conclusion !== 'success') return false;
  const stamp = check
    ? (check.status === 'completed' ? check.completed_at || check.started_at : check.started_at) || headDate
    : headDate;
  const since = Date.parse(stamp || '');
  if (!Number.isFinite(since) || since > now + FUTURE_SLACK_MS) return false;
  return now - since < IN_FLIGHT_MS;
}

/**
 * What a refused update means, from GitHub's status and message:
 * - limited: GitHub limits the rate; every further request would be refused too, so the run stops
 *   and the next one tries again. Nobody is told.
 * - transient: GitHub failed on this request (5xx). Reading, it is about one pull request, which is
 *   skipped. Updating, GitHub may have taken the update anyway, so the run stops and fails, and the
 *   next run looks again. Nobody is told.
 * - auth: the App's token was refused; no contribution can be updated until the maintainer fixes
 *   the App settings, so the run stops and fails.
 * - workflows: main changed workflow files, which an App without the workflows permission may not
 *   bring into an older branch. Branches opened after the change are not affected, so the queue
 *   goes on.
 * - conflict: GitHub's message names a merge conflict.
 * - other: anything else about this one contribution.
 */
function refusal(status, message) {
  const text = String(message || '');
  if (status === 429 || (status === 403 && /rate limit|abuse|secondary/i.test(text))) return 'limited';
  if (status >= 500) return 'transient';
  if ((status === 403 || status === 422) && /workflow/i.test(text)) return 'workflows';
  if (status === 401 || status === 403) return 'auth';
  if (status === 422 && /merge conflict/i.test(text)) return 'conflict';
  return 'other';
}

/**
 * What one open pull request is to this run, from { pull, compare, check, headDate }:
 * skip (with the reason; `conflict` marks one the contributor should hear about), busy (up to
 * date and still on its way through check, review and merge), stale (up to date but stopped),
 * or queue (behind, and would merge on its own once updated).
 */
function classify(entry, { branch, ownerId, repoId, now, botLogin = null }) {
  const { pull, compare, check } = entry;
  const found = candidate({ pull, compare, branch, ownerId, repoId, botLogin });
  if (!found.eligible) return { kind: 'skip', reason: found.reason };
  if (!found.behind) return { kind: inFlight(entry, now) ? 'busy' : 'stale' };
  if (check && check.status === 'completed' && check.conclusion === 'failure') return { kind: 'skip', reason: '检查未通过，等投稿者修改后再更新。' };
  if (pull.mergeable === false) return { kind: 'skip', reason: '与默认分支有冲突。', conflict: true };
  return { kind: 'queue' };
}

/**
 * Decides what one run does. entries: [{ pull, compare, check, headDate }] for the open pull requests.
 * Returns the contributions to try updating, oldest first (the run stops at the first update that
 * succeeds), the ones in progress, and the ones skipped with the reason. Nothing is updated while
 * another contribution is in progress, so contributions merge one after another instead of all
 * racing for the same main.
 */
function plan({ entries, branch, ownerId, repoId, now, botLogin = null }) {
  const queue = [], busy = [], skipped = [], stale = [];
  const sorted = [...entries].filter(entry => isObject(entry) && isObject(entry.pull))
    .sort((a, b) => a.pull.number - b.pull.number);
  for (const entry of sorted) {
    const found = classify(entry, { branch, ownerId, repoId, now, botLogin });
    const number = entry.pull.number;
    if (found.kind === 'skip') skipped.push({ number, reason: found.reason, comment: Boolean(found.conflict), ...(found.conflict ? { conflict: true } : {}) });
    else if (found.kind === 'busy') busy.push(number);
    else if (found.kind === 'stale') stale.push(number);
    else queue.push(number);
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
  appId = String(appId).trim();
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
      // One stalled request must not use up the whole job.
      signal: AbortSignal.timeout(TIMEOUT_MS),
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
  // complete: the whole list is needed, so a list longer than maxPages fails instead of being cut.
  async function paginate(token, path, { maxPages = MAX_PAGES, complete = false } = {}) {
    const items = [];
    for (let page = 1; page <= maxPages; page++) {
      const { data } = await request(token, 'GET', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
      const list = Array.isArray(data) ? data : isObject(data) && Array.isArray(data.check_runs) ? data.check_runs : [];
      items.push(...list);
      if (list.length < 100) return items;
    }
    if (complete) throw Error(`列表超过 ${maxPages * 100} 项，未能全部读取`);
    return items;
  }
  return { request, paginate };
}

/**
 * One run. env: GITHUB_REPOSITORY, GITHUB_TOKEN, APP_ID, APP_PRIVATE_KEY (and GITHUB_ACTIONS). The
 * App token is made here from the App's key, for this repository only and limited to what "Update
 * branch" needs; it stays in this function, is never printed, and on Actions is masked in the log
 * as soon as it exists. Returns the summary lines, which are printed even when the run fails
 * part-way.
 */
async function run({
  env = process.env, fetch: fetchImpl = fetch, now = Date.now, log = console.log,
  write = text => process.stdout.write(text + '\n'),
} = {}) {
  const { request, paginate } = client(fetchImpl);
  const repo = env.GITHUB_REPOSITORY;
  const token = env.GITHUB_TOKEN;
  const appId = String(env.APP_ID || '').trim(), privateKey = env.APP_PRIVATE_KEY;
  const configured = Boolean(appId && privateKey);
  // Actions masks secrets only; a token made at run time must be registered before anything else.
  const mask = value => { if (env.GITHUB_ACTIONS === 'true' && value) write(`::add-mask::${value}`); };
  const summary = [];
  const appFailed = () => summary.push('取不到投稿 App 的身份或令牌：私钥可能已撤销、App ID 不对，或 App 不再装在本仓库。见 docs/submission-service.md §5。');
  try {
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo || '') || !token) throw Error('缺少仓库或令牌');
    const { data: repository } = await request(token, 'GET', `/repos/${repo}`);
    const branch = repository.default_branch;
    const { data: main } = await request(token, 'GET', `/repos/${repo}/commits/${encodeURIComponent(branch)}`);
    if (!SHA.test(main.sha)) throw Error('默认分支提交编号格式不对');
    summary.push(`默认分支 ${branch} 当前提交 ${main.sha}。`);

    // "自动合并" finishes for every checked pull request, merged or not. Only a merge moves the
    // queue, and a merge moves main; when main has not moved lately there is nothing new to do. Read
    // from main itself, not from the event, and without a time the run scans as usual.
    const mainDate = Date.parse(isObject(main.commit) && isObject(main.commit.committer) ? main.commit.committer.date || '' : '');
    if (env.GITHUB_EVENT_NAME === 'workflow_run' && Number.isFinite(mainDate) && now() - mainDate > MAIN_MOVED_MS) {
      summary.push(`“自动合并”这次没有合并（${branch} 30 分钟内没有变化），本次不扫描；每小时的运行照常检查。`);
      return summary;
    }

    // Only pull requests the App itself opened are updated, so its account name is needed first.
    let jwt = null, botLogin = null;
    if (configured) {
      try {
        jwt = appJwt(appId, privateKey, Math.floor(now() / 1000));
        mask(jwt);
        const { data: app } = await request(jwt, 'GET', '/app');
        if (!isObject(app) || typeof app.slug !== 'string' || !SLUG.test(app.slug)) throw Error('GitHub App 信息格式不对');
        botLogin = `${app.slug}[bot]`;
      } catch (error) {
        appFailed();
        throw error;
      }
    }

    const ownerId = repository.owner.id, repoId = repository.id;
    const context = { branch, ownerId, repoId, botLogin };
    // Every open pull request, oldest first: the list is read to the end, or the run fails. Read
    // oldest first, a pull request opened meanwhile only adds to the last page; one listed twice
    // because another closed meanwhile counts once.
    const seen = new Set();
    const open = (await paginate(token, `/repos/${repo}/pulls?state=open&base=${encodeURIComponent(branch)}&sort=created&direction=asc`, { maxPages: PULL_PAGES, complete: true }))
      .filter(item => isObject(item) && !seen.has(item.number) && seen.add(item.number))
      .sort((a, b) => (Number(a.number) || 0) - (Number(b.number) || 0));
    const entries = [];
    const scanStarted = now();
    let unread = 0, stoppedBy = null, found = false;
    for (const listed of open) {
      // Cheap tests first; only possible contributions cost further API calls.
      if (basicSkip({ pull: listed, ...context })) {
        entries.push({ pull: listed, compare: null, check: null, headDate: null });
        continue;
      }
      // A long queue must not use up the job before anything is updated: past the budget, and once
      // one contribution that can be updated has been read, the run goes on with what it has read.
      if (stoppedBy) { unread++; continue; }
      const elapsed = now() - scanStarted;
      if (elapsed > SCAN_HARD_MS || (found && elapsed > SCAN_BUDGET_MS)) { stoppedBy = 'time'; unread++; continue; }
      try {
        const { data: pull } = await request(token, 'GET', `/repos/${repo}/pulls/${listed.number}`);
        if (!isObject(pull) || !isObject(pull.head) || !SHA.test(pull.head.sha || '')) {
          entries.push({ pull: isObject(pull) ? pull : listed, compare: null, check: null, headDate: null });
          continue;
        }
        const { data: compare } = await request(token, 'GET', `/repos/${repo}/compare/${main.sha}...${pull.head.sha}`);
        const runs = await paginate(token, `/repos/${repo}/commits/${pull.head.sha}/check-runs?check_name=check`);
        const entry = { pull, compare, check: latestCheck(runs), headDate: headCommitDate(compare, pull.head.sha) };
        entries.push(entry);
        const kind = classify(entry, { ...context, now: now() }).kind;
        // One contribution in progress means nothing is updated this run: the rest need not be read.
        if (kind === 'busy') stoppedBy = 'busy';
        if (kind === 'queue') found = true;
      } catch (error) {
        // One pull request that is gone or cannot be compared (404, 422) does not stop the others.
        // GitHub failing (5xx), a rate limit, a refused token or no answer stops the run: the one
        // not read could be in progress, and updating another would send two through at once.
        if (!error.status || error.status >= 500 || refusal(error.status, error.githubMessage) === 'limited' || error.status === 401 || error.status === 403) throw error;
        summary.push(`#${listed.number} 读取失败（HTTP ${error.status}），本次跳过。`);
        entries.push({ pull: listed, compare: null, check: null, headDate: null });
      }
    }
    if (unread) {
      summary.push(stoppedBy === 'busy'
        ? `有投稿正在检查或合并，其余 ${unread} 份投稿本次不再读取。`
        : `读取投稿时间已到，其余 ${unread} 份本次未读取；下次运行仍从最早的投稿读起。`);
    }

    const decided = plan({ entries, ...context, now: now() });
    for (const skip of decided.skipped) summary.push(`#${skip.number} 跳过：${skip.reason}`);
    for (const number of decided.stale) summary.push(`#${number} 已是最新但仍未合并，请维护者查看它的“检查”“投稿审核”“自动合并”运行。`);
    if (decided.busy.length) summary.push(`#${decided.busy.join('、#')} 正在检查或合并，先不更新其他投稿：${decided.waiting.map(n => '#' + n).join('、') || '无'}。`);

    // A comment that cannot be read or left is reported and skipped: it must not hold back updates.
    // Without the App settings the run only reports: it writes nothing, comments included.
    const comment = async (number, marker, body) => {
      if (!configured) {
        summary.push(`#${number} 未配置投稿 App，只报告，不留言。`);
        return;
      }
      try {
        const comments = await paginate(token, `/repos/${repo}/issues/${number}/comments`);
        if (hasComment(comments, marker)) return;
        // Past the last page read, the robot's earlier comment may be there unseen: rather stay
        // silent than repeat it on every run.
        if (comments.length >= MAX_PAGES * 100) {
          summary.push(`#${number} 评论过多，未再留言。`);
          return;
        }
        await request(token, 'POST', `/repos/${repo}/issues/${number}/comments`, { body }, [201]);
      } catch (error) {
        summary.push(`#${number} 留言失败（${error.status ? 'HTTP ' + error.status : '请求未完成'}），下次运行再试。`);
      }
    };
    const byNumber = new Map(entries.map(entry => [entry.pull.number, entry.pull]));

    // Tries the contributions in order and stops at the first update GitHub takes. Returns the
    // error the run must fail with, or null.
    async function updateOne() {
      let appAuth;
      try {
        // A JWT of its own: reading a long queue may have outlasted the first one's nine minutes.
        const fresh = appJwt(appId, privateKey, Math.floor(now() / 1000));
        mask(fresh);
        const { data: installation } = await request(fresh, 'GET', `/repos/${repo}/installation`);
        if (!isObject(installation) || !Number.isSafeInteger(installation.id) || installation.id <= 0) throw Error('GitHub App 安装信息格式不对');
        const { data: issued } = await request(fresh, 'POST', `/app/installations/${installation.id}/access_tokens`, {
          repositories: [repo.split('/')[1]],
          permissions: { contents: 'write', pull_requests: 'write' },
        }, [201]);
        if (!isObject(issued) || typeof issued.token !== 'string' || !issued.token) throw Error('GitHub App 令牌格式不对');
        appAuth = issued.token;
        mask(appAuth);
      } catch (error) {
        appFailed();
        throw error;
      }
      let refused = null;
      for (const number of decided.update) {
        const head = byNumber.get(number).head.sha;
        try {
          // expected_head_sha: if the contributor pushed meanwhile, GitHub refuses instead of updating
          // a commit this run did not look at.
          await request(appAuth, 'PUT', `/repos/${repo}/pulls/${number}/update-branch`, { expected_head_sha: head }, [202]);
          summary.push(`#${number} 已更新到最新 ${branch}，检查、审核与自动合并会随后进行。`);
          break;
        } catch (error) {
          // No answer (a timeout): the update may have gone through, so nothing else is updated now.
          if (!error.status) {
            summary.push(`#${number} 更新请求没有回应，结果不确定，本次停止，下次运行再核对。`);
            throw error;
          }
          const kind = refusal(error.status, error.githubMessage);
          if (kind === 'limited') {
            summary.push(`#${number} 暂时无法更新（HTTP ${error.status}，GitHub 限流），本次停止，下次运行再试。`);
            break;
          }
          if (kind === 'transient') {
            // GitHub may have taken the update before failing to answer, like a timeout: updating
            // another now could send two contributions through check and merge at once. The next run
            // looks again; the run fails so that a pull request GitHub always fails on gets noticed.
            summary.push(`#${number} 更新时 GitHub 出错（HTTP ${error.status}），结果不确定，本次停止，下次运行再核对。`);
            refused = error;
            break;
          }
          if (kind === 'auth') {
            summary.push(`#${number} 更新被拒（HTTP ${error.status}）：投稿 App 的令牌无效或权限不足，其余投稿同样无法更新，本次停止。见 docs/submission-service.md §5。`);
            refused = error;
            break;
          }
          const { data: current } = await request(token, 'GET', `/repos/${repo}/pulls/${number}`);
          // A refusal because the head moved (the contributor pushed, or an earlier update is still
          // landing) needs no comment: the new commit is checked, and it counts as in progress. A
          // merge moved main, so the others wait for the next run.
          if (!isObject(current) || !isObject(current.head) || current.head.sha !== head || current.merged === true) {
            summary.push(`#${number} 在更新时已有新的提交或已合并，本次不再更新其他投稿。`);
            break;
          }
          if (current.state !== 'open') {
            summary.push(`#${number} 已关闭，改试下一份。`);
            continue;
          }
          if (kind === 'conflict' || (error.status === 422 && current.mergeable === false)) {
            summary.push(`#${number} 跳过：与默认分支有冲突。`);
            await comment(number, commentMarker('conflict', head), conflictComment(branch, head));
            continue;
          }
          if (error.status === 422 && kind === 'other' && current.mergeable !== true) {
            // GitHub has not worked out yet whether it conflicts; the next run knows, and leaves the
            // right comment (conflict, or failed) then instead of a wrong one now.
            summary.push(`#${number} 更新失败（HTTP 422），GitHub 尚未算出能否合并，下次运行再看，改试下一份。`);
            continue;
          }
          summary.push(kind === 'workflows'
            ? `#${number} 更新失败（HTTP ${error.status}）：${branch} 改过工作流文件，投稿 App 无权把它带进这个分支，请维护者手动更新。改试下一份。`
            : `#${number} 更新失败（HTTP ${error.status}），改试下一份。`);
          await comment(number, commentMarker('failed', head), failedComment(branch, head, error.status));
        }
      }
      return refused;
    }

    let refused = null;
    // The update comes first: comments on known conflicts can wait for a later run, the queue not.
    if (!decided.update.length) {
      if (!decided.busy.length) summary.push('没有需要更新的投稿。');
    } else if (!configured) {
      summary.push(`有 ${decided.update.length} 份投稿等待更新（#${decided.update.join('、#')}），但没有配置投稿 App 的 CHEERBOOK_APP_ID 与 CHEERBOOK_APP_PRIVATE_KEY，未更新。见 docs/submission-service.md §5。`);
    } else {
      refused = await updateOne();
    }
    for (const skip of decided.skipped.filter(item => item.conflict)) {
      const head = byNumber.get(skip.number).head.sha;
      await comment(skip.number, commentMarker('conflict', head), conflictComment(branch, head));
    }
    if (refused) throw refused;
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
module.exports = {
  basicSkip, candidate, latestCheck, headCommitDate, inFlight, refusal, classify, plan, run, commentMarker, hasComment,
  conflictComment, failedComment, appJwt, IN_FLIGHT_MS, FUTURE_SLACK_MS, MAX_PAGES, PULL_PAGES, SCAN_BUDGET_MS, SCAN_HARD_MS, MAIN_MOVED_MS,
};
