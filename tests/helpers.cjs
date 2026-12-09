'use strict';
// What the site-building tests share: a throw-away repository, a minimal cheer file, and a built page as text.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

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

/** A valid cheer file: one note, by `author`, with `extra` fields on top. */
const chart = (song, author, extra = {}) => ({
  format: 'liveglow-cheer', version: 1, song,
  events: [{ start: 1, end: 2, kind: 'note', text: '举灯' }],
  credits: { authors: [{ name: author }], permission: 'original' },
  ...extra,
});

/** A built page as text, without the markers the language switch finds its nodes by (data-cb). */
const read = (out, file) => fs.readFileSync(path.join(out, file), 'utf8').replace(/ data-cb="\d+"/g, '');

module.exports = { makeRepo, chart, read };
