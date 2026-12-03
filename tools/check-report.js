'use strict';
// What the checks print, kept apart from the rules (lib/library.js). On the command line the
// output is Simplified Chinese only. On GitHub Actions the same lines are printed, each problem
// is also an annotation on its file, and a summary for the pull request's Checks page is written
// in Chinese first, then English. The rules' own messages stay Chinese, the language
// they are maintained in; the summary adds a short English hint for each kind of problem, keyed
// by its code, so it never has to translate text that may carry a contributor's words.
//
// File names and messages carry text from contributors. Every line is printed with control and
// line-break characters escaped, so nothing a contributor writes can start a line of its own,
// where the runner would read it as a workflow command; in the summary, which GitHub renders as
// Markdown, every punctuation character of that text is escaped as well.
const { LICENSES, DEFAULT_LICENSE } = require('../lib/paths');

const LINE_BREAKING = /[\x00-\x1F\x7F\x85\u{2028}\u{2029}]/gu;
const plain = text => String(text).replace(LINE_BREAKING, c => '\\u' + c.codePointAt(0).toString(16).padStart(4, '0'));
// Workflow command escaping: data escapes % CR LF; properties also escape : and ,.
const data = text => plain(text).replace(/%/g, '%25');
const property = text => data(text).replace(/:/g, '%3A').replace(/,/g, '%2C');
// CommonMark lets a backslash escape any ASCII punctuation; escaping all of it keeps contributor
// text from becoming links, HTML, emphasis or table cells. Backslashes from plain() are escaped too.
const markdown = text => plain(text).replace(/[!-/:-@[-`{-~]/g, c => '\\' + c);

const REPO = 'https://github.com/alexpsz/cheerbook/blob/main/';
const CONTRIBUTING_EN = REPO + 'docs/i18n/en/CONTRIBUTING.md';

// English hints by problem code (lib/library.js). A code ending in ":" matches every code with
// that prefix. Each hint says what is wrong and where the rule is, never more than the message.
// They are escaped in the summary like everything else, so they carry no links.
const HINTS = [
  ['pathNotNFC', 'The file path must be in Unicode NFC form. Retype the folder name (folders created on macOS are sometimes decomposed).'],
  ['path', 'Cheer files go in cheers/<artist>/<title>/<file name>.cheer.json.'],
  ['fileName', `The file name breaks the naming rules (CONTRIBUTING §3): no / \\ : * ? " < > |, control or invisible characters, no trailing space or period, and no Windows reserved names such as CON or NUL.`],
  ['bom', 'Save the file as UTF-8 without a BOM.'],
  ['format:', 'The file fails the format check. The reason code and the place are in the message; see spec §7 (docs/i18n/en/README.md).'],
  ['warning:', 'The format check gave a warning. The library only accepts files without warnings; fix it and submit again.'],
  ['videoFields', 'Each sync video (videos) may only contain platform, id, page, start and kind: no titles, descriptions or URLs (spec §3.6).'],
  ['notShareable', 'This file is for local use only: its permission status, or material from others listed in its sources while it is original, does not allow sharing. Use original only for your own transcription (references may go in credits.references); reposting someone else\'s whole chart needs open-license or consented.'],
  ['license', `This license is not accepted. Use one of ${LICENSES.join(', ')}, or leave credits.license out: your own transcription is then published under ${DEFAULT_LICENSE}.`],
  ['album', 'The album name is too long.'],
  ['authors', 'There are too many authors.'],
  ['folder', 'The file is in the wrong folder. The message names the folder that matches the song\'s title and artist in the file.'],
  ['caseCollision', 'This name differs from an existing one only in letter case, which is the same name on macOS and Windows. Use the existing folder or another file name.'],
  ['notRegularFile', 'Symbolic links and other special files are not allowed here.'],
  ['notCheer', 'Only .cheer.json files go under cheers/: no audio, lyrics or other files.'],
  ['mixPath', 'Files under mix/ go in mix/proposals/<id>.mix.json (general MIX proposals) or mix/artists/<artist>/<id>.mix.json (artist-specific MIX).'],
  ['mix:', 'This MIX file breaks a rule of mix/README.md; the message names the field.'],
  ['duplicate', 'This duplicates the file named in the message, and the library does not keep duplicates. If you are updating or replacing that file, do as the Chinese message says.'],
  ['sameSongSameAuthor', 'The same author already has a version of this song (named in the message). If this is an update, consider replacing the old file.'],
  ['contributors', 'contributors.json has a problem.'],
  ['mixLibrary', 'The built-in MIX library (spec/mix-library.json) has a problem.'],
];

function hint(code) {
  const text = String(code || '');
  for (const [key, english] of HINTS) {
    if (key.endsWith(':') ? text.startsWith(key) : text === key) return english;
  }
  return 'See the Chinese message.';
}

const countsChinese = ({ entries, mixes, proposals }) =>
  `${entries.length} 个应援文件，${mixes.length} 条艺人专属 MIX，${proposals.length} 条通用 MIX 提议`;
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const countsEnglish = ({ entries, mixes, proposals }) =>
  `${plural(entries.length, 'cheer file', 'cheer files')}, ${plural(mixes.length, 'artist-specific MIX', 'artist-specific MIXes')}, ${plural(proposals.length, 'general MIX proposal', 'general MIX proposals')}`;

// The last line of the command-line output, in Chinese.
function resultLine(result) {
  const { problems } = result;
  return problems.length
    ? `检查未通过：${problems.length} 个问题（通过的：${countsChinese(result)}）。`
    : `检查通过：${countsChinese(result)}，MIX 库无问题。`;
}

// The same, in English, printed after it on GitHub Actions only.
function resultLineEnglish(result) {
  const { problems } = result;
  return problems.length
    ? `Check failed: ${plural(problems.length, 'problem', 'problems')} (checked: ${countsEnglish(result)}).`
    : `Check passed: ${countsEnglish(result)}; the MIX library has no problems.`;
}

// Lines for standard output: one per problem and notice, then the result.
function consoleLines(result, { annotate = false } = {}) {
  const lines = [];
  for (const [list, mark, level] of [[result.problems, '✗', 'error'], [result.notices, '·', 'notice']]) {
    for (const found of list) {
      lines.push(`${mark} ${plain(found.file)}：${plain(found.message)}`);
      if (annotate) lines.push(`::${level} file=${property(found.file)}::${data(found.message)}`);
    }
  }
  lines.push(resultLine(result));
  if (annotate) lines.push(resultLineEnglish(result));
  return lines;
}

const MAX_ROWS = 200;

function rows(list) {
  const shown = list.slice(0, MAX_ROWS).map(found =>
    `| ${markdown(found.file)} | ${markdown(found.message)}<br>${markdown(hint(found.code))} |`);
  if (list.length > MAX_ROWS) {
    const rest = list.length - MAX_ROWS;
    shown.push(`| … | 另有 ${rest} 条未列出，见日志。<br>${rest} more not listed; see the log. |`);
  }
  return shown;
}

// Markdown for the job summary ($GITHUB_STEP_SUMMARY): Chinese first, then English.
function summary(result) {
  const { problems, notices } = result;
  const out = [];
  if (problems.length) {
    out.push('## 检查未通过 · Check failed', '',
      `${problems.length} 个问题，修改下面列出的文件后再提交即可（通过的：${countsChinese(result)}）。`, '',
      `${plural(problems.length, 'problem', 'problems')}. Fix the files listed below and push again (checked: ${countsEnglish(result)}).`, '',
      '| 文件 · File | 问题 · Problem |', '| --- | --- |', ...rows(problems), '');
  } else {
    out.push('## 检查通过 · Check passed', '',
      `${countsChinese(result)}，MIX 库无问题。`, '',
      `${countsEnglish(result)}; the MIX library has no problems.`, '');
  }
  if (notices.length) {
    out.push('### 提示 · Notes', '', '| 文件 · File | 提示 · Note |', '| --- | --- |', ...rows(notices), '');
  }
  out.push('每条问题的中文说明为准；英文是按问题类型给的提示。',
    `The Chinese description of each problem is authoritative; the English line is a hint for that kind of problem. Submission guide: ${CONTRIBUTING_EN}`, '');
  return out.join('\n');
}

module.exports = { plain, data, property, markdown, hint, resultLine, resultLineEnglish, consoleLines, summary, HINTS };
