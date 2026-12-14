'use strict'; // Reviewed proposals join the built-in library. Artist MIX entries stay scoped to their artists or songs.
const cheer = require('./cheer'),
  paths = require('./paths');
const { ID, POSITIONS, validMixID, mixBars, knownPositions } = cheer.mixLibrary;
const I = require('./i18n'),
  { isString, isPlainObject: isObject } = cheer;
const PROPOSAL_FORMAT = 'cheerbook-mix-proposal',
  ARTIST_FORMAT = 'cheerbook-artist-mix',
  VERSION = 1,
  MIX_DIR = 'mix';
const PROPOSALS_DIR = 'mix/proposals',
  ARTISTS_DIR = 'mix/artists',
  SUFFIX = '.mix.json',
  MAX_BYTES = 64 * 1024;
const NAME_LIMIT = 32,
  ROMAJI_LIMIT = 400; // An artist MIX name must fit the chart event's 32-character name field.
const NOTE_LIMIT = 200,
  TITLE_LIMIT = 200,
  AUTHOR_NAME_LIMIT = 64,
  SOURCE_TITLE_LIMIT = 120;
const URL_LIMIT = 2000,
  SONG_LIMIT = 50,
  SOURCE_LIMIT = 10,
  BAR_LIMIT = 64;
const SHAREABLE = ['original', 'open-license', 'consented']; // spec/README.md §9: the permissions a shared file may carry.
const ENTRY_KEYS = ['id', 'name', 'kind', 'text', 'romaji', 'bars', 'positions', 'note', 'readings', 'readingNote'];
const PROPOSAL_KEYS = ['format', 'version', ...ENTRY_KEYS, 'sources', 'retrieved'],
  ARTIST_KEYS = ['format', 'version', 'artist', 'songs', ...ENTRY_KEYS, 'credits'];
const CREDIT_KEYS = ['authors', 'sources', 'references', 'permission', 'license', 'note'],
  AUTHOR_KEYS = ['name', 'url'];
const SOURCE_KEYS = ['kind', 'title', 'url', 'retrieved'],
  READING_KEYS = ['kana', 'romaji'];
