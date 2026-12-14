'use strict'; // Disposable library and site, synthetic cheer, rendered page text and a clock for isolated scripts.
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  { execFileSync, spawnSync } = require('node:child_process'),
  vm = require('node:vm');
const ROOT = path.join(__dirname, '..');
let samplesOnDisk;
function sampleDirectory() {
  // The published spec/samples/: as it is, or with the samples tools/format-samples.js makes.
  const source = path.join(ROOT, 'spec/samples');
  const generated = require('../tools/format-samples').generatedSamples(repoText, file => existsAt(ROOT, file));
  if (!generated.length) return source;
  const dir = tempDirectory('cheerbook-samples-');
  process.once('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(source, dir, { recursive: true });
  for (const [file, text] of generated) fs.writeFileSync(path.join(dir, path.relative('spec/samples', file)), text);
  return dir;
}
const readSample = (file, encoding) => fs.readFileSync(path.join(module.exports.SAMPLES, file), encoding);
const bytesAt = (...parts) => fs.readFileSync(path.join(...parts)),
  textAt = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');
const jsonAt = (...parts) => JSON.parse(textAt(...parts)),
  existsAt = (...parts) => fs.existsSync(path.join(...parts));
const filesAt = (...parts) => fs.readdirSync(path.join(...parts)),
  scriptsAt = (...parts) => filesAt(...parts).filter(name => name.endsWith('.js'));
const editorFiles = (...parts) => [
  'app.js',
  ...filesAt(...parts, 'editor')
    .filter(n => /^app-[a-z0-9-]+\.js$/.test(n))
    .sort(),
];
const repoText = (...parts) => textAt(ROOT, ...parts);
const storageFor = (map = new Map()) => ({ getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) });
/** Interrupt synchronous regressions that would otherwise block the entire test process. */
const within = (timeout, fn, input) => vm.runInNewContext('fn(input)', { fn, input }, { timeout });
const integers = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => first + i);
function* pairs(left, right) {
  const values = Array.from(right);
  for (const a of left) for (const b of values) yield [a, b];
}
/** Run and check one synchronous example at a time, even when the inputs come from a generator. */ function checkEach(
  inputs,
  run,
  check
) {
  let index = 0;
  for (const input of inputs) {
    index++;
    try {
      check(run(input), input);
    } catch (error) {
      if (error instanceof Error) error.message = 'Example ' + index + ': ' + error.message;
      throw error;
    }
  }
}
const suite = {
  // Per-test cleanup. Importing the factory for site builds must register no tests.
  test(name, run) {
    module.exports.test(name, run);
    return suite;
  },
  from(name, setup, check) {
    return suite.test(name, t => {
      const value = setup(t);
      return value instanceof Promise ? value.then(fixture => check(fixture, t)) : check(value, t);
    });
  },
  rows(name, inputs, check) {
    return suite.test(name, async t => {
      let i = 0;
      for (const row of inputs()) {
        i++;
        try {
          const result = check(row);
          if (result instanceof Promise) await result;
        } catch (error) {
          t.diagnostic('Failed at example ' + i);
          throw error;
        }
      }
    });
  },
};
let catalogs;
function catalogMessages(locale, namespace) {
  catalogs ??= require('../tools/i18n').loadCatalogs(ROOT);
  return catalogs[locale][namespace].messages;
}
/** Change the editable Chinese word in a private or published fixture and return its previous value. */
function changeChineseWord(root, namespace, key, value) {
  const standalone = `i18n/zh-Hans/${namespace}.json`,
    combined = !fs.existsSync(path.join(root, standalone));
  const table = combined && require('../tools/i18n').findTable(namespace, file => fs.existsSync(path.join(root, file))),
    file = path.join(root, table || standalone);
  if (file.endsWith('.csv')) {
    const { readRows, formatRows } = require('../tools/translation-table'),
      rows = readRows(fs.readFileSync(file, 'utf8')),
      column = rows[0].indexOf('zh-Hans');
    const row = rows.find(([name, form]) => name === key && !form),
      previous = row[column];
    row[column] = value;
    fs.writeFileSync(file, formatRows(rows));
    return previous;
  }
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8')),
    record = combined ? catalog.messages[key] : catalog.messages;
  const field = combined ? 'zh-Hans' : key,
    previous = record[field];
  record[field] = value;
  fs.writeFileSync(file, JSON.stringify(catalog));
  return previous;
}
function tempDirectory(prefix, t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t?.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
function writeFile(root, file, bytes) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes);
}
/** Some tests run the copy of a tool shipped with the fixture, others point a local tool at its data. */
const runTool = (name, args = [], { source = ROOT, ...options } = {}) =>
  spawnSync(process.execPath, [path.join(source, 'tools', name), ...args], { encoding: 'utf8', ...options });
