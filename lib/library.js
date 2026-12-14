'use strict'; // Apply CONTRIBUTING.md and docs/review.md. Keep Chinese messages and stable issue codes for translation.
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto'),
  cheer = require('./cheer');
const mixes = require('./mixes'),
  { readContributors } = require('./contributors');
const {
  LIBRARY_DIR,
  LICENSES,
  DEFAULT_LICENSE,
  NAME_LIMIT,
  ALBUM_LIMIT,
  AUTHOR_LIMIT,
  RESERVED,
  quote,
  nameKey,
  folderName,
  expectedFolder,
  licenseOf: writtenLicense,
} = require('./paths');
const sha256 = bytes => crypto.hash('sha256', bytes);
const VIDEO_FIELDS = ['platform', 'id', 'page', 'start', 'kind'];
const problem = (code, file, message, params) => (params ? { code, file, message, params } : { code, file, message });
/** The licence a shared file is published under (`paths.licenseOf`), without the blanks around it. */
function licenseOf(credits) {
  const license = writtenLicense(credits);
  return license === null ? null : cheer.trimmed(license);
}
function inspectFile(bytes) {
  // Uploads choose a destination from the song. Keep its original bytes and diagnostics together.
  const result = cheer.parse(bytes, { includeSource: true }),
    license = result.valid ? licenseOf(result.chart.credits) : null;
  return { ...result, license, problemsFor: file => fileProblems(file, bytes, result, license) };
}
function checkNFC(file, problems) {
  if (file !== file.normalize('NFC'))
    problems.push(
      problem(
        'pathNotNFC',
        file,
        '文件路径须为 Unicode NFC 形式（在 macOS 上新建的文件夹名偶尔会是分解形式，请重新输入文件夹名）。'
      )
    );
}
function fileProblems(file, bytes, result, license) {
  const problems = [],
    add = (code, message, params) => problems.push(problem(code, file, message, params));
  const parts = file.split('/');
  checkNFC(file, problems);
  if (parts.length !== 4 || parts[0] !== LIBRARY_DIR || !parts[3].endsWith('.cheer.json')) {
    add('path', '应援文件须放在 cheers/<艺人>/<歌名>/<文件名>.cheer.json。');
  } else {
    const base = parts[3].slice(0, -'.cheer.json'.length);
    if (
      base === '' ||
      [...base].length > NAME_LIMIT ||
      base !== cheer.trimmed(base) ||
      /[\u0000-\u001F\u007F/\\:*?"<>|\p{Cf}]/u.test(base) ||
      /[. ]$/u.test(base) ||
      RESERVED.test(base)
    )
      add(
        'fileName',
        `文件名须为 1–${NAME_LIMIT} 个字，不含 / \\ : * ? " < > | 与控制字符或不可见字符，不以空格或句点结尾，也不能是 CON、NUL 等 Windows 保留名。`,
        { limit: NAME_LIMIT }
      );
  }
  if (cheer.hasBOM(bytes)) add('bom', '文件开头不能有 BOM（以 UTF-8 无 BOM 保存）。');
  if (!result.valid) {
    for (const found of result.errors) {
      const detail = found.detail === undefined ? '' : `（${quote(found.detail)}）`;
      add(
        'format:' + found.code,
        `格式检查未通过：${found.code}${detail}，位置 ${found.path ? quote(found.path) : '整个文件'}。规则见 spec/README.md §7。`
      );
    }
    return problems;
  }
  for (const found of result.warnings)
    add(
      'warning:' + found.code,
      `格式警告 ${found.code}，位置 ${quote(found.path)}。社区库只收没有警告的文件，请修正后再提交。`
    );
  const { chart, source: written } = result,
    { credits } = chart;
  // A video entry holds only the format's five fields, so no title, note or address travels
  // with a published file (the submission service refuses any field outside the format already).
  if (
    Array.isArray(written.videos) &&
    written.videos.some(
      video => video && typeof video === 'object' && Object.keys(video).some(key => !VIDEO_FIELDS.includes(key))
    )
  )
    add(
      'videoFields',
      '对时视频（videos）每一项只能写 platform、id、page、start、kind，不能附带标题、说明或网址（spec/README.md §3.6）。'
    );
  if (result.sharing !== 'shareable')
    add(
      'notShareable',
      `授权状态为 ${quote(credits.permission)}${credits.permission === 'original' ? '，但来源里有他人的材料' : ''}，这样的文件只能在本机使用，社区库不收。自己记录的版本用 original，参考资料可选填在 credits.references；转载他人整份谱须有开放许可（open-license）或原作者同意（consented）。`,
      { permission: quote(credits.permission), ...(credits.permission === 'original' ? { variant: 'original' } : {}) }
    );
  if (credits.license !== undefined && !LICENSES.includes(license))
    add(
      'license',
      `许可 ${quote(credits.license)} 不在社区库接受的范围内（${LICENSES.join('、')}）。不写 license 时，自己听写的文件按 ${DEFAULT_LICENSE} 发布。`,
      { license: quote(credits.license) }
    );
  if (chart.song.album !== undefined && cheer.length(chart.song.album) > ALBUM_LIMIT)
    add('album', `专辑名最多 ${ALBUM_LIMIT} 个字。`, { limit: ALBUM_LIMIT });
  if (credits.authors.length > AUTHOR_LIMIT) add('authors', `作者最多 ${AUTHOR_LIMIT} 位。`, { limit: AUTHOR_LIMIT });
  if (parts.length === 4 && parts[0] === LIBRARY_DIR) {
    const folder = expectedFolder(chart.song),
      actual = file.slice(0, file.lastIndexOf('/'));
    // A folder that differs only in case is the same folder on macOS and Windows.
    if (actual !== folder && nameKey(actual) !== nameKey(folder))
      add('folder', `按文件里的歌名与艺人，应放在 ${quote(folder + '/')} 下。`, { folder: quote(folder + '/') });
  }
  return problems;
}
function checkFile(file, bytes, onFile = null) {
  // Only accepted repository files need an index entry and a digest.
  const { chart, source, license, problemsFor } = inspectFile(bytes),
    problems = problemsFor(file);
  if (problems.length) return { problems };
  const { credits } = chart;
  onFile?.(file, bytes, source);
  return {
    problems,
    entry: {
      path: file,
      sha256: sha256(bytes),
      song: { ...chart.song }, // The reader has already selected the song fields defined by the format.
      authors: credits.authors.map(author => author.name),
      ...indexNote(credits),
      permission: credits.permission,
      license,
      members: chart.members.length,
      events: chart.events.length,
      ...indexVideos(chart),
      ...(typeof chart.language === 'string' ? { language: chart.language } : {}),
    },
    chart,
  }; // Optional cheer language (spec/README.md §3.1.1).
}
function indexNote(credits) {
  return typeof credits.note === 'string' && !cheer.isBlank(credits.note) ? { note: credits.note } : {};
}
function indexVideos(chart) {
  // Publish distinct video platforms in the index, never the video IDs.
  const platforms = [...new Set((chart.videos || []).map(video => video.platform))];
  return platforms.length ? { videoPlatforms: platforms } : {};
}
function stable(value) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(stable);
  const sorted = Object.create(null); // Unknown chart fields may include __proto__.
  for (const key of Object.keys(value).sort()) sorted[key] = stable(value[key]);
  return sorted;
}
// Timeline identity ignores credits, video, formatting and property order.
const fingerprint = ({ song, offset, members, events }) =>
  sha256(JSON.stringify(stable({ song, offset, members, events })));