// The order of an entry's fields in spec/mix-library.json.
const LIBRARY_ENTRY_KEYS = [
  'id',
  'name',
  'kind',
  'text',
  'romaji',
  'bars',
  'positions',
  'sources',
  'note',
  'readings',
  'readingNote',
  'retrieved',
];
const POSITION_TITLES = {
  intro: '前奏',
  afterMix: '接在 MIX 后',
  interlude: '间奏',
  chorusLead: '副歌前',
  outro: '尾奏',
  verse: '有人唱时',
};
const PROBLEMS = {
  // tests/mixes-codes.test.js checks the mix-form catalog.
  tooLarge: '文件超过 {kb} KB。',
  bom: '文件开头不能有 BOM（以 UTF-8 无 BOM 保存）。',
  notUTF8: '不是有效的 UTF-8 JSON 文件。',
  notJSON: '不是有效的 JSON（含不成对的代理项或超出范围的数字）。',
  duplicateKey: '字段 {path} 写了两次。',
  notObject: '文件须是一个 JSON 对象。',
  unknownKey: '不认识的字段 {key}；这里只能有 {allowed}。',
  format: 'format 须为 {format}，version 须为 1。',
  idFormat: '编号须为 1–54 个小写英文字母、数字或 . _ -，以字母或数字开头。',
  idReserved: '编号会成为文件名，不能是 con、nul、com1 这类 Windows 保留名。',
  name: '名称须为 1–{limit} 个字，不换行。',
  kind: '种类须为 mix 或 call。',
  text: '口号须为 1–{limit} 个字、不换行；成员名字的空位写 {{name}}，花括号本身写 {{{{ 与 }}}}。',
  romaji: '整句罗马音须为 1–{limit} 个字，不换行。',
  bars: '小节数须为 [最少, 最多] 两个整数，1 ≤ 最少 ≤ 最多 ≤ {limit}。',
  positions: '常见位置只能从 {positions} 中选，不重复；不参与推荐时写空数组。',
  note: '说明须为 1–{limit} 个字，不换行；没有说明时不写这个字段。',
  readingNote: '读音说明须为 1–{limit} 个字，不换行；没有时不写这个字段。',
  readingsMissing: '须逐词写出平假名（kana）与罗马音（romaji）。',
  readingsBoth: '读音须逐词写出平假名（kana）与罗马音（romaji）两种，个数与口号的词数相同，每个 1–120 字、不换行。',
  readingsBothCount:
    '读音须逐词写出平假名（kana）与罗马音（romaji）两种，个数与口号的词数（{words}）相同，每个 1–120 字、不换行。',
  readingsAny: '读音须逐词写出平假名（kana）、罗马音（romaji）或两种，个数与口号的词数相同，每个 1–120 字、不换行。',
  readingsAnyCount:
    '读音须逐词写出平假名（kana）、罗马音（romaji）或两种，个数与口号的词数（{words}）相同，每个 1–120 字、不换行。',
  proposalPath: '提议须放在 {path}：文件夹 {dir}/，文件名与编号相同。',
  idTaken: '内置库里已有编号 {id}，请换一个。',
  proposalInLibrary: '与内置库中的 {name} 口号相同，不必再提议。',
  sources: '核对来源须为 2–{limit} 个 http(s) 网页链接（不含空格），每个都能看到这条口号。',
  sourcesDuplicate: '核对来源里有重复的链接。',
  retrieved: '读取日期须为真实日期 YYYY-MM-DD（看这些页面的日期），不晚于今天。',
  creditsMissing: '缺少署名（credits）。',
  authors: '须有 1–{limit} 位作者。',
  authorNotObject: '第 {n} 位作者须是对象。',
  authorName: '第 {n} 位作者的名字须为 1–{limit} 个字，不换行。',
  authorURL: '第 {n} 位作者的链接须是 http(s) 链接。',
  permission: '请选择自己制作的版本，或填写转载成品的许可。',
  permissionOriginal: '个人版本的参考资料请写在 credits.references；转载已有成品请填写相应许可。',
  license: '许可须为 {licenses} 之一；自己创作的不写时按 {defaultLicense}。',
  licenseRequired: '开放许可（open-license）须写明许可（license）。',
  creditNote: '说明须为 1–{limit} 个字，不换行。',
  artist: '艺人须为 1–{limit} 个字，不换行。',
  songs: '指定歌曲须为 1–{songs} 个歌名，每个 1–{limit} 个字；适用于这位艺人的所有歌时不写这个字段。',
  songsDuplicate: '指定歌曲里有重复的歌名。',
  artistPath: '按文件里的艺人与编号，应放在 {path}。',
  artistInLibrary: '这是内置库里的 {name}，编辑器已经提供，不必另投。',
};
for (const [code, label] of [
  ['creditSource', '来源'],
  ['creditReference', '参考资料'],
]) {
  // Mirror each source diagnostic for references.
  Object.assign(PROBLEMS, {
    [code + 's']: `${label}最多 {limit} 项。`,
    [code + 'NotObject']: `第 {n} 个${label}须是对象。`,
    [code + 'Kind']: `第 {n} 个${label}的类型无效。`,
    [code + 'Title']: `第 {n} 个${label}的标题须为 1–{limit} 个字，不换行。`,
    [code + 'URL']: `第 {n} 个${label}的链接须为 http(s) 链接。`,
    [code + 'Date']: `第 {n} 个${label}的日期须为真实日期 YYYY-MM-DD。`,
  });
}
Object.freeze(PROBLEMS);
const QUOTED = new Set(['path', 'key', 'id', 'name', 'format']);
const POSITION_KEYS = Object.freeze({
  // The catalog keys of the positions, written out so the catalog check sees them used.
  intro: 'mixForm.position.intro',
  afterMix: 'mixForm.position.afterMix',
  interlude: 'mixForm.position.interlude',
  chorusLead: 'mixForm.position.chorusLead',
  outro: 'mixForm.position.outro',
  verse: 'mixForm.position.verse',
});
/** Use the page language or Chinese. Quote contributor text as literals. */ function problemText(problem, t = null) {
  const separator = t ? t('mixForm.list.separator') : '、';
  const position = id =>
      t
        ? t('mixForm.list.position', { id, title: t(POSITION_KEYS[id] || id) })
        : `${id}（${POSITION_TITLES[id] || id}）`,
    params = {};
  for (const [name, value] of Object.entries(problem.params || {})) {
    if (name === 'positions' && Array.isArray(value)) params[name] = value.map(position).join(separator);
    else params[name] = Array.isArray(value) ? value.join(separator) : QUOTED.has(name) ? quote(value) : value;
  }
  if (t) return t('mixForm.problem.' + problem.code, params);
  return Object.hasOwn(PROBLEMS, problem.code) ? I.interpolate(PROBLEMS[problem.code], params) : problem.code;
}
/** One problem: where it is, its code and parameters, and its Chinese sentence. */
function problem(field, code, params = {}) {
  return { field, code, params, message: problemText({ code, params }) };
}
/** One line of 1–`limit` characters that is not only white space. */
const line = (value, limit) =>
  isString(value) && !cheer.isBlank(value) && !cheer.hasNewline(value) && cheer.length(value) <= limit;