function fixtureGit(name, email, extraEnv = {}) {
  const env = {
    ...process.env,
    ...extraEnv,
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: name,
    GIT_AUTHOR_EMAIL: email,
    GIT_COMMITTER_NAME: name,
    GIT_COMMITTER_EMAIL: email,
  };
  const git = (root, ...args) =>
    execFileSync('git', args, { cwd: root, env, encoding: 'utf8', stdio: 'pipe' }).trimEnd();
  function init(root, ...flags) {
    const run = (...args) => git(root, ...args);
    run('init', '-q', '-b', 'main', ...flags);
    const write = (file, content) =>
      writeFile(root, file, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
    function commit(message, files = {}, removed = []) {
      for (const [file, bytes] of Object.entries(files)) write(file, bytes);
      if (Object.keys(files).length) run('add', '--', ...Object.keys(files));
      if (removed.length) run('rm', '-q', '--', ...removed);
      run('commit', '-qm', message);
      return run('rev-parse', 'HEAD');
    }
    return { root, git: run, write, commit };
  }
  return { env, git, init };
}
const mixFile = 'spec/mix-library.json';
const SITE_INPUTS = ['site', 'lib', 'i18n', 'spec/cheer.schema.json', mixFile],
  SNAPSHOT = path.join(ROOT, 'tests', 'fixtures', 'snapshot');
const copyFixture = (root, fixture = SNAPSHOT) => fs.cpSync(fixture, root, { recursive: true });
/** A synthetic repository with the requested inputs, optional fixture tree and individual test files. */
function makeRepo(files = {}, { inputs = SITE_INPUTS, fixture, t } = {}) {
  const root = tempDirectory('cheerbook-test-', t);
  for (const input of inputs) fs.cpSync(path.join(ROOT, input), path.join(root, input), { recursive: true });
  fs.mkdirSync(path.join(root, 'cheers'));
  if (fixture) copyFixture(root, fixture);
  for (const [file, content] of Object.entries(files))
    writeFile(root, file, typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n');
  return root;
}
/** A repository of `files` and its website, built into _site: where the repository is and where the site went. */
function builtSite(files = {}, options) {
  const root = makeRepo(files, options),
    out = path.join(root, '_site');
  return { root, out, result: require('../tools/build-site').buildSite(root, out) };
}
const videoFor = platform => (id, start, kind) => {
  const video = { platform, id };
  if (start !== undefined) video.start = start;
  if (kind !== undefined) video.kind = kind;
  return video;
};
/** Keep synthetic inputs independent of the reader and editor defaults. */
const cue = {
  youtube: videoFor('youtube'),
  niconico: videoFor('niconico'),
  bilibili: videoFor('bilibili'),
  at: (editor, index) => editor.chart.events[index], // Look up the result after the edit replaces the chart.
  span: event => [event.start, event.end],
  song: (duration, title = 'Synthetic Anthem', artist = 'Fixture Unit') => ({ title, artist, duration }),
  timeline(song, events, { offset = 0, members = [], author, note } = {}) {
    const authors = author === undefined ? [] : [{ name: author }];
    return {
      song,
      offset,
      members,
      events,
      credits: { authors, sources: [], permission: 'original', ...(note === undefined ? {} : { note }) },
    };
  },
  member: (id, name, color) => ({ id, name, color }),
  line: (start, text) => ({ start, text }),
  part: (start, end, members) => ({ start, end, kind: 'part', members }),
  call: (start, end, text, extra) => ({ start, end, kind: 'call', text, ...extra }),
  mix: (start, end, text, extra) => ({ start, end, kind: 'mix', text, ...extra }),
  note: (start, end, text, extra) => ({ start, end, kind: 'note', text, ...extra }),
  echo: (start, end) => ({ start, end, kind: 'call', echo: true }),
};
const score = (song, author, body, credits) => ({
  format: 'liveglow-cheer',
  version: 1,
  song,
  ...body,
  credits: { authors: Array.isArray(author) ? author : [{ name: author }], permission: 'original', ...credits },
});
const chart = (song, author, extra) => ({
  ...score(song, [{ name: author }], { events: [cue.note(1, 2, '举灯')] }),
  ...extra,
});
/** A built page as text, without the markers the language switch finds its nodes by (data-cb). */
const read = (out, file) => textAt(out, file).replace(/ data-cb="\d+"/g, '');
/** _headers as [[address, csp]], and one policy as { directive: values }. */
const headerPolicies = headers =>
  [...('\n' + headers).matchAll(/\n(\/[^\n]*)\n(?: {2}[^\n]*\n)*? {2}Content-Security-Policy: ([^\n]*)\n/g)].map(
    ([, route, csp]) => [route, csp]
  );
const directives = csp =>
  Object.fromEntries(
    csp
      .split(';')
      .map(part => part.trim().split(' '))
      .map(([name, ...values]) => [name, values])
  );
/** First event count whose actual serialized chart reaches the requested byte size. */ function eventCountAtSize(
  makeChart,
  minimum
) {
  const { serialize } = require('../lib/editor');
  const smaller = count => Buffer.byteLength(serialize(makeChart(count))) < minimum;
  let low = 0,
    high = 1;
  while (smaller(high)) {
    low = high;
    high *= 2;
  }
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (smaller(middle)) low = middle;
    else high = middle;
  }
  return high;
}
/** Advance due timers in order and drain queued callbacks after each step. */ function fakeClock() {
  const state = { now: 0 },
    pending = new Map(),
    queue = [];
  let next = 1;
  const add =
    repeat =>
    (fn, ms = 0) => {
      const id = next++;
      pending.set(id, { fn, at: state.now + ms / 1000, every: repeat ? ms / 1000 : 0 });
      return id;
    };
  const clear = id => pending.delete(id);
  const flush = () => {
    while (queue.length) queue.shift()();
  };
  const advance = seconds => {
    flush();
    const until = state.now + seconds;
    for (;;) {
      const due = [...pending].filter(([, timer]) => timer.at <= until + 1e-9).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, timer] = due;
      state.now = timer.at;
      if (timer.every) timer.at += timer.every;
      else pending.delete(id);
      timer.fn();
      flush();
    }
    state.now = until;
    flush();
  };
  return {
    state,
    queue,
    flush,
    advance,
    pending: () => pending.size,
    timers: { setTimeout: add(false), setInterval: add(true), clearTimeout: clear, clearInterval: clear },
  };
}

