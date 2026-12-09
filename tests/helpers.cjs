'use strict';
// What tests share: a throw-away repository and its built site, a minimal cheer file, a built page as text,
// and a made-up clock for the scripts that run in a sandbox.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

/** A repository in a temporary directory: `dirs` copied from this one, an empty cheers/, and `files` written
 *  (a string as it is, anything else as JSON). */
function makeRepo(files, dirs = ['spec', 'site', 'lib', 'i18n']) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-test-'));
  for (const dir of dirs) fs.cpSync(path.join(ROOT, dir), path.join(root, dir), { recursive: true });
  fs.mkdirSync(path.join(root, 'cheers'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n');
  }
  return root;
}

/** A repository of `files` and its website, built into _site: where the repository is and where the site went. */
function builtSite(files = {}) {
  const root = makeRepo(files);
  const out = path.join(root, '_site');
  require('../tools/build-site').buildSite(root, out);
  return { root, out };
}

/** A valid cheer file: one note, by `author`, with `extra` fields on top. */
const chart = (song, author, extra = {}) => ({
  format: 'liveglow-cheer', version: 1, song,
  events: [{ start: 1, end: 2, kind: 'note', text: '举灯' }],
  credits: { authors: [{ name: author }], permission: 'original' },
  ...extra,
});

/** A built page as text, without the markers the language switch finds its nodes by (data-cb). */
const read = (out, file) => fs.readFileSync(path.join(out, file), 'utf8').replace(/ data-cb="\d+"/g, '');

/** _headers as [[address, csp]], and one policy as { directive: values }. */
const headerPolicies = headers => [...('\n' + headers).matchAll(/\n(\/[^\n]*)\n(?: {2}[^\n]*\n)*? {2}Content-Security-Policy: ([^\n]*)\n/g)].map(([, route, csp]) => [route, csp]);
const directives = csp => Object.fromEntries(csp.split(';').map(part => part.trim().split(' ')).map(([name, ...values]) => [name, values]));

/** A made-up clock: `timers` are a sandbox's setTimeout and setInterval, counted in seconds on `state.now`;
 *  `advance(seconds)` runs what comes due, in order; `queue` holds what is delivered "later", after each step. */
function fakeClock() {
  const state = { now: 0 }, pending = new Map(), queue = [];
  let next = 1;
  const add = repeat => (fn, ms = 0) => { const id = next++; pending.set(id, { fn, at: state.now + ms / 1000, every: repeat ? ms / 1000 : 0 }); return id; };
  const clear = id => pending.delete(id);
  const flush = () => { while (queue.length) queue.shift()(); };
  const advance = seconds => {
    flush();
    const until = state.now + seconds;
    for (;;) {
      const due = [...pending].filter(([, timer]) => timer.at <= until + 1e-9).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, timer] = due;
      state.now = timer.at;
      if (timer.every) timer.at += timer.every; else pending.delete(id);
      timer.fn();
      flush();
    }
    state.now = until;
    flush();
  };
  return { state, queue, flush, advance, pending: () => pending.size,
    timers: { setTimeout: add(false), setInterval: add(true), clearTimeout: clear, clearInterval: clear } };
}

/** createTransport of site/editor/timesource.js, run as a script in a sandbox of its own. */
function loadTransport() {
  const source = fs.readFileSync(path.join(ROOT, 'site/editor/timesource.js'), 'utf8');
  const context = {};
  vm.runInNewContext(source.replace('export function createTransport', 'function createTransport') + '\nthis.createTransport = createTransport;', context);
  return context.createTransport;
}

module.exports = { ROOT, makeRepo, builtSite, chart, read, headerPolicies, directives, fakeClock, loadTransport };
