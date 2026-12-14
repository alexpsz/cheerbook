#!/usr/bin/env node
'use strict';
// Run from main with API data only. Never run contribution code or approve or merge a pull request.
// After a merge, bring at most one eligible submission up to date so review can run against the new main.
// The App's update triggers fresh checks. Use GITHUB_TOKEN for comments to avoid starting workflows.
const crypto = require('node:crypto'),
  { autoMergeDecision } = require('../lib/contributors');
const API = 'https://api.github.com',
  SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const SUBMISSION_BRANCH = /^submission\/[0-9a-f]{64}$/,
  SLUG = /^[a-z0-9][a-z0-9-]*$/,
  TIMEOUT_MS = 15 * 1000; // Match worker/github.js branch names.
const MAX_PAGES = 20; // Comments are read up to this many pages of 100.
const PULL_PAGES = 100; // Fail on an incomplete list of open requests. A later page could contain a busy submission.
const SCAN_BUDGET_MS = 3 * 60 * 1000,
  SCAN_HARD_MS = 6 * 60 * 1000; // Reserve update time after finding a candidate. Otherwise scan to the deadline.
const MAIN_MOVED_MS = 30 * 60 * 1000; // Only scan after auto-merge if main changed recently.
const IN_FLIGHT_MS = 30 * 60 * 1000; // Allow time for check, review and merge, but let the hourly scan pass stalled submissions.
const FUTURE_SLACK_MS = 5 * 60 * 1000; // A time this far ahead of the clock is not believed: it would hold back the queue until it passed.
const MARKER = 'cheerbook:update-branch';
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// Only the submitting App may own an update candidate, even on a leftover submission branch.
// Without App settings any bot can appear in the report, but the run cannot write.
function basicSkip({ pull, branch, ownerId, repoId, botLogin = null }) {
  if (!isObject(pull) || !Number.isSafeInteger(pull.number) || pull.number <= 0) return 'Pull Request 编号格式不对。';
  if (pull.state !== 'open') return '不是打开的 Pull Request。';
  if (!isObject(pull.base) || pull.base.ref !== branch) return '不是合并到默认分支。';
  if (pull.draft !== false) return '草稿不自动更新。';
  if (!isObject(pull.user) || pull.user.id === ownerId) return '维护者自己的 Pull Request 不自动更新。';
  if (
    pull.user.type !== 'Bot' ||
    typeof pull.user.login !== 'string' ||
    (botLogin ? pull.user.login !== botLogin : !pull.user.login.endsWith('[bot]'))
  )
    return '不是投稿服务开的 Pull Request。';
  if (!isObject(pull.head) || !SHA.test(pull.head.sha || '')) return '最新提交的编号格式不对。';
  if (!isObject(pull.head.repo) || pull.head.repo.id !== repoId) return '来自其他仓库，须投稿者或维护者自己更新。';
  return typeof pull.head.ref === 'string' && SUBMISSION_BRANCH.test(pull.head.ref)
    ? null
    : '不是投稿服务的 submission/ 分支。';
}
function candidate({ pull, compare, branch, ownerId, repoId, botLogin = null }) {
  // Use auto-merge checks except for the base mismatch being fixed.
  const no = reason => ({ eligible: false, reason });
  const skip = basicSkip({ pull, branch, ownerId, repoId, botLogin });
  if (skip) return no(skip);
  if (!isObject(compare) || !Number.isSafeInteger(compare.behind_by) || compare.behind_by < 0)
    return no('无法比较与默认分支的差异。');
  const decision = autoMergeDecision({
    files: compare.files,
    changedFiles: pull.changed_files,
    draft: pull.draft,
    headSha: pull.head.sha,
    checkedSha: pull.head.sha,
    baseSha: pull.head.sha,
    expectedBase: pull.head.sha,
  });
  return decision.merge
    ? { eligible: true, behind: compare.behind_by > 0, reason: decision.reason }
    : no(decision.reason);
}
/** The latest "check" run on a commit, or null. */ function latestCheck(runs) {
  const list = (Array.isArray(runs) ? runs : []).filter(
    run => isObject(run) && run.name === 'check' && isObject(run.app) && run.app.slug === 'github-actions'
  );
  list.sort((a, b) => (b.id || 0) - (a.id || 0));
  const run = list[0];
  return run
    ? { status: run.status, conclusion: run.conclusion, started_at: run.started_at, completed_at: run.completed_at }
    : null;
}
function headCommitDate(compare, headSha) {
  // Use the head commit, even when it is not the last item in the comparison.
  const commits = isObject(compare) && Array.isArray(compare.commits) ? compare.commits : [],
    found = commits.find(commit => isObject(commit) && commit.sha === headSha);
  const date = found && isObject(found.commit) && isObject(found.commit.committer) ? found.commit.committer.date : null;
  return typeof date === 'string' ? date : null;
}
function inFlight({ check, headDate }, now) {
  // Use check or commit times. A comment can change the pull request timestamp and stall the whole queue.
  if (check && check.status === 'completed' && check.conclusion !== 'success') return false;
  const stamp = check
    ? (check.status === 'completed' ? check.completed_at || check.started_at : check.started_at) || headDate
    : headDate;
  const since = Date.parse(stamp || '');
  return Number.isFinite(since) && since <= now + FUTURE_SLACK_MS && now - since < IN_FLIGHT_MS;
}
// Stop the queue on rate limits, authentication failures or an uncertain update.
// A workflow permission error only affects branches predating the workflow change.
// A 422 alone does not prove a conflict. Recheck the pull request before commenting.
function refusal(status, message) {
  const text = String(message || '');
  if (status === 429 || (status === 403 && /rate limit|abuse|secondary/i.test(text))) return 'limited';
  if (status >= 500) return 'transient';
  if ((status === 403 || status === 422) && /workflow/i.test(text)) return 'workflows';
  if (status === 401 || status === 403) return 'auth';
  return status === 422 && /merge conflict/i.test(text) ? 'conflict' : 'other';
}
function classify(entry, { branch, ownerId, repoId, now, botLogin = null }) {
  // Only pending checks or merges on current submissions block updates.
  const { pull, compare, check } = entry,
    found = candidate({ pull, compare, branch, ownerId, repoId, botLogin });
  if (!found.eligible) return { kind: 'skip', reason: found.reason };
  if (!found.behind) return { kind: inFlight(entry, now) ? 'busy' : 'stale' };
  if (check && check.status === 'completed' && check.conclusion === 'failure')
    return { kind: 'skip', reason: '检查未通过，等投稿者修改后再更新。' };
  return pull.mergeable === false ? { kind: 'skip', reason: '与默认分支有冲突。', conflict: true } : { kind: 'queue' };
}
function plan({ entries, branch, ownerId, repoId, now, botLogin = null }) {
  // Oldest first. Pause the whole queue until ongoing work settles on main.
  const queue = [],
    busy = [],
    skipped = [],
    stale = [],
    lists = { queue, busy, stale };
  const sorted = [...entries]
    .filter(entry => isObject(entry) && isObject(entry.pull))
    .sort((a, b) => a.pull.number - b.pull.number);
  for (const entry of sorted) {
    const found = classify(entry, { branch, ownerId, repoId, now, botLogin }),
      number = entry.pull.number;
    if (found.kind === 'skip')
      skipped.push({
        number,
        reason: found.reason,
        comment: Boolean(found.conflict),
        ...(found.conflict ? { conflict: true } : {}),
      });
    else lists[found.kind].push(number);
  }
  return { update: busy.length ? [] : queue, waiting: busy.length ? queue : [], busy, stale, skipped };
}
/** The hidden line that makes a comment unique to one commit of one pull request. */
const commentMarker = (kind, headSha) => `<!-- ${MARKER} ${kind} ${headSha} -->`;
function hasComment(comments, marker) {
  return (Array.isArray(comments) ? comments : []).some(
    comment =>
      isObject(comment) &&
      isObject(comment.user) &&
      comment.user.login === 'github-actions[bot]' &&
      typeof comment.body === 'string' &&
      comment.body.includes(marker)
  );
}
function conflictComment(branch, headSha) {
  return (
    `${commentMarker('conflict', headSha)}\n这份投稿与 \`${branch}\` 的最新内容有冲突，机器人无法自动更新分支。` +
    '请解决冲突后推送新的提交（或在 Pull Request 页面使用 “Resolve conflicts”）；维护者也可以手动处理。'
  );
}
function failedComment(branch, headSha, status) {
  return (
    `${commentMarker('failed', headSha)}\n机器人未能把这份投稿更新到 \`${branch}\` 的最新内容（GitHub 返回 HTTP ${Number(status) || 0}）。` +
    '维护者可以在 Pull Request 页面点 “Update branch”，更新后检查、审核与自动合并会照常继续。'
  );
}
/** A JSON Web Token that identifies the GitHub App, valid for nine minutes. */ function appJwt(
  appId,
  privateKey,
  nowSeconds
) {
  appId = String(appId).trim();
  if (!/^[1-9][0-9]*$/.test(String(appId))) throw Error('GitHub App 编号格式不对');
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const data =
    encode({ alg: 'RS256', typ: 'JWT' }) +
    '.' +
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
      signal: AbortSignal.timeout(TIMEOUT_MS), // One stalled request must not use up the whole job.
    });
    const text = await response.text();
    if (!accept.includes(response.status)) {
      let message = ''; // Record only method, path and GitHub message. Never log tokens.
      try {
        message = String(JSON.parse(text).message || '').slice(0, 200);
      } catch {
        /* not JSON */
      }
      const error = Error(`${method} ${path}: HTTP ${response.status}${message ? ' ' + JSON.stringify(message) : ''}`);
      error.status = response.status;
      error.githubMessage = message;
      throw error;
    }
    return { status: response.status, data: text ? JSON.parse(text) : null };
  }
  async function paginate(token, path, { maxPages = MAX_PAGES, complete = false } = {}) {
    // Complete lists must fail on overflow, never truncate.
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
// Keep the repository-scoped App token inside the run. Mask it immediately on Actions.
// Even a failed run prints its partial summary.
async function run({
  env = process.env,
  fetch: fetchImpl = fetch,
  now = Date.now,
  log = console.log,
  write = text => process.stdout.write(text + '\n'),
} = {}) {
  const { request, paginate } = client(fetchImpl),
    repo = env.GITHUB_REPOSITORY,
    token = env.GITHUB_TOKEN;
  const appId = String(env.APP_ID || '').trim(),
    privateKey = env.APP_PRIVATE_KEY,
    configured = Boolean(appId && privateKey);
  const mask = value => {
    if (env.GITHUB_ACTIONS === 'true' && value) write(`::add-mask::${value}`);
  }; // Mask runtime tokens immediately in Actions.
  const summary = [];
  const asApp = async ask => {
    // Asks GitHub as the App, with a JWT made for this call. A failure is explained in the summary, then thrown.
    try {
      const jwt = appJwt(appId, privateKey, Math.floor(now() / 1000));
      mask(jwt);
      return await ask(jwt);
    } catch (error) {
      summary.push(
        '取不到投稿 App 的身份或令牌：私钥可能已撤销、App ID 不对，或 App 不再装在本仓库。见 docs/submission-service.md §5。'
      );
      throw error;
    }
  };
  try {
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo || '') || !token) throw Error('缺少仓库或令牌');
    const { data: repository } = await request(token, 'GET', `/repos/${repo}`),
      branch = repository.default_branch;
    const { data: main } = await request(token, 'GET', `/repos/${repo}/commits/${encodeURIComponent(branch)}`);
    if (!SHA.test(main.sha)) throw Error('默认分支提交编号格式不对');
    summary.push(`默认分支 ${branch} 当前提交 ${main.sha}。`);
    // A completed auto-merge run alone does not imply a merge. Check whether main moved recently.
    const mainDate = Date.parse(
      isObject(main.commit) && isObject(main.commit.committer) ? main.commit.committer.date || '' : ''
    );
    if (env.GITHUB_EVENT_NAME === 'workflow_run' && Number.isFinite(mainDate) && now() - mainDate > MAIN_MOVED_MS) {
      summary.push(`“自动合并”这次没有合并（${branch} 30 分钟内没有变化），本次不扫描；每小时的运行照常检查。`);
      return summary;
    }
    const botLogin = !configured
      ? null
      : await asApp(async jwt => {
          // Identify the App first. Only update PRs that it opened.
          const { data: app } = await request(jwt, 'GET', '/app');
          if (!isObject(app) || typeof app.slug !== 'string' || !SLUG.test(app.slug))
            throw Error('GitHub App 信息格式不对');
          return `${app.slug}[bot]`;
        });
    const ownerId = repository.owner.id,
      repoId = repository.id,
      context = { branch, ownerId, repoId, botLogin };
    const seen = new Set(); // Read all pages oldest first and deduplicate across pages in case another request closes mid-scan.
    const open = (
      await paginate(
        token,
        `/repos/${repo}/pulls?state=open&base=${encodeURIComponent(branch)}&sort=created&direction=asc`,
        { maxPages: PULL_PAGES, complete: true }
      )
    )
      .filter(item => isObject(item) && !seen.has(item.number) && seen.add(item.number))
      .sort((a, b) => (Number(a.number) || 0) - (Number(b.number) || 0));
    const entries = [],
      scanStarted = now();
    let unread = 0,
      stoppedBy = null,
      found = false;
    for (const listed of open) {
      // Cheap tests first; only possible contributions cost further API calls.
      if (basicSkip({ pull: listed, ...context })) {
        entries.push({ pull: listed, compare: null, check: null, headDate: null });
        continue;
      }
      if (stoppedBy) {
        unread++;
        continue;
      }
      const elapsed = now() - scanStarted;
      if (elapsed > SCAN_HARD_MS || (found && elapsed > SCAN_BUDGET_MS)) {
        stoppedBy = 'time';
        unread++;
        continue;
      }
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
        if (kind === 'busy') stoppedBy = 'busy'; // One active submission blocks all updates, so stop reading.
        if (kind === 'queue') found = true;
      } catch (error) {
        // Missing or uncomparable requests are local failures. A service outage could hide a busy submission.
        if (
          !error.status ||
          error.status >= 500 ||
          refusal(error.status, error.githubMessage) === 'limited' ||
          error.status === 401 ||
          error.status === 403
        )
          throw error;
        summary.push(`#${listed.number} 读取失败（HTTP ${error.status}），本次跳过。`);
        entries.push({ pull: listed, compare: null, check: null, headDate: null });
      }
    }
    if (unread) {
      summary.push(
        stoppedBy === 'busy'
          ? `有投稿正在检查或合并，其余 ${unread} 份投稿本次不再读取。`
          : `读取投稿时间已到，其余 ${unread} 份本次未读取；下次运行仍从最早的投稿读起。`
      );
    }
    const decided = plan({ entries, ...context, now: now() });
    for (const skip of decided.skipped) summary.push(`#${skip.number} 跳过：${skip.reason}`);
    for (const number of decided.stale)
      summary.push(`#${number} 已是最新但仍未合并，请维护者查看它的“检查”“投稿审核”“自动合并”运行。`);
    if (decided.busy.length)
      summary.push(
        `#${decided.busy.join('、#')} 正在检查或合并，先不更新其他投稿：${decided.waiting.map(n => '#' + n).join('、') || '无'}。`
      );

    const comment = async (number, marker, body) => {
      // Comment failures cannot block updates. Report-only runs never comment.
      if (!configured) {
        summary.push(`#${number} 未配置投稿 App，只报告，不留言。`);
        return;
      }
      try {
        const comments = await paginate(token, `/repos/${repo}/issues/${number}/comments`);
        if (hasComment(comments, marker)) return;
        // An unread page might contain our marker. Avoid duplicates.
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
    async function updateOne() {
      // Stop at the first accepted update.
      const appAuth = await asApp(async fresh => {
        // A JWT of its own: reading a long queue may have outlasted the first one's nine minutes.
        const { data: installation } = await request(fresh, 'GET', `/repos/${repo}/installation`);
        if (!isObject(installation) || !Number.isSafeInteger(installation.id) || installation.id <= 0)
          throw Error('GitHub App 安装信息格式不对');
        const { data: issued } = await request(
          fresh,
          'POST',
          `/app/installations/${installation.id}/access_tokens`,
          { repositories: [repo.split('/')[1]], permissions: { contents: 'write', pull_requests: 'write' } },
          [201]
        );
        if (!isObject(issued) || typeof issued.token !== 'string' || !issued.token)
          throw Error('GitHub App 令牌格式不对');
        mask(issued.token);
        return issued.token;
      });
      for (const number of decided.update) {
        const head = byNumber.get(number).head.sha;
        try {
          // Bind the update to the exact revision examined during this scan.
          await request(
            appAuth,
            'PUT',
            `/repos/${repo}/pulls/${number}/update-branch`,
            { expected_head_sha: head },
            [202]
          );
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
          if (kind === 'transient' || kind === 'auth') {
            // A server error can follow a successful update. Leave verification to the next run.
            summary.push(
              kind === 'transient'
                ? `#${number} 更新时 GitHub 出错（HTTP ${error.status}），结果不确定，本次停止，下次运行再核对。`
                : `#${number} 更新被拒（HTTP ${error.status}）：投稿 App 的令牌无效或权限不足，其余投稿同样无法更新，本次停止。见 docs/submission-service.md §5。`
            );
            return error;
          }
          const { data: current } = await request(token, 'GET', `/repos/${repo}/pulls/${number}`);
          // A new head needs its own checks. A merge changes main. Stop the queue in either case.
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
            // Wait for mergeability before reporting conflicts or failures.
            summary.push(`#${number} 更新失败（HTTP 422），GitHub 尚未算出能否合并，下次运行再看，改试下一份。`);
            continue;
          }
          summary.push(
            kind === 'workflows'
              ? `#${number} 更新失败（HTTP ${error.status}）：${branch} 改过工作流文件，投稿 App 无权把它带进这个分支，请维护者手动更新。改试下一份。`
              : `#${number} 更新失败（HTTP ${error.status}），改试下一份。`
          );
          await comment(number, commentMarker('failed', head), failedComment(branch, head, error.status));
        }
      }
      return null;
    }

    let refused = null;
    if (!decided.update.length) {
      // Prioritize updates. Existing conflicts can be reported on a later run.
      if (!decided.busy.length) summary.push('没有需要更新的投稿。');
    } else if (!configured) {
      summary.push(
        `有 ${decided.update.length} 份投稿等待更新（#${decided.update.join('、#')}），但没有配置投稿 App 的 CHEERBOOK_APP_ID 与 CHEERBOOK_APP_PRIVATE_KEY，未更新。见 docs/submission-service.md §5。`
      );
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
if (require.main === module)
  run().catch(error => {
    console.error(`更新投稿分支失败：${error.message}`);
    process.exit(1);
  });
module.exports = {
  basicSkip,
  candidate,
  latestCheck,
  headCommitDate,
  inFlight,
  refusal,
  classify,
  plan,
  run,
  commentMarker,
  hasComment,
  conflictComment,
  failedComment,
  appJwt,
  IN_FLIGHT_MS,
  FUTURE_SLACK_MS,
  MAX_PAGES,
  PULL_PAGES,
  SCAN_BUDGET_MS,
  SCAN_HARD_MS,
  MAIN_MOVED_MS,
};
