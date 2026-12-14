'use strict'; // Escape logs, annotations and Markdown because newlines can start workflow commands. Derive English hints from issue codes.
const fs = require('node:fs'),
  { LICENSES, DEFAULT_LICENSE } = require('../lib/paths');
const LINE_BREAKING = /[\x00-\x1F\x7F\x85\u{2028}\u{2029}]/gu;
const plain = text => String(text).replace(LINE_BREAKING, c => '\\u' + c.codePointAt(0).toString(16).padStart(4, '0'));
// Workflow command escaping: data escapes % CR LF; properties also escape : and ,.
const data = text => plain(text).replace(/%/g, '%25'),
  property = text => data(text).replace(/:/g, '%3A').replace(/,/g, '%2C');
// Escape all ASCII punctuation, including backslashes from plain(), to keep submitted Markdown inert.
const markdown = text => plain(text).replace(/[!-/:-@[-`{-~]/g, c => '\\' + c);
const REPO = 'https://github.com/alexpsz/cheerbook/blob/main/',
  CONTRIBUTING_EN = REPO + 'docs/i18n/en/CONTRIBUTING.md';
const HINTS = [
  // A trailing colon matches a family of issue codes. Keep hints link-free for the escaped summary.
  [
    'pathNotNFC',
    'The file path must be in Unicode NFC form. Retype the folder name (folders created on macOS are sometimes decomposed).',
  ],
  ['path', 'Cheer files go in cheers/<artist>/<title>/<file name>.cheer.json.'],
  [
    'fileName',
    `The file name breaks the naming rules (CONTRIBUTING §3): no / \\ : * ? " < > |, control or invisible characters, no trailing space or period, and no Windows reserved names such as CON or NUL.`,
  ],
  ['bom', 'Save the file as UTF-8 without a BOM.'],
  [
    'format:',
    'The file fails the format check. The reason code and the place are in the message; see spec §7 (docs/i18n/en/README.md).',
  ],
  [
    'warning:',
    'The format check gave a warning. The library only accepts files without warnings; fix it and submit again.',
  ],
  [
    'videoFields',
    'Each sync video (videos) may only contain platform, id, page, start and kind: no titles, descriptions or URLs (spec §3.6).',
  ],
  [
    'notShareable',
    "This file is for local use only: its permission status, or material from others listed in its sources while it is original, does not allow sharing. Use original only for your own transcription (references may go in credits.references); reposting someone else's whole chart needs open-license or consented.",
  ],
  [
    'license',
    `This license is not accepted. Use one of ${LICENSES.join(', ')}, or leave credits.license out: your own transcription is then published under ${DEFAULT_LICENSE}.`,
  ],
  ['album', 'The album name is too long.'],
  ['authors', 'There are too many authors.'],
  [
    'folder',
    "The file is in the wrong folder. The message names the folder that matches the song's title and artist in the file.",
  ],
  [
    'caseCollision',
    'This name differs from an existing one only in letter case, which is the same name on macOS and Windows. Use the existing folder or another file name.',
  ],
  ['notRegularFile', 'Symbolic links and other special files are not allowed here.'],
  ['notCheer', 'Only .cheer.json files go under cheers/: no audio, lyrics or other files.'],
  [
    'mixPath',
    'Files under mix/ go in mix/proposals/<id>.mix.json (general MIX proposals) or mix/artists/<artist>/<id>.mix.json (artist-specific MIX).',
  ],
  ['mix:', 'This MIX file breaks a rule of mix/README.md; the message names the field.'],
  [
    'duplicate',
    'This duplicates the file named in the message, and the library does not keep duplicates. If you are updating or replacing that file, do as the Chinese message says.',
  ],
  [
    'sameSongSameAuthor',
    'The same author already has a version of this song (named in the message). If this is an update, consider replacing the old file.',
  ],
  ['contributors', 'contributors.json has a problem.'],
  ['mixLibrary', 'The built-in MIX library (spec/mix-library.json) has a problem.'],
];
function hint(code) {
  const text = String(code || '');
  for (const [key, english] of HINTS) if (key.endsWith(':') ? text.startsWith(key) : text === key) return english;
  return 'See the Chinese message.';
}
const countsChinese = ({ entries, mixes, proposals }) =>
  `${entries.length} 个应援文件，${mixes.length} 条艺人专属 MIX，${proposals.length} 条通用 MIX 提议`;
const plural = (count, one, many = one + 's') => `${count} ${count === 1 ? one : many}`;
const countsEnglish = ({ entries, mixes, proposals }) =>
  `${plural(entries.length, 'cheer file')}, ${plural(mixes.length, 'artist-specific MIX', 'artist-specific MIXes')}, ${plural(proposals.length, 'general MIX proposal')}`;
const passedChinese = result => `${countsChinese(result)}，MIX 库无问题。`,
  passedEnglish = result => `${countsEnglish(result)}; the MIX library has no problems.`;
const resultLine = result =>
  result.problems.length
    ? `检查未通过：${result.problems.length} 个问题（通过的：${countsChinese(result)}）。`
    : '检查通过：' + passedChinese(result);
const resultLineEnglish = result =>
  result.problems.length
    ? `Check failed: ${plural(result.problems.length, 'problem')} (checked: ${countsEnglish(result)}).`
    : 'Check passed: ' + passedEnglish(result);
function consoleLines(result, { annotate = false } = {}) {
  const lines = [];
  for (const [list, mark, level] of [
    [result.problems, '✗', 'error'],
    [result.notices, '·', 'notice'],
  ])
    for (const found of list) {
      lines.push(`${mark} ${plain(found.file)}：${plain(found.message)}`);
      if (annotate) lines.push(`::${level} file=${property(found.file)}::${data(found.message)}`);
    }
  lines.push(resultLine(result));
  if (annotate) lines.push(resultLineEnglish(result));
  return lines;
}
const MAX_ROWS = 200;
function rows(list, heading) {
  const shown = list
    .slice(0, MAX_ROWS)
    .map(found => `| ${markdown(found.file)} | ${markdown(found.message)}<br>${markdown(hint(found.code))} |`);
  if (list.length > MAX_ROWS) {
    const rest = list.length - MAX_ROWS;
    shown.push(`| … | 另有 ${rest} 条未列出，见日志。<br>${rest} more not listed; see the log. |`);
  }
  return [`| 文件 · File | ${heading} |`, '| --- | --- |', ...shown, ''];
}
function summary(result) {
  const { problems, notices } = result,
    out = [];
  if (problems.length) {
    out.push(
      '## 检查未通过 · Check failed',
      '',
      `${problems.length} 个问题，修改下面列出的文件后再提交即可（通过的：${countsChinese(result)}）。`,
      '',
      `${plural(problems.length, 'problem')}. Fix the files listed below and push again (checked: ${countsEnglish(result)}).`,
      '',
      ...rows(problems, '问题 · Problem')
    );
  } else {
    out.push('## 检查通过 · Check passed', '', passedChinese(result), '', passedEnglish(result), '');
  }
  if (notices.length) out.push('### 提示 · Notes', '', ...rows(notices, '提示 · Note'));
  out.push(
    '每条问题的中文说明为准；英文是按问题类型给的提示。',
    `The Chinese description of each problem is authoritative; the English line is a hint for that kind of problem. Submission guide: ${CONTRIBUTING_EN}`,
    ''
  );
  return out.join('\n');
}
/** The log still carries every result if the optional job summary cannot be written. */ function appendSummary(
  render,
  onError
) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  try {
    fs.appendFileSync(file, render() + '\n');
  } catch (error) {
    onError?.(error);
  }
}
module.exports = {
  appendSummary,
  plural,
  plain,
  data,
  property,
  markdown,
  hint,
  resultLine,
  resultLineEnglish,
  consoleLines,
  summary,
  HINTS,
};
