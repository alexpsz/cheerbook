'use strict'; // Pin each reference translation to the original document's Git blob, independent of its commit.
const { suite, assert, expectAll, ROOT, repoText, fs, path } = require('./helpers.cjs');
const DIR = path.join(ROOT, 'docs', 'i18n'),
  read = file => fs.readFileSync(file, 'utf8');
const ORIGINALS = {
  'README.md': 'spec/README.md',
  'CONTRIBUTING.md': 'CONTRIBUTING.md',
  'review.md': 'docs/review.md',
};
const LANGUAGES = ['ja', 'en', 'ko'],
  NOTICE = { ja: '正本', en: 'authoritative', ko: '정본' };
const slug = heading =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M} _-]/gu, '')
    .replace(/ /g, '-');
function anchors(text) {
  const seen = new Map(),
    out = new Set();
  let fenced = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) fenced = !fenced;
    const match = !fenced && /^#{1,6} (.+)$/.exec(line);
    if (!match) continue;
    const base = slug(match[1].replace(/`/g, '')),
      count = seen.get(base) || 0;
    seen.set(base, count + 1);
    out.add(count ? `${base}-${count}` : base);
  }
  return out;
}
for (const language of LANGUAGES)
  for (const [name, original] of Object.entries(ORIGINALS)) {
    const file = path.join(DIR, language, name);
    suite.from(
      `${language}/${name} names its original and version, and its links resolve`,
      () => read(file),
      text => {
        const [first, ...rest] = text.split('\n'),
          header = /^<!-- translation-of: (\S+) @ ([0-9a-f]{40}) -->$/.exec(first);
        assert.ok(header, 'first line is the translation-of comment');
        expectAll
          .equal(header[1], original)
          .ok(rest.slice(0, 3).join('\n').includes(NOTICE[language]), 'notice that the Chinese original prevails');
        assert.ok(rest.slice(0, 3).join('\n').includes(header[2].slice(0, 7)), 'the notice shows the version');
        assert.match(text, /^## \S/m, 'the document has a body beyond the translation notice and title');
        const own = anchors(text);
        for (const [, target] of text.replace(/```[\s\S]*?```/g, '').matchAll(/\]\(([^)\s]+)\)/g)) {
          if (/^(https?:|mailto:)/.test(target)) continue;
          const [link, hash] = target.split('#');
          if (!link) {
            assert.ok(own.has(decodeURIComponent(hash)), `anchor #${hash} exists in ${language}/${name}`);
            continue;
          }
          const resolved = path.resolve(path.dirname(file), decodeURIComponent(link));
          assert.ok(resolved.startsWith(ROOT + path.sep), `${target} stays in the repository`);
          assert.ok(fs.existsSync(resolved), `${target} exists`);
          if (hash && resolved.endsWith('.md'))
            assert.ok(anchors(read(resolved)).has(decodeURIComponent(hash)), `anchor ${target} exists`);
        }
      }
    );
  }
suite.from(
  'the README links every translation',
  () => repoText('README.md'),
  readme => {
    for (const language of LANGUAGES)
      for (const name of Object.keys(ORIGINALS))
        assert.ok(readme.includes(`./docs/i18n/${language}/${name}`), `${language}/${name}`);
  }
);