const UNSAFE_IN_URL = /[\s\x00-\x1F\x7F-\x9F]/u; // Foundation may reject an entire library for controls that a browser silently strips from a URL.
const webURL = value =>
  isString(value) && cheer.length(value) <= URL_LIMIT && !UNSAFE_IN_URL.test(value) && cheer.isWebURL(value);
const { quote } = paths;
/** A URL compared the way browsers resolve it (case of the host, default port, empty path). */
function normalizedURL(url) {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}
/** Where a proposal with this id goes, relative to the repository root. */ const proposalPath = id =>
  `${PROPOSALS_DIR}/${id}${SUFFIX}`;
/** Where an artist MIX goes: the artist's folder name as for cheer files (CONTRIBUTING.md §3). */
const artistMixPath = (artist, id) => `${ARTISTS_DIR}/${paths.folderName(artist)}/${id}${SUFFIX}`;
function unknownKeys(object, allowed, where, fail) {
  // The field is where the key sits, never the key itself: a key is the contributor's text.
  for (const key of Object.keys(object))
    if (!allowed.includes(key))
      fail(where, 'unknownKey', { key: where ? where + '.' + key : key, allowed: [...allowed] });
}
/** Reject invalid bytes and duplicate keys so reviewers and readers see the same values. */ function readFile(bytes) {
  const refuse = (code, params) => ({ problems: [problem('', code, params)] });
  if (bytes.length > MAX_BYTES) return refuse('tooLarge', { kb: MAX_BYTES / 1024 });
  if (cheer.hasBOM(bytes)) return refuse('bom');
  const { value, unreadable, notJSON, duplicate } = cheer.readJSON(bytes);
  if (unreadable) return refuse('notUTF8');
  return notJSON ? refuse('notJSON') : duplicate ? refuse('duplicateKey', { path: duplicate.path }) : { value };
}
/** The words of a chant (spec/README.md §5.2), or [] for a text that is not one. */
const chantWords = text => (isString(text) && cheer.parseSlots(text) !== null ? cheer.words(text) : []);
function checkChant(item, strict, out = []) {
  // §13 requires romaji and both readings. Artist MIX can omit them, but supplied readings must fit.
  const fail = (...args) => out.push(problem(...args));
  if (!validMixID(item.id)) fail('id', 'idFormat');
  else if (paths.RESERVED.test(item.id)) fail('id', 'idReserved');
  if (!line(item.name, NAME_LIMIT)) fail('name', 'name', { limit: NAME_LIMIT });
  const kindOK = cheer.isChant(item.kind);
  if (!kindOK) fail('kind', 'kind');
  const limit = cheer.TEXT_LIMIT[kindOK ? item.kind : 'mix'],
    textOK = line(item.text, limit) && cheer.parseSlots(item.text) !== null;
  if (!textOK) fail('text', 'text', { limit });
  if ((strict || item.romaji !== undefined) && !line(item.romaji, ROMAJI_LIMIT))
    fail('romaji', 'romaji', { limit: ROMAJI_LIMIT });
  if (!mixBars(item.bars, BAR_LIMIT)) fail('bars', 'bars', { limit: BAR_LIMIT });
  if (!knownPositions(item.positions) || new Set(item.positions).size !== item.positions.length)
    fail('positions', 'positions', { positions: [...POSITIONS] });
  if (item.note !== undefined && !line(item.note, NOTE_LIMIT)) fail('note', 'note', { limit: NOTE_LIMIT });
  if (item.readingNote !== undefined && !line(item.readingNote, NOTE_LIMIT))
    fail('readingNote', 'readingNote', { limit: NOTE_LIMIT });
  const readings = item.readings;
  if (readings === undefined) {
    if (strict) fail('readings', 'readingsMissing');
  } else {
    const lists =
      isObject(readings) &&
      Object.keys(readings).every(key => READING_KEYS.includes(key)) &&
      (!strict || (readings.kana !== undefined && readings.romaji !== undefined)) &&
      [readings.kana, readings.romaji].every(
        list =>
          list === undefined || (Array.isArray(list) && list.every(word => isString(word) && !cheer.isBlank(word)))
      );
    if (!lists || !textOK || !kindOK || !cheer.readingsFit(readings, { kind: item.kind, text: item.text })) {
      const code = (strict ? 'readingsBoth' : 'readingsAny') + (textOK ? 'Count' : '');
      fail('readings', code, textOK ? { words: chantWords(item.text).length } : {});
    }
  }
  return out;
}
const chantProblems = (item, strict) => checkChant(item, strict);
function checkEvidence({ sources, retrieved }, today, fail) {
  if (!Array.isArray(sources) || sources.length < 2 || sources.length > SOURCE_LIMIT || !sources.every(webURL)) {
    fail('sources', 'sources', { limit: SOURCE_LIMIT });
  } else if (new Set(sources.map(normalizedURL)).size !== sources.length) fail('sources', 'sourcesDuplicate');
  if (!isString(retrieved) || !cheer.isDay(retrieved) || (isString(today) && retrieved > today))
    fail('retrieved', 'retrieved');
}
function checkCredits(credits, fail) {
  if (!isObject(credits)) return fail('credits', 'creditsMissing');
  unknownKeys(credits, CREDIT_KEYS, 'credits', fail);
  const authors = credits.authors;
  if (!Array.isArray(authors) || authors.length < 1 || authors.length > paths.AUTHOR_LIMIT) {
    fail('credits.authors', 'authors', { limit: paths.AUTHOR_LIMIT });
  } else {
    authors.forEach((author, i) => {
      const n = i + 1;
      if (!isObject(author)) return fail('credits.authors', 'authorNotObject', { n });
      unknownKeys(author, AUTHOR_KEYS, `credits.authors[${i}]`, fail);
      if (!line(author.name, AUTHOR_NAME_LIMIT)) fail('credits.authors', 'authorName', { n, limit: AUTHOR_NAME_LIMIT });
      if (author.url !== undefined && !webURL(author.url)) fail('credits.authors', 'authorURL', { n });
    });
  }
  for (const [key, code] of [
    ['sources', 'creditSource'],
    ['references', 'creditReference'],
  ]) {
    const items = credits[key];
    if (items === undefined) continue;
    const field = 'credits.' + key;
    if (!Array.isArray(items) || items.length > SOURCE_LIMIT) {
      fail(field, code + 's', { limit: SOURCE_LIMIT });
      continue;
    }
    items.forEach((source, i) => {
      const n = i + 1;
      if (!isObject(source)) return fail(field, code + 'NotObject', { n });
      unknownKeys(source, SOURCE_KEYS, `${field}[${i}]`, fail);
      if (!cheer.SOURCE_KINDS.includes(source.kind)) fail(field, code + 'Kind', { n });
      if (source.title !== undefined && !line(source.title, SOURCE_TITLE_LIMIT))
        fail(field, code + 'Title', { n, limit: SOURCE_TITLE_LIMIT });
      if (source.url !== undefined && !webURL(source.url)) fail(field, code + 'URL', { n });
      if (source.retrieved !== undefined && !(isString(source.retrieved) && cheer.isDay(source.retrieved)))
        fail(field, code + 'Date', { n });
    });
  }
  const sources = credits.sources;
  if (!SHAREABLE.includes(credits.permission)) fail('credits.permission', 'permission');
  else if (
    credits.permission === 'original' &&
    Array.isArray(sources) &&
    sources.some(source => isObject(source) && source.kind !== 'self')
  )
    fail('credits.permission', 'permissionOriginal');
  if (credits.license !== undefined && !paths.LICENSES.includes(credits.license)) {
    fail('credits.license', 'license', { licenses: [...paths.LICENSES], defaultLicense: paths.DEFAULT_LICENSE });
  } else if (credits.permission === 'open-license' && credits.license === undefined)
    fail('credits.license', 'licenseRequired');
  if (credits.note !== undefined && !line(credits.note, NOTE_LIMIT))
    fail('credits.note', 'creditNote', { limit: NOTE_LIMIT });
}
function checkArtist({ artist, songs }, fail) {
  const valid = line(artist, TITLE_LIMIT);
  if (!valid) fail('artist', 'artist', { limit: TITLE_LIMIT });
  if (songs !== undefined) {
    if (
      !Array.isArray(songs) ||
      songs.length < 1 ||
      songs.length > SONG_LIMIT ||
      !songs.every(song => line(song, TITLE_LIMIT))
    ) {
      fail('songs', 'songs', { songs: SONG_LIMIT, limit: TITLE_LIMIT });
    } else if (new Set(songs.map(cheer.normalizedName)).size !== songs.length) fail('songs', 'songsDuplicate');
  }
  return valid;
}
class ChantIndex {
  // In a repository batch, accepted proposals become visible to the following files in order.
  constructor(library) {
    this.id = new Map();
    this.text = new Map();
    if (Array.isArray(library.entries)) library.entries.forEach(entry => this.add(entry));
  }
  add(entry) {
    if (!isObject(entry)) return;
    for (const key of ['id', 'text']) if (!this[key].has(entry[key])) this[key].set(entry[key], entry);
  }
}
function libraryEntry(library, key, value) {
  if (!isString(value)) return;
  if (library instanceof ChantIndex) return library[key].get(value);
  if (Array.isArray(library?.entries)) return library.entries.find(entry => isObject(entry) && entry[key] === value);
}
function submissionProblems(value, proposal, { file, library, today } = {}) {
  if (!isObject(value)) return [problem('', 'notObject')];
  const out = [],
    fail = (...args) => out.push(problem(...args)),
    format = proposal ? PROPOSAL_FORMAT : ARTIST_FORMAT;
  if (value.format !== format || value.version !== VERSION) fail('format', 'format', { format });
  unknownKeys(value, proposal ? PROPOSAL_KEYS : ARTIST_KEYS, '', fail);
  const pathAllowed = proposal || checkArtist(value, fail);
  checkChant(value, proposal, out);
  if (!proposal) checkCredits(value.credits, fail);
  if (file !== undefined && pathAllowed && validMixID(value.id)) {
    const path = proposal ? proposalPath(value.id) : artistMixPath(value.artist, value.id);
    if (proposal && file !== path) fail('id', 'proposalPath', { path, dir: PROPOSALS_DIR });
    if (!proposal && paths.nameKey(file) !== paths.nameKey(path)) fail('id', 'artistPath', { path });
  }
  if (proposal && libraryEntry(library, 'id', value.id)) fail('id', 'idTaken', { id: value.id });
  const same = libraryEntry(library, 'text', value.text);
  if (same) fail('text', proposal ? 'proposalInLibrary' : 'artistInLibrary', { name: same.name });
  if (proposal) checkEvidence(value, today, fail);
  return out;
}
const proposalProblems = (value, options = {}) => submissionProblems(value, true, options);
const artistMixProblems = (value, options = {}) => submissionProblems(value, false, options);
const { licenseOf } = paths;
// MARK: Writing files
function ordered(object, keys) {
  // Order only documented children of this record. Unknown fields keep their contents and order.
  if (!isObject(object)) return object;
  const out = {};
  for (const key of keys) {
    const value = object[key];
    if (value === undefined) continue;
    if (key === 'credits') out[key] = ordered(value, CREDIT_KEYS);
    else if (key === 'readings') out[key] = ordered(value, READING_KEYS);
    else if (keys === CREDIT_KEYS && Array.isArray(value) && ['authors', 'sources', 'references'].includes(key)) {
      out[key] = value.map(row => ordered(row, key === 'authors' ? AUTHOR_KEYS : SOURCE_KEYS));
    } else out[key] = value;
  }
  for (const key of Object.keys(object)) if (!keys.includes(key) && object[key] !== undefined) out[key] = object[key];
  return out;
}
/** Match the library layout. Keep primitive arrays inline. */ function stringify(value, indent = '') {
  if (Array.isArray(value)) {
    if (!value.length) return '[]';
    if (value.every(item => item === null || typeof item !== 'object'))
      return '[' + value.map(item => JSON.stringify(item)).join(', ') + ']';
    const inner = indent + '  ';
    return '[\n' + value.map(item => inner + stringify(item, inner)).join(',\n') + '\n' + indent + ']';
  }
  if (isObject(value)) {
    const keys = Object.keys(value);
    if (!keys.length) return '{}';
    const inner = indent + '  ';
    return (
      '{\n' +
      keys.map(key => inner + JSON.stringify(key) + ': ' + stringify(value[key], inner)).join(',\n') +
      '\n' +
      indent +
      '}'
    );
  }
  return JSON.stringify(value);
}
const fileText = value => stringify(value) + '\n',
  serializeProposal = value => fileText(ordered({ ...value, readings: value.readings }, PROPOSAL_KEYS));
