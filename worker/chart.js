import { Validator } from '@cfworker/json-schema';
import schema from '../spec/cheer.schema.json' with { type: 'json' };
import cheer from '../lib/cheer.js';
import paths from '../lib/paths.js';
import library from '../lib/library.js';
import i18n from '../lib/i18n.js';
import lyrics from '../lib/lyrics.js';
import messages from '../lib/messages.js';
import { boundedText, reject, SubmissionError } from './common.js';
const validationSchema = structuredClone(schema); // Draft 2020-12 dates are annotations. Defer calendar checks to the community reader.
delete validationSchema.$defs.source.properties.retrieved.format;
const validator = new Validator(validationSchema, '2020-12'),
  encoder = new TextEncoder();
export const validateSchema = chart => validator.validate(chart).valid;
function publicSubmitter(nickname, contact = '') {
  if (!paths.submitterName(nickname)) reject(422, 'nickname', '请填写单行公开昵称，最多 64 个字。');
  if (typeof contact !== 'string' || contact.length > 300 || /[\p{C}\s]/u.test(contact))
    reject(422, 'contact', '联系方式请填公开 HTTPS 主页或 X 的 @用户名。');
  const name = nickname.trim();
  if (!contact) return { name };
  if (/^@[A-Za-z0-9_]{1,15}$/.test(contact)) return { name, url: 'https://x.com/' + contact.slice(1) };
  let url;
  try {
    url = new URL(contact);
  } catch {
    /* handled below */
  }
  if (!url || url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.'))
    reject(422, 'contact', '联系方式请填公开 HTTPS 主页或 X 的 @用户名。');
  return { name, url: url.href };
}
function knownFields(value, rule) {
  // The reader permits extensions. For uploads allow only schema fields to avoid exposing local data.
  if (value === null || typeof value !== 'object') return true;
  if (Array.isArray(rule.anyOf)) return rule.anyOf.some(option => knownFields(value, option));
  if (rule.$ref) rule = schema.$defs[rule.$ref.split('/').pop()];
  if (Array.isArray(value)) return rule.items && value.every(child => knownFields(child, rule.items));
  return Object.entries(value).every(
    ([key, child]) => rule.properties && Object.hasOwn(rule.properties, key) && knownFields(child, rule.properties[key])
  );
}
function requireShareable(file, path) {
  // Keep the library's first refusal, with the reader's exact location for a format error or warning.
  const [problem] = file.problemsFor(path);
  if (!problem) return;
  if (/^(format|warning):/.test(problem.code))
    reject(422, 'issue', problem.message, { issue: (file.errors || file.warnings)[0] });
  reject(422, problem.code, problem.message, problem.params ? { params: problem.params } : {});
}
export function submission(input) {
  if (typeof input.chart !== 'string') reject(400, 'chartMissing', '缺少应援文件。');
  const bytes = encoder.encode(input.chart);
  if (bytes.length > cheer.MAX_BYTES) reject(413, 'chartTooLarge', '应援文件不能超过 512 KiB。');
  if (input.rightsConfirmed !== true) reject(422, 'rightsNotConfirmed', '请先确认投稿授权、公开署名与文件不含歌词。');
  const submittedBy = publicSubmitter(input.nickname, input.contact),
    parsed = library.inspectFile(bytes);
  if (!parsed.valid) reject(422, 'issue', messages.issueMessage(parsed.errors[0]), { issue: parsed.errors[0] });
  // The encoder replaces lone surrogates. Preserve them for the final file check instead of silently publishing replacements.
  const chart = input.chart.isWellFormed() ? parsed.source : JSON.parse(input.chart.replace(/^\uFEFF/, ''));
  if (!validateSchema(chart)) reject(422, 'schema', '应援文件不符合公开 JSON Schema，请用制作页检查后重试。');
  if (!knownFields(chart, schema))
    reject(422, 'unknownFields', '文件含当前投稿格式以外的字段，请从编辑器导出分享文件后重试。');
  const target = input.target;
  if (
    target != null &&
    (!target ||
      typeof target.path !== 'string' ||
      typeof target.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(target.sha256))
  )
    reject(422, 'targetInvalid', '修改已有文件时须提供社区文件路径和原始 SHA-256。');
  const folder = paths.expectedFolder(parsed.chart.song);
  const path = target?.path ?? folder + '/' + paths.folderName(submittedBy.name) + '.cheer.json',
    parts = path.split('/');
  const unsafe =
    parts.length !== 4 ||
    parts[0] !== 'cheers' ||
    parts.some(part => !part || part === '.' || part === '..' || /[\\\p{C}]/u.test(part));
  if (unsafe) reject(422, 'pathUnsafe', '只能投稿到这首歌的 cheers 路径。');
  requireShareable(parsed, path);
  const locale = i18n.LOCALES.includes(input.locale) ? input.locale : null;
  const expected = target?.sha256 ?? null,
    result = { path, chart: parsed.chart, submittedBy, expected, locale };
  if (!expected) return { ...result, content: signed(chart, path, submittedBy) };
  const named = JSON.stringify({ ...chart, submittedBy }, null, 2) + '\n'; // Keep original credits. Sender signatures identify old branches only.
  return { ...result, content: signed(chart, path, null), named, sign: by => signedKeeping(chart, path, by) };
}
// The change itself has passed every check without a credit, so a credit refused now is the original's
// (written under older rules): the sender is not told it is theirs. A file made too large stays too large.
function signedKeeping(chart, path, credit) {
  try {
    return signed(chart, path, credit);
  } catch (error) {
    if (credit && error instanceof SubmissionError && error.code !== 'signedTooLarge')
      reject(409, 'originalCreditUnreadable', '原文件的投稿署名无法读取，无法保留，请联系维护者。');
    throw error;
  }
}
/** The file as published: `chart` credited to `by` (none when null), checked again in full. */
export function signed(chart, path, by) {
  const copy = { ...chart };
  if (by) copy.submittedBy = by;
  else delete copy.submittedBy;
  const content = JSON.stringify(copy, null, 2) + '\n',
    enriched = encoder.encode(content);
  if (enriched.length > cheer.MAX_BYTES)
    reject(413, 'signedTooLarge', '附上公开署名后的应援文件超过 512 KiB，请缩小文件。');
  if (!validateSchema(copy)) reject(422, 'submitterSchema', '公开署名不符合应援文件格式。');
  requireShareable(library.inspectFile(enriched), path);
  return content;
}
export function originalOf(bytes) {
  // Older originals may start with up to two byte order marks. Ambiguous credits must never be overwritten.
  const { value: file, unreadable, notJSON, duplicate } = cheer.readJSON(bytes, { objectOnly: true, maxBOM: 2 });
  if (unreadable || notJSON) reject(409, 'originalUnreadable', '原文件无法读取，请联系维护者。');
  if (duplicate) reject(409, 'originalAmbiguous', '原文件里有重复的项目，无法确定原署名，请联系维护者。');
  const value = file.submittedBy;
  let credit = null;
  if (value !== undefined && value !== null) {
    const readable =
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).every(key => key === 'name' || key === 'url') &&
      typeof value.name === 'string' &&
      value.name.trim() !== '' &&
      (value.url === undefined || value.url === null || typeof value.url === 'string');
    if (!readable) reject(409, 'originalCreditUnreadable', '原文件的投稿署名无法读取，无法保留，请联系维护者。');
    credit = typeof value.url === 'string' ? { name: value.name, url: value.url } : { name: value.name };
  }
  return { credit, authors: Array.isArray(file.credits?.authors) ? file.credits.authors : [] };
}
export async function compareLyrics(chart, fetcher) {
  if (!lyrics.lyricIssues(chart, []).length) return 'clear';
  const { title, artist, duration } = chart.song,
    url = lyrics.lrclibGetURL({ title, artist, duration });
  let lines = [];
  if (url) {
    try {
      const res = await fetcher(url, { redirect: 'manual', signal: AbortSignal.timeout(5500) });
      if (res.ok) {
        const data = JSON.parse(await boundedText(res, 128 * 1024)),
          record = lyrics.pickLRCLIB([data], chart.song);
        if (record) {
          const { plain, synced, instrumental } = lyrics.fromLRCLIB(record);
          if (plain) lines.push(...lyrics.parsePlain(plain).lines);
          if (synced) lines.push(...lyrics.parseLRC(synced).lines);
          if (!lines.length && instrumental) return 'clear';
        }
      }
    } catch {
      /* An unavailable reference goes to a maintainer as a draft PR. */
    }
  }
  const issues = lyrics.lyricIssues(chart, lines);
  if (issues.some(issue => issue.code === 'lyricOverlap'))
    reject(422, 'lyricsMatch', '应援文字与该录音的参考歌词重合，请移除歌词原文后再投稿。');
  return issues.length ? 'unchecked' : 'clear';
}
