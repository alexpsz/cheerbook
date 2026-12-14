#!/usr/bin/env node
'use strict';
// Update contributors.json only after every lookup succeeds. Git stays read-only.
// All modes take --root <repo> and --after <sha> (default HEAD). Resume at recordedThrough or --before <sha>.
// --pending prints changed paths as JSON or null if unknown. --list prints one SHA per required pull request lookup.
// Apply with --pulls <dir> (commits/{sha}/pulls in <sha>.json), --branch main, --actor <login> and --actor-id <id>.
// Credit the fork author on squash merges, the pusher only on direct pushes in --before..--after.
// Exact renames keep ownership. Edited moves count as new files. Never infer authorship for untraceable commits.
const fs = require('node:fs'),
  path = require('node:path');
const { spawnSync } = require('node:child_process'),
  { parseArgs } = require('node:util'),
  contributors = require('../lib/contributors');
const FILE = 'contributors.json',
  { quote, isContributionPath } = contributors;
const short = sha => sha.slice(0, 12),
  warn = message => console.error(message);
function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      before: { type: 'string', default: '' },
      after: { type: 'string', default: 'HEAD' },
      list: { type: 'boolean', default: false },
      pending: { type: 'boolean', default: false },
      pulls: { type: 'string' },
      branch: { type: 'string', default: 'main' },
      actor: { type: 'string' },
      'actor-id': { type: 'string' },
      root: { type: 'string' },
    },
  });
  const root = path.resolve(values.root || path.join(__dirname, '..')),
    git = args => {
      const run = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
      if (run.error) throw run.error;
      if (run.status !== 0) throw new Error(`git ${args[0]} 失败：${run.stderr.trim()}`);
      return run.stdout;
    };
  const commit = ref => {
    const run = spawnSync(
      'git',
      ['-C', root, 'rev-parse', '--verify', '--quiet', '--end-of-options', ref + '^{commit}'],
      { encoding: 'utf8' }
    );
    return run.status === 0 ? run.stdout.trim() : null;
  };
  const isAncestor = (older, newer) =>
    spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', older, newer]).status === 0;
  const diffOptions = ['-r', '-z', '-M100%', '--name-status', '--no-color', '--no-ext-diff'];
  function changesOf(sha, fields) {
    const changes = [];
    for (let i = 0; i < fields.length;) {
      const letter = fields[i++].trimStart()[0],
        previousPath = letter === 'R' || letter === 'C' ? fields[i++] : undefined,
        file = fields[i++];
      if (letter === 'M' || letter === 'T') continue;
      const status = { A: 'added', C: 'added', R: 'renamed', D: 'removed' }[letter];
      if (!status) throw new Error(`${short(sha)} 中有无法识别的修改类型 ${quote(letter)}。`);
      if (isContributionPath(file) || (letter === 'R' && isContributionPath(previousPath)))
        changes.push({ status, path: file, previousPath: letter === 'R' ? previousPath : undefined });
    }
    return changes;
  }
  function history(start) {
    // NUL separates paths that can contain newlines. Double NUL separates even empty commits.
    const log = git([
      'log',
      '--first-parent',
      '--reverse',
      '--root',
      '--diff-merges=first-parent',
      '--no-show-signature',
      '--no-notes',
      '--no-decorate',
      '--format=%x00%H %P',
      ...diffOptions,
      ...(start ? [`${start}..${after}`] : ['-1', after]),
    ]);
    if (!log) return [];
    const commits = log
      .slice(1, -1)
      .split('\0\0')
      .map(entry => {
        const [header, ...fields] = entry.split('\0'),
          [sha, parent, second] = header.split(' '),
          changes = changesOf(sha, fields);
        return { sha, parent, changes, added: changes.filter(c => c.status === 'added'), merge: !!second };
      });
    return start && commits[0].parent !== start ? null : commits;
  }
  const after = commit(values.after);
  if (!after) throw new Error(`找不到提交 ${quote(values.after)}。`);
  const target = path.join(root, FILE),
    stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error(`${FILE} 不是普通文件（不能是符号链接）。`);
  const current = stat ? fs.readFileSync(target, 'utf8') : null;
  let model = contributors.readContributors(current);
  let cursor = null; // Last commit covered by the records.
  if (model.recordedThrough !== undefined) {
    cursor = commit(model.recordedThrough);
    if (!cursor || !isAncestor(cursor, after)) {
      warn(
        `${FILE} 记录到的提交 ${short(model.recordedThrough)} 不在 ${short(after)} 之前的历史中（可能改写过历史），改从 --before 开始。`
      );
      cursor = null;
    }
  }

  if (values.pending) {
    const commits = cursor ? history(cursor) : null;
    if (!commits) {
      console.log('null');
      return;
    }
    const paths = new Set();
    for (const { changes } of commits) {
      for (const change of changes)
        for (const file of [change.path, change.previousPath]) if (isContributionPath(file)) paths.add(file);
    }
    console.log(JSON.stringify([...paths].sort()));
    return;
  }
  // Without a cursor or --before, advancing straight to the tip would skip unrecorded merges.
  if (model.recordedThrough !== undefined && !cursor && values.before === '')
    throw new Error(
      `${FILE} 的 recordedThrough 不在 ${short(after)} 之前的历史中，又没有 --before 可以接续。请先把 recordedThrough 改为 main 历史上记录仍然准确的那个提交，再重新运行。`
    );
  let pushedFrom = null; // Track main's tip before the push and the commits it added.
  if (values.before !== '' && !/^0+$/.test(values.before)) {
    pushedFrom = commit(values.before);
    if (!pushedFrom)
      warn(
        `找不到提交 ${quote(values.before)}（可能是强制推送之前的提交）${cursor ? '' : `，只记录 ${short(after)}`}。`
      );
  }
  const start = cursor || pushedFrom || commit(after + '^1');
  let commits = history(start);
  // A fast-forward off the first-parent chain makes push attribution ambiguous.
  const boundary = pushedFrom && pushedFrom !== start ? commits?.findIndex(c => c.sha === pushedFrom) : -1;
  if (pushedFrom && pushedFrom !== start && boundary === -1) commits = null;

  if (values.list) {
    for (const { sha, added, merge } of commits || []) if (added.length && !merge) console.log(sha);
    return;
  }
  const accountFor = (sha, pushed) => {
    // Prefer the merged request's author. The pusher can only own commits from this push.
    if (values.pulls !== undefined) {
      const file = path.join(values.pulls, sha + '.json');
      if (!fs.existsSync(file)) throw new Error(`缺少提交 ${short(sha)} 的 Pull Request 信息（${file}）。`);
      const pulls = JSON.parse(fs.readFileSync(file, 'utf8'));
      // A submitting app represents many people. Never fall back to the maintainer who merged it.
      if (
        Array.isArray(pulls) &&
        pulls.some(
          pr =>
            pr?.merged_at &&
            pr.merge_commit_sha === sha &&
            pr.base?.ref === values.branch &&
            (pr.user?.type === 'Bot' || pr.user?.login?.endsWith('[bot]'))
        )
      )
        return { viaApp: true };
      const found = contributors.mergedPullRequest(sha, pulls, values.branch);
      if (found) return { user: found.user, via: `Pull Request #${found.number}` };
    }
    if (!pushed) return null;
    const id = values['actor-id'],
      user = { id: /^[1-9][0-9]{0,15}$/.test(id || '') ? Number(id) : NaN, login: values.actor };
    if (!contributors.isAccount(user))
      throw new Error(
        `提交 ${short(sha)} 不是合并到 ${values.branch} 的 Pull Request 的合并提交，需要用 --actor 与 --actor-id 指定推送它的账号。`
      );
    return { user, via: '直接推送' };
  };
  const apply = (step, via, why) => {
    // Takes one step's result as the records from here on, and says what the step did.
    for (const found of step.actions) {
      if (found.action === 'add')
        console.log(`记录 ${quote(found.path)}：${quote(found.login)}（账号编号 ${found.id}，${via}）`);
      else if (found.action === 'move')
        console.log(`改名 ${quote(found.from)} → ${quote(found.path)}，记录随之移动（${quote(found.login)}）`);
      else console.log(`删除 ${quote(found.path)} 的记录（${why}）`);
    }
    model = step.model;
  };
  const recordsBefore = JSON.stringify(model.files);
  // Discard stale owners of files absent at the starting revision before considering new additions.
  const atStart = new Set(
    start
      ? git(['ls-tree', '-r', '-z', '--name-only', start, '--', 'cheers', 'mix/artists']).split('\0').filter(Boolean)
      : []
  );
  apply(
    contributors.dropMissing(model, file => atStart.has(file)),
    '',
    start ? `${short(start)} 中没有这个文件` : '起点之前没有这个文件'
  );
  let touched = false;
  if (commits) {
    for (const [i, { sha, changes, added, merge }] of commits.entries()) {
      if (!changes.length) continue;
      touched = true;
      // A merge may bring in someone else's files. Only single-parent commits get credit.
      const who = added.length && !merge ? accountFor(sha, pushedFrom && i > boundary) : null;
      if (added.length && !who?.user) {
        const why = merge
          ? '是有多个父提交的合并提交，其中的新文件可能来自别人'
          : '不是 Pull Request 的合并提交，也不是这次推送的，无法确认是谁推送的';
        for (const change of added) {
          // Expected for every accountless submission, so it is not a warning.
          if (who?.viaApp)
            console.log(`不登记 ${quote(change.path)} 的投稿账号：提交 ${short(sha)} 来自代投机器人的 Pull Request。`);
          else
            warn(
              `没有记录 ${quote(change.path)} 的投稿者：提交 ${short(sha)} ${why}。需要时，等这次记录合并到 main 之后，再在 ${FILE} 中手动补记。`
            );
        }
      }
      const known = who?.user ? changes : changes.filter(c => c.status !== 'added');
      apply(
        contributors.recordChanges(model, known, who?.user),
        who?.user ? `${short(sha)}，${who.via}` : short(sha),
        `${short(sha)} 删除了这个文件`
      );
    }
  } else {
    warn(
      `从 ${short(start)} 到 ${short(after)} 不是一条首父提交链（例如 main 被快进到一个合并过 main 的分支），无法逐个提交确认投稿者：删除与改名照常处理，新增的文件不记录投稿者。`
    );
    const diff = git(['diff-tree', ...diffOptions, '--no-commit-id', start, after]),
      changes = changesOf(after, diff.split('\0').slice(0, -1));
    touched = true;
    for (const change of changes)
      if (change.status === 'added')
        warn(`没有记录 ${quote(change.path)} 的投稿者；需要时，等这次记录合并到 main 之后，再在 ${FILE} 中手动补记。`);
    apply(
      contributors.recordChanges(
        model,
        changes.filter(change => change.status !== 'added'),
        null
      ),
      '',
      `${short(after)} 中已没有这个文件`
    );
    // A delete and re-add can change ownership even if the final bytes are identical.
    const deleted = new Set(
      git([
        'log',
        '--format=',
        '--name-only',
        '-z',
        '-m',
        '--diff-filter=D',
        '--no-renames',
        `${start}..${after}`,
        '--',
        'cheers',
        'mix/artists',
      ])
        .split('\0')
        .map(file => file.replace(/^\n+/, ''))
        .filter(Boolean)
    );
    apply(
      contributors.dropMissing(model, file => !deleted.has(file)),
      '',
      '这个文件在这段历史中被删除过'
    );
  }
  const present = file => {
    // Every part of the path must be a real folder or file: a symbolic link is not a contribution.
    const parts = file.split('/');
    return parts.every((part, i) => {
      const found = fs.lstatSync(path.join(root, ...parts.slice(0, i + 1)), { throwIfNoEntry: false });
      return found && (i === parts.length - 1 ? found.isFile() : found.isDirectory());
    });
  };
  apply(contributors.dropMissing(model, present), '', '文件已不在仓库中');
  // Advance the cursor only when records could have changed so idle runs create no commit.
  if (!cursor || !commits || touched || JSON.stringify(model.files) !== recordsBefore)
    model = { ...model, recordedThrough: after };
  const text = contributors.serializeContributors(model),
    count = Object.keys(model.files).length;
  if (text !== current) {
    fs.writeFileSync(target, text);
    console.log(`已更新 ${FILE}（${count} 个文件有投稿者记录，记录到 ${short(model.recordedThrough)}）。`);
  } else {
    console.log(`${FILE} 没有变化（${count} 个文件有投稿者记录）。`);
  }
}
try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(`记录投稿者失败：${error.message}`);
  process.exitCode = 1;
}
