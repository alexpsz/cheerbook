'use strict';
// Reference translations of the documents: each says which original and which version of it it follows
// (the Git blob id of the original's content, the same in every copy of the repository), says the Chinese
// original prevails, and links only to files that exist.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'docs', 'i18n');
const ORIGINALS = { 'README.md': 'spec/README.md', 'CONTRIBUTING.md': 'CONTRIBUTING.md', 'review.md': 'docs/review.md' };
const LANGUAGES = ['ja', 'en', 'ko'];
const NOTICE = { ja: '正本', en: 'authoritative', ko: '정본' };

const slug = heading => heading.trim().toLowerCase()
  .replace(/[^\p{L}\p{N}\p{M} _-]/gu, '').replace(/ /g, '-');

function anchors(text) {
  const seen = new Map();
  const out = new Set();
  let fenced = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) fenced = !fenced;
    const match = !fenced && /^#{1,6} (.+)$/.exec(line);
    if (!match) continue;
    const base = slug(match[1].replace(/`/g, ''));
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    out.add(count ? `${base}-${count}` : base);
  }
  return out;
}

for (const language of LANGUAGES) {
  for (const [name, original] of Object.entries(ORIGINALS)) {
    const file = path.join(DIR, language, name);
    test(`${language}/${name} names its original and version, and its links resolve`, () => {
      const text = fs.readFileSync(file, 'utf8');
      const [first, ...rest] = text.split('\n');
      const header = /^<!-- translation-of: (\S+) @ ([0-9a-f]{40}) -->$/.exec(first);
      assert.ok(header, 'first line is the translation-of comment');
      assert.equal(header[1], original);
      assert.ok(rest.slice(0, 3).join('\n').includes(NOTICE[language]), 'notice that the Chinese original prevails');
      assert.ok(rest.slice(0, 3).join('\n').includes(header[2].slice(0, 7)), 'the notice shows the version');
      const own = anchors(text);
      const body = text.replace(/```[\s\S]*?```/g, '');
      for (const [, target] of body.matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^(https?:|mailto:)/.test(target)) continue;
        const [link, hash] = target.split('#');
        if (!link) {
          assert.ok(own.has(decodeURIComponent(hash)), `anchor #${hash} exists in ${language}/${name}`);
          continue;
        }
        const resolved = path.resolve(path.dirname(file), decodeURIComponent(link));
        assert.ok(resolved.startsWith(ROOT + path.sep), `${target} stays in the repository`);
        assert.ok(fs.existsSync(resolved), `${target} exists`);
        if (hash && resolved.endsWith('.md')) {
          assert.ok(anchors(fs.readFileSync(resolved, 'utf8')).has(decodeURIComponent(hash)), `anchor ${target} exists`);
        }
      }
    });
  }
}

test('the README links every translation', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  for (const language of LANGUAGES) {
    for (const name of Object.keys(ORIGINALS)) assert.ok(readme.includes(`./docs/i18n/${language}/${name}`), `${language}/${name}`);
  }
});