/** Return root-relative paths in sorted order. List links and special files separately, never follow them. */
function libraryEntries(root, dir = LIBRARY_DIR) {
  const files = [],
    others = [],
    walk = relative => {
      for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
        const child = relative + '/' + entry.name;
        if (entry.isSymbolicLink()) others.push(child);
        // A folder named like a contribution (for example a submodule put where a file was) is never a file.
        else if (entry.isDirectory()) {
          if (/\.(cheer|mix)\.json$/i.test(entry.name)) others.push(child);
          else walk(child);
        } else if (entry.isFile()) files.push(child);
        else others.push(child);
      }
    };
  const top = fs.lstatSync(path.join(root, dir), { throwIfNoEntry: false });
  if (top && top.isSymbolicLink()) others.push(dir);
  else if (top && top.isDirectory()) walk(dir);
  return { files: files.sort(), others: others.sort() };
}
function prefixes(file) {
  const names = [];
  for (let i = file.indexOf('/'); i !== -1; i = file.indexOf('/', i + 1)) names.push(file.slice(0, i));
  names.push(file);
  return names;
}
/** Reject symlinks in every path component so a build cannot publish files outside the repository. */ function regularFile(
  root,
  relative
) {
  for (const part of prefixes(relative)) {
    const stat = fs.lstatSync(path.join(root, part), { throwIfNoEntry: false }),
      last = part.length === relative.length,
      ok = last ? stat?.isFile() : stat?.isDirectory();
    if (!ok)
      throw Object.assign(new Error(`${part} 不是普通${last ? '文件' : '文件夹'}（不能是符号链接）。`), {
        code: 'notRegularFile',
      });
  }
}
function readBytes(root, file) {
  regularFile(root, file);
  return fs.readFileSync(path.join(root, file));
}
function rememberFirst(seen, key, file) {
  if (seen.has(key)) return seen.get(key);
  seen.set(key, file);
}
function duplicate(problems, seen, key, file, reason) {
  const first = rememberFirst(seen, key, file);
  if (first !== undefined) problems.push(problem('duplicate', file, `与 ${quote(first)} ${reason}`));
  return first !== undefined;
}
const caseCollisions = files => pathProblems(files, []);
/** List special files first, then case collisions on macOS and Windows in path order. */ function pathProblems(
  files,
  others,
  message
) {
  const problems = others.map(file => problem('notRegularFile', file, message)),
    spellings = new Map();
  for (const file of files)
    for (const prefix of prefixes(file).slice(1)) {
      const first = rememberFirst(spellings, nameKey(prefix), prefix);
      if (first === undefined || first === prefix) continue;
      problems.push(
        problem(
          'caseCollision',
          file,
          `${quote(prefix)} 与已有的 ${quote(first)} 只差大小写，在 macOS 与 Windows 上是同一个名字；请放进已有的文件夹或换一个文件名。`
        )
      );
      break;
    }
  return problems;
}
function readMixContributions(root, library, onArtistMix) {
  // Check against the proposed library so accepting a MIX cannot create duplicates.
  const proposals = [],
    records = [],
    seen = new Map(),
    { files, others } = libraryEntries(root, mixes.MIX_DIR);
  const problems = pathProblems(files, others, 'mix/ 下不能有符号链接、以 .mix.json 结尾的文件夹或其他特殊文件。');
  const today = new Date(Date.now() + 14 * 3600 * 1000).toISOString().slice(0, 10); // UTC+14 includes every contributor's local date.
  const read = { artist: [], proposal: [] },
    artistTexts = new Map();
  function rejected(file, errors) {
    for (const { field, message } of errors) problems.push(problem('mix:' + (field || 'file'), file, message));
    return errors.length > 0;
  }
  for (const file of files) {
    if (file === mixes.MIX_DIR + '/README.md') continue;
    const parts = file.split('/'),
      kind =
        parts.length === 3 && parts[1] === 'proposals' && file.endsWith(mixes.SUFFIX)
          ? 'proposal'
          : parts.length === 4 && parts[1] === 'artists' && file.endsWith(mixes.SUFFIX)
            ? 'artist'
            : null;
    if (!kind) {
      problems.push(
        problem(
          'mixPath',
          file,
          `mix/ 下只放 ${mixes.PROPOSALS_DIR}/<编号>${mixes.SUFFIX}（通用 MIX 提议）与 ${mixes.ARTISTS_DIR}/<艺人>/<编号>${mixes.SUFFIX}（艺人专属 MIX）。`
        )
      );
      continue;
    }
    checkNFC(file, problems);
    const bytes = readBytes(root, file),
      { value, problems: errors } = mixes.readFile(bytes);
    if (errors && rejected(file, errors)) continue;
    read[kind].push({ file, bytes, value });
    if (kind === 'artist' && typeof value?.text === 'string') rememberFirst(artistTexts, value.text, file);
  }
  const pending = library && (read.proposal.length || read.artist.length) ? new mixes.ChantIndex(library) : null;
  for (const { file, value } of read.proposal) {
    const found = mixes.proposalProblems(value, { file, library: pending, today });
    if (artistTexts.has(value?.text))
      found.push({
        field: 'text',
        message: `与艺人专属 MIX ${quote(artistTexts.get(value.text))} 的口号相同；属于某个组合的口号不进内置库。`,
      });
    if (rejected(file, found)) continue;
    proposals.push({ path: file, proposal: value });
    if (pending) pending.add(value);
  }
  const acceptedLibrary =
    library && proposals.length
      ? mixes.acceptProposals(
          library,
          proposals.map(item => item.proposal)
        )
      : library;
  for (const { file, bytes, value } of read.artist) {
    const found = mixes.artistMixProblems(value, { file, library: pending });
    if (rejected(file, found)) continue;
    const key = nameKey(path.posix.dirname(file)) + '\n' + value.text; // The same chant twice for one artist is one MIX.
    if (duplicate(problems, seen, key, file, '是同一位艺人的同一句口号。如是更新，请修改原文件。')) continue;
    onArtistMix?.(file, bytes, value);
    records.push({
      path: file,
      sha256: sha256(bytes),
      artist: value.artist,
      ...(value.songs !== undefined ? { songs: value.songs } : {}),
      id: value.id,
      name: value.name,
      kind: value.kind,
      text: value.text,
      authors: value.credits.authors.map(author => author.name),
      permission: value.credits.permission,
      license: mixes.licenseOf(value.credits),
    });
  }
  return { checked: { problems, proposals, mixes: records }, acceptedLibrary };
}
const checkMixContributions = (root, library) => readMixContributions(root, library).checked;
// Problems fail the check. Notices flag the same song and author for review. Pass accepted charts
// to onChart and each checked download's original bytes and decoded JSON to onFile.
// lib/ reads only the files under root. A repository that keeps some charts in another form restores them
// in its Node tools (tools/library-sources.js) and passes them in: `charts` maps more cheers/ paths, none of them under
// root, to their bytes.
function checkLibrary(root, onChart, onFile = null, { charts = new Map() } = {}) {
  const notices = [],
    entries = [],
    seen = new Map(),
    group = cheer.memo(() => []);
  const { files, others } = libraryEntries(root);
  if (charts.size) {
    files.push(...charts.keys());
    files.sort();
  }
  const problems = pathProblems(files, others, 'cheers/ 下不能有符号链接或其他特殊文件。');
  for (const file of files) {
    if (file === LIBRARY_DIR + '/README.md') continue;
    if (!file.endsWith('.cheer.json')) {
      problems.push(problem('notCheer', file, 'cheers/ 下只放 .cheer.json 应援文件（不收音频、歌词或其他文件）。'));
      continue;
    }
    const bytes = charts.get(file) ?? readBytes(root, file),
      checked = checkFile(file, bytes, onFile);
    problems.push(...checked.problems);
    if (!checked.entry) continue;
    if (
      duplicate(
        problems,
        seen,
        fingerprint(checked.chart),
        file,
        '的时间轴相同（可能只差署名或工具）。社区库不重复收录；如果是替换旧文件，请同时删除旧文件。'
      )
    )
      continue;
    // A notice needs a shared author and matching metadata, ISRC or catalog ID. None of the song keys contains a newline.
    const { song, authors } = checked.entry,
      title = cheer.normalizedName(song.title),
      candidates = new Set();
    const keys = [
      title && title + '/' + cheer.normalizedName(song.artist),
      song.isrc && 'isrc:' + song.isrc,
      song.appleMusicID && 'id:' + song.appleMusicID,
    ].filter(Boolean);
    for (const author of new Set(authors))
      for (const key of keys) {
        const indices = group(key + '\n' + author);
        for (const index of indices) candidates.add(index);
        indices.push(entries.length);
      }
    for (const index of [...candidates].sort((a, b) => a - b)) {
      const other = entries[index];
      if (cheer.matchSong(other.song, song))
        notices.push(
          problem(
            'sameSongSameAuthor',
            file,
            `同一作者已有这首歌的版本：${quote(other.path)}。如是更新，请考虑替换旧文件。`
          )
        );
    }
    entries.push(checked.entry);
    onChart?.(file, bytes, checked.chart);
  }
  const mixLibrary = readMixLibrary(root);
  problems.push(...mixLibrary.problems);
  if (mixLibrary.library) onFile?.('spec/mix-library.json', mixLibrary.bytes, mixLibrary.library);
  const { checked: contributions } = readMixContributions(root, mixLibrary.library, onFile);
  problems.push(...contributions.problems);
  const recordFile = 'contributors.json'; // Ownership controls whose edits can merge. A damaged record must fail the check.
  if (fs.lstatSync(path.join(root, recordFile), { throwIfNoEntry: false })) {
    try {
      readContributors(readBytes(root, recordFile).toString('utf8'));
    } catch (error) {
      problems.push(problem('contributors', recordFile, `投稿者记录有问题：${quote(error.message)}`));
    }
  }
  return { problems, notices, entries, proposals: contributions.proposals, mixes: contributions.mixes };
}
/** Hash the path alone so shared links survive file edits. */ const shareId = file => sha256(String(file)).slice(0, 8);
const buildIndex = (entries, mixRecords = [], songPages = null) => ({
  format: 'cheerbook-index',
  version: 1, // Encoded paths keep collision suffixes.
  description:
    "Every cheer file (cheers/) and artist MIX (mix/artists/) in CheerBook, generated by tools/build-site.js when the website is built. Paths are relative to the site root and to the repository root. A cheer's songPage, when present, is the address of its song's page on the site, percent-encoded and starting at the site root.",
  count: entries.length,
  cheers: entries.map(entry => {
    const songPage = songPages?.get(entry.path);
    return { ...entry, share: shareId(entry.path), ...(typeof songPage === 'string' && songPage ? { songPage } : {}) };
  }),
  mixes: mixRecords,
});
const MIX_ISSUES = {
  format: 'format / version 不对',
  license: 'license 须为 CC0-1.0',
  credit: '缺少 credit',
  date: 'retrieved 不是真实日期',
  sourceURLs: 'sources 须至少一项，且都是 http(s) 链接',
  entries: '缺少 entries',
  object: '不是对象',
  id: 'id 格式不对',
  duplicateID: 'id 重复',
  name: 'name 为空',
  kind: 'kind 须为 mix 或 call',
  text: 'text 为空、名字空位不对或超长',
  romaji: 'romaji 为空',
  bars: 'bars 须为 [最少, 最多] 且 1 ≤ 最少 ≤ 最多',
  positions: 'positions 含未知位置',
  sources: 'sources 须至少两个、不重复且都在文件头中',
  note: 'note 须为字符串',
  readingNote: 'readingNote 须为字符串',
  retrieved: 'retrieved 须为真实日期',
  readings: 'readings 须有 kana 与 romaji，且与 text 的词数对得上',
};
function readMixLibrary(root) {
  // The player may skip malformed entries. Community checks must reject any library that would lose one.
  const file = 'spec/mix-library.json',
    problems = [],
    add = message => problems.push(problem('mixLibrary', file, message));
  let library, bytes;
  try {
    bytes = readBytes(root, file);
    library = JSON.parse(bytes.toString('utf8')) ?? {};
  } catch (error) {
    add(error.code === 'notRegularFile' ? error.message : '不是有效的 JSON。');
    return { problems, library: null };
  }
  cheer.mixLibrary.inspectLibrary(library, (code, entry, index) => {
    const prefix = index === undefined ? '' : `条目 ${typeof entry?.id === 'string' ? entry.id : '#' + index}：`;
    add(prefix + MIX_ISSUES[code] + '。');
  });
  return { problems, library: problems.length ? null : library, bytes };
}
const checkMixLibrary = root => readMixLibrary(root).problems;
module.exports = {
  LIBRARY_DIR,
  LICENSES,
  DEFAULT_LICENSE,
  folderName,
  expectedFolder,
  nameKey,
  quote,
  prefixes,
  regularFile,
  readBytes,
  caseCollisions,
  inspectFile,
  checkFile,
  checkLibrary,
  checkMixContributions,
  readMixContributions,
  buildIndex,
  shareId,
  checkMixLibrary,
  readMixLibrary,
  fingerprint,
  libraryEntries,
};
