import { createHash, sign } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { reject } from './common.js';
import { originalOf } from './chart.js';

const API = 'https://api.github.com';
const REPO = '/repos/alexpsz/cheerbook';
const hex = /^[a-f\d]{40}$/;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const b64url = value => Buffer.from(JSON.stringify(value)).toString('base64url');

function github(fetcher, token) {
  return async (path, body, accepted = [], method = body === undefined ? 'GET' : 'POST') => {
    const result = await fetcher(API + path, {
      method,
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
      headers: {
        Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
        'User-Agent': 'CheerBook-Submissions', 'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (accepted.includes(result.status)) return { status: result.status };
    if (!result.ok) reject(502, 'githubFailed', 'GitHub 暂时无法处理投稿，请稍后再试。');
    return { status: result.status, data: await result.json() };
  };
}

async function installationToken(env, fetcher) {
  const now = Math.floor(Date.now() / 1000);
  const payload = b64url({ alg: 'RS256', typ: 'JWT' }) + '.' +
    b64url({ iss: env.GITHUB_APP_ID, iat: now - 60, exp: now + 480 });
  const signature = sign('RSA-SHA256', Buffer.from(payload), env.GITHUB_PRIVATE_KEY).toString('base64url');
  const call = github(fetcher, payload + '.' + signature);
  const { data } = await call('/app/installations/' + env.GITHUB_INSTALLATION_ID + '/access_tokens', {
    repositories: ['cheerbook'], permissions: { contents: 'write', pull_requests: 'write' },
  });
  if (typeof data?.token !== 'string' || !data.token) reject(503, 'appNotReady', 'GitHub App 安装尚未就绪。');
  return data.token;
}

const oneLine = text => String(text).replace(/[\r\n\u0085\u2028\u2029]/g, ' ');
// GitHub refuses a pull request body over 65,536 characters. A link in a file has no length limit, so the
// page shows at most LINK_SHOWN characters of one (the file's diff has it whole), and the body has a budget.
const LINK_SHOWN = 200;
const BODY_BUDGET = 60000;
const link = url => (url.length > LINK_SHOWN ? oneLine(url.slice(0, LINK_SHOWN)) + '…（链接过长，完整内容见文件差异）' : oneLine(url));
/** An author as the pull request lists it: the name, and the link when there is one. */
const authorLine = author => '    ' + oneLine(author?.name ?? '') + (typeof author?.url === 'string' ? ' ' + link(author.url) : '');
// The community pages show credits.authors, not submittedBy: a change to the authors is its own line for the reviewer.
function authorChange(before, after) {
  const key = list => JSON.stringify(list.map(author => [author?.name ?? null, author?.url ?? null]));
  if (key(before) === key(after)) return [];
  // Only entries that are authors, and at most 50 of each, so an odd original cannot swell the page.
  const lines = list => {
    const authors = list.filter(author => author !== null && typeof author === 'object' && typeof author.name === 'string');
    return [...authors.slice(0, 50).map(authorLine), ...(authors.length > 50 ? ['    …（共 ' + authors.length + ' 位）'] : [])];
  };
  return ['', '作者变化（社区页显示的作者）', '', '原：', '', ...lines(before), '', '新：', '', ...lines(after)];
}

const prURL = number => 'https://github.com/alexpsz/cheerbook/pull/' + number;
const validNumber = n => Number.isSafeInteger(n) && n > 0;

// A submission has a stable branch. Create the commit before the ref, so interruption cannot
// leave a live empty branch. A retry can recover the ref and PR without rewriting either.
// After creating or recovering the branch, pass its parent and the checked main revision to editkey.js
// so it can supply the pull request title and author note.
export async function openPull(sub, lyricStatus, env, fetcher, note = null) {
  const token = await installationToken(env, fetcher);
  const call = github(fetcher, token);
  // A change no longer carries its sender's credit, but its branch is still named as before:
  // from the change signed by its sender (`sub.named`). So two people sending the same change each get their
  // own pull request, and a request to an older Worker that still signed changes and one to this Worker for
  // the same change meet on one branch, whichever runs first, instead of opening two.
  // `sub.keyHash` (worker/editkey.js): a submission with an edit key gets its own branch, so a retry finds only
  // the pull request that same key opened, never someone else's with the same file.
  const id = sha256(JSON.stringify([sub.path, sub.expected, sub.expected ? sub.named : sub.content,
    ...(sub.keyHash ? [sub.keyHash] : [])]));
  const branch = 'submission/' + id;
  const list = REPO + '/pulls?state=all&base=main&head=' + encodeURIComponent('alexpsz:' + branch);
  async function existingPR() {
    const { data } = await call(list);
    if (!Array.isArray(data)) reject(502, 'recordsUnreadable', '读取投稿记录失败，请稍后再试。');
    const found = data.find(pr => pr.head?.repo?.full_name === 'alexpsz/cheerbook' &&
      pr.head.ref === branch && pr.base?.ref === 'main' && validNumber(pr.number));
    return found ? prURL(found.number) : null;
  }
  const old = await existingPR();
  if (old) return old;
  const { data: base } = await call(REPO + '/branches/main');
  const parent = base?.commit?.sha, baseTree = base?.commit?.commit?.tree?.sha;
  if (!hex.test(parent) || !hex.test(baseTree)) reject(502, 'baseUnknown', '无法确定投稿基准版本。');
  const file = await call(REPO + '/contents/' + sub.path.split('/').map(encodeURIComponent).join('/') + '?ref=' + parent,
    undefined, [404]);
  if (sub.expected) {
    if (file.status === 404 || file.data?.type !== 'file' || file.data.encoding !== 'base64' ||
        typeof file.data.content !== 'string' || sha256(Buffer.from(file.data.content, 'base64')) !== sub.expected) {
      reject(409, 'originalChanged', '原文件已有变化，请重新从社区打开最新版本再提交修改。');
    }
  } else if (file.status !== 404) {
    reject(409, 'fileExists', '同名文件已经存在。如需修改，请从社区打开该文件并选择「修改原文件」。');
  }
  // A changed file keeps the credit the original carries, or none; the original is the one just verified.
  const original = sub.expected ? originalOf(Buffer.from(file.data.content, 'base64')) : null;
  const credit = original ? original.credit : null;
  const content = sub.expected ? sub.sign(credit) : sub.content;
  const treeWith = async (sha, text) => (await call(REPO + '/git/trees', { base_tree: sha, tree: [{ path: sub.path, mode: '100644', type: 'blob', content: text }] })).data;
  const treeOn = sha => treeWith(sha, content);
  const tree = await treeOn(baseTree);
  if (!hex.test(tree?.sha) || tree.sha === baseTree) reject(409, 'unchanged', '文件与当前版本相同，无需再次提交。');
  const { data: commit } = await call(REPO + '/git/commits', {
    message: 'CheerBook: submit a community timeline', tree: tree.sha, parents: [parent],
  });
  if (!hex.test(commit?.sha)) reject(502, 'commitFailed', '未能准备投稿提交。');
  const reference = await call(REPO + '/git/refs', { ref: 'refs/heads/' + branch, sha: commit.sha }, [409, 422]);
  let branchParent = parent;
  if (reference.status !== 201) {
    const retry = await existingPR();
    if (retry) return retry;
    // A previous request may have created the ref but not the PR. Only reuse a verified
    // single-file change, with the exact regular-file tree originally built from this base.
    const { data: ref } = await call(REPO + '/git/ref/heads/' + branch);
    if (!hex.test(ref?.object?.sha)) reject(409, 'branchUnreadable', '已有投稿分支无法核对，请联系维护者。');
    const { data: existing } = await call(REPO + '/git/commits/' + ref.object.sha);
    if (existing?.parents?.length !== 1 || !hex.test(existing.parents[0].sha)) reject(409, 'branchUnverifiable', '无法核对已有投稿分支。');
    branchParent = existing.parents[0].sha;
    const legacyContent = sub.expected && typeof sub.named === 'string' && sub.named !== content;
    let priorLegacy = null;
    if (branchParent !== parent) {
      const { data: ancestry } = await call(REPO + '/compare/' + branchParent + '...' + parent + '?per_page=1');
      const base = ancestry.merge_base_commit?.sha;
      if (base !== branchParent) {
        // A retry after our fast-forward but before the PR has two commits above main's history.
        // Require the first to be exactly the legacy submission and the second to hold the corrected tree.
        if (!legacyContent || !hex.test(base)) reject(409, 'branchBaseMissing', '已有投稿分支的基准不在主分支历史中。');
        const { data: previous } = await call(REPO + '/git/commits/' + branchParent);
        if (previous?.parents?.length !== 1 || previous.parents[0].sha !== base || !hex.test(previous.tree?.sha)) {
          reject(409, 'branchBaseMissing', '已有投稿分支的基准不在主分支历史中。');
        }
        priorLegacy = previous.tree.sha;
        branchParent = base;
      }
    }
    let branchBaseTree = baseTree;
    let expectedTree = tree.sha;
    if (branchParent !== parent) {
      const { data: original } = await call(REPO + '/git/commits/' + branchParent);
      if (!hex.test(original?.tree?.sha)) reject(409, 'branchBaseUnverifiable', '无法核对投稿基准。');
      branchBaseTree = original.tree.sha;
      expectedTree = (await treeOn(branchBaseTree)).sha;
    }
    const differs = () => reject(409, 'branchDiffers', '已有投稿分支内容不同，请联系维护者。');
    if (!hex.test(expectedTree)) differs();
    if (priorLegacy || existing?.tree?.sha !== expectedTree) {
      const legacy = legacyContent ? (await treeWith(branchBaseTree, sub.named)).sha : null;
      if (!hex.test(legacy) || (priorLegacy ?? existing?.tree?.sha) !== legacy) differs();
      if (priorLegacy) {
        if (existing.tree.sha !== expectedTree) differs();
      } else {
        // Keep the verified branch head as parent, correcting only this file on the branch's own base.
        // A concurrent edit is no longer a fast-forward, so its author keeps it and no PR is opened.
        const { data: correction } = await call(REPO + '/git/commits', {
          message: 'CheerBook: preserve the original submission credit', tree: expectedTree, parents: [ref.object.sha],
        });
        if (!hex.test(correction?.sha)) reject(502, 'commitFailed', '未能准备投稿提交。');
        const moved = await call(REPO + '/git/refs/heads/' + branch, { sha: correction.sha, force: false }, [422], 'PATCH');
        if (moved.status === 422) differs();
      }
    }
  }
  const extra = note ? await note(call, branchParent, parent) : null;
  const draft = lyricStatus === 'unchecked';
  const title = extra?.title ?? (sub.expected ? '修改应援时间轴（免账号投稿）' : '新增应援时间轴（免账号投稿）');
  let body = [
    sub.expected ? '这份修改由网页制作页代为提交。修改者自报的公开资料只记在本页，用于联系，不写进文件。' :
      '这份时间轴由网页制作页代为提交。投稿者自报的公开资料仅用于署名和联系。',
    '', sub.expected ? '修改者的公开昵称' : '公开昵称', '', '    ' + sub.submittedBy.name,
    // The sender's contact is checked short (worker/chart.js) and, for a change, is on this page only: never shortened.
    ...(sub.submittedBy.url ? ['', '公开联系方式', '', '    ' + oneLine(sub.submittedBy.url)] : []),
    ...(sub.expected ? (credit ? ['', '文件保留的原署名', '', '    ' + oneLine(credit.name) + (credit.url ? ' ' + link(credit.url) : '')] : ['', '原文件没有投稿署名，修改后也不写入。']) : []),
    ...(original ? authorChange(original.authors, sub.chart.credits.authors) : []),
    '', '文件路径', '', '    ' + sub.path.replace(/[\r\n]/g, ' '),
    ...(sub.locale ? ['', '投稿者语言：' + sub.locale] : []),
    '', '投稿者已确认内容与分享授权，并同意公开这些信息。',
    draft ? '缺少足够的录音参考歌词，本 PR 为草稿。请维护者人工核对后处理。' :
      '歌词结构及可比对文字已按社区规则检查。',
    ...(extra?.lines ?? []).flatMap(line => ['', line]),
  ].join('\n');
  // Within the budget whatever the files hold: past it, the author lists give way to a pointer to the diff.
  if (body.length > BODY_BUDGET) {
    const at = body.indexOf('\n\n作者变化（社区页显示的作者）');
    const end = body.indexOf('\n\n文件路径');
    body = at >= 0 && end > at ? body.slice(0, at) + '\n\n作者变化（社区页显示的作者）：列表过长，请看文件差异。' + body.slice(end) : body.slice(0, BODY_BUDGET) + '\n…';
  }
  const result = await call(REPO + '/pulls', { head: branch, base: 'main', title, body, draft }, [422]);
  if (validNumber(result.data?.number)) {
    // Tells worker/editkey.js that this request opened the pull request (so its note is on it).
    note?.created?.();
    return prURL(result.data.number);
  }
  const concurrent = await existingPR();
  if (concurrent) return concurrent;
  reject(502, 'pullFailed', 'GitHub 未能创建投稿审核页，请稍后重试。');
}