const serializeArtistMix = value =>
  fileText(ordered({ ...value, readings: value.readings, credits: value.credits }, ARTIST_KEYS));
// MARK: The built-in library
function* unusedSourceCodes(sources) {
  // Source codes are capital letters, then pairs of them, in order: A … Z, AA, AB, …
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const prefix of ['', ...letters])
    for (const letter of letters) {
      const code = prefix + letter;
      if (!Object.hasOwn(sources, code)) yield code;
    }
}
function sourceAllocator(sources) {
  const free = unusedSourceCodes(sources),
    byURL = new Map();
  for (const [code, url] of Object.entries(sources || {})) {
    const key = normalizedURL(url);
    if (!byURL.has(key)) byURL.set(key, code);
  }
  return url => {
    const key = normalizedURL(url);
    if (byURL.has(key)) return byURL.get(key);
    const { value: code, done } = free.next();
    if (done) throw new Error('来源代码已用完。');
    sources[code] = key;
    byURL.set(key, code);
    return code;
  };
}
function acceptProposals(library, proposals) {
  // Append in order, keeping dates. Reuse page codes or take the first free one for a new page.
  const next = JSON.parse(JSON.stringify(library)),
    sourceCode = sourceAllocator(next.sources);
  for (const proposal of proposals) {
    const entry = {};
    for (const key of ENTRY_KEYS) entry[key] = proposal[key];
    // Stored as the browser resolves it (punycode host, escaped path), which Liveglow's reader takes.
    entry.sources = proposal.sources.map(sourceCode);
    entry.retrieved = proposal.retrieved;
    next.entries.push(ordered(JSON.parse(JSON.stringify(entry)), LIBRARY_ENTRY_KEYS));
  }
  return next;
}
// MARK: Artist MIX in the editor
const ARTIST_SEPARATORS = /\s*(?:[,，、&＆×/／;；]|\s(?:feat\.?|ft\.?|featuring)\s)\s*/iu; // Split joint credits so each credited artist's MIX can be offered.
function artistKeys(text) {
  return new Set(
    isString(text) ? [text, ...text.split(ARTIST_SEPARATORS)].map(cheer.normalizedName).filter(Boolean) : []
  );
}
/** Return song, artist or null in descending order of specificity. */ function appliesTo(mix, song) {
  if (!isObject(mix) || !isObject(song) || !isString(mix.artist)) return null;
  if (!artistKeys(song.artist).has(cheer.normalizedName(mix.artist))) return null;
  if (!Array.isArray(mix.songs)) return 'artist';
  const title = isString(song.title) ? cheer.normalizedName(song.title) : '';
  return title && mix.songs.some(name => isString(name) && cheer.normalizedName(name) === title) ? 'song' : null;
}
/** Filter /mix/artists.json to valid matches. Adapt them to library entries, song-specific first. */ function artistEntries(
  list,
  song
) {
  if (!Array.isArray(list)) return [];
  const found = [];
  for (const item of list) {
    if (!isObject(item) || !isString(item.path)) continue;
    const { path, ...file } = item,
      match = appliesTo(file, song);
    if (!match || artistMixProblems(file, { file: path }).length) continue;
    found.push({
      scope: 'artist',
      path,
      match,
      artist: file.artist,
      songs: file.songs,
      id: file.id,
      name: file.name,
      kind: file.kind,
      text: file.text,
      romaji: file.romaji,
      bars: file.bars,
      positions: file.positions,
      readings: file.readings,
      note: file.note,
      authors: file.credits.authors.map(author => author.name),
    });
  }
  const rank = entry => (entry.match === 'song' ? 0 : 1);
  return found.sort(
    (a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.path < b.path ? -1 : 1)
  );
}
// MARK: The editor's form
/** A suggested id from romaji: lower-case letters and digits joined by "-", long marks and name slots dropped. */ function suggestedID(
  romaji
) {
  if (!isString(romaji)) return '';
  const words =
    romaji
      .replace(/\{[^{}]*\}/g, ' ')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .match(/[a-z0-9]+/g) || [];
  let id = '';
  for (const word of words) {
    const next = id ? id + '-' + word : word;
    if (next.length > 54) break;
    id = next;
  }
  return id;
}
function newProposal() {
  return {
    format: PROPOSAL_FORMAT,
    version: VERSION,
    id: '',
    name: '',
    kind: 'mix',
    text: '',
    romaji: '',
    bars: [4, 4],
    positions: [],
    readings: { kana: [], romaji: [] },
    sources: ['', ''],
    retrieved: '',
  };
}
/** An empty artist MIX for the form, for `artist` (may be ''). */ function newArtistMix(artist = '') {
  return {
    format: ARTIST_FORMAT,
    version: VERSION,
    artist,
    id: '',
    name: '',
    kind: 'mix',
    text: '',
    bars: [4, 4],
    positions: [],
    credits: { authors: [{ name: '' }], permission: 'original' },
  };
}
module.exports = {
  PROPOSAL_FORMAT,
  ARTIST_FORMAT,
  VERSION,
  PROBLEMS,
  POSITION_KEYS,
  problemText,
  PROPOSAL_KEYS,
  ARTIST_KEYS,
  CREDIT_KEYS,
  AUTHOR_KEYS,
  SOURCE_KEYS,
  READING_KEYS,
  MIX_DIR,
  PROPOSALS_DIR,
  ARTISTS_DIR,
  SUFFIX,
  MAX_BYTES,
  ID,
  POSITIONS,
  POSITION_TITLES,
  NAME_LIMIT,
  ROMAJI_LIMIT,
  NOTE_LIMIT,
  TITLE_LIMIT,
  SONG_LIMIT,
  SOURCE_LIMIT,
  SHAREABLE,
  normalizedURL,
  proposalPath,
  artistMixPath,
  readFile,
  chantWords,
  chantProblems,
  proposalProblems,
  artistMixProblems,
  ChantIndex,
  licenseOf,
  stringify,
  serializeProposal,
  serializeArtistMix,
  serializeLibrary: fileText,
  acceptProposals,
  appliesTo,
  artistEntries,
  suggestedID,
  newProposal,
  newArtistMix,
};