const assert = require('node:assert/strict'),
  expectAll = { ok: assert.ok }; // End with native ok so Node can show the original expression.
for (const method of ['deepEqual', 'doesNotMatch', 'equal', 'match', 'notDeepEqual', 'notEqual']) {
  const check = assert[method];
  expectAll[method] = (...args) => {
    check(...args);
    return expectAll;
  };
}
module.exports = {
  cue,
  suite,
  checkEach,
  integers,
  pairs,
  fs,
  os,
  path,
  vm,
  execFileSync,
  spawnSync,
  get test() {
    return require('node:test');
  },
  assert,
  expectAll,
  within,
  settled: require('node:timers/promises').setImmediate,
  bytesAt,
  textAt,
  jsonAt,
  existsAt,
  filesAt,
  scriptsAt,
  editorFiles,
  get SAMPLES() {
    return (samplesOnDisk ??= sampleDirectory());
  },
  ROOT,
  repoText,
  readSample,
  SITE_INPUTS,
  SNAPSHOT,
  copyFixture,
  catalogMessages,
  changeChineseWord,
  tempDirectory,
  writeFile,
  fixtureGit,
  runTool,
  makeRepo,
  builtSite,
  score,
  chart,
  read,
  headerPolicies,
  directives,
  eventCountAtSize,
  fakeClock,
  storageFor,
};
