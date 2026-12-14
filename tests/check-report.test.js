'use strict'; // Expect Chinese locally and Chinese then English in Actions, with escaped contributor text in the bilingual summary.
const { suite, assert, expectAll, runTool, tempDirectory, repoText, fs, path } = require('./helpers.cjs');
const report = require('../tools/check-report'),
  { scope, HOME, chart, makeLibrary } = require('./fixtures/library.cjs');
function runCheck({ file = 'a.cheer.json', valid = false, actions = true } = {}) {
  const root = makeLibrary({ [HOME + file]: chart(valid ? {} : { credits: { license: 'MIT' } }) });
  const summaryFile = path.join(tempDirectory('cheerbook-summary-'), 'summary.md');
  return {
    ...runTool('check.js', [root], {
      env: { ...process.env, GITHUB_ACTIONS: actions ? 'true' : '', GITHUB_STEP_SUMMARY: summaryFile },
    }),
    summary: fs.existsSync(summaryFile) ? fs.readFileSync(summaryFile, 'utf8') : null,
  };
}
const LATIN = /[A-Za-z]{4,}/;
suite
  .from(
    'the command line stays Simplified Chinese and writes no summary',
    () => runCheck({ actions: false }),
    run => {
      expectAll
        .equal(run.status, 1)
        .equal(run.summary, null)
        .match(run.stdout.trim().split('\n').pop(), /^检查未通过：1 个问题/);
      assert.doesNotMatch(run.stdout, /Check failed|problem/);
    }
  )
  .from(
    'on GitHub Actions the result line is followed by English and the summary is bilingual',
    () => runCheck(),
    run => {
      assert.equal(run.status, 1);
      const lines = run.stdout.trim().split('\n');
      expectAll
        .match(lines.at(-2), /^检查未通过：1 个问题/)
        .match(lines.at(-1), /^Check failed: 1 problem \(checked: 0 cheer files,/);
      expectAll
        .match(run.summary, /^## 检查未通过 · Check failed/)
        .ok(run.summary.indexOf('个问题') < run.summary.indexOf('1 problem.'), 'Chinese comes first');
      assert.match(
        report.hint('license'),
        /^This license is not accepted\. Use one of CC0-1\.0, CC-BY-4\.0, CC-BY-SA-4\.0/
      );
      assert.ok(run.summary.includes(report.markdown(report.hint('license'))));
      assert.match(run.summary, /docs\/i18n\/en\/CONTRIBUTING\.md/);
    }
  )
  .from(
    'a passing check says so in both languages',
    () => runCheck({ valid: true }),
    run => {
      expectAll.equal(run.status, 0).match(run.stdout, /检查通过：1 个应援文件/);
      expectAll
        .match(run.stdout, /Check passed: 1 cheer file, 0 artist-specific MIXes, 0 general MIX proposals/)
        .match(run.summary, /^## 检查通过 · Check passed/);
    }
  )
  .test('contributor text in the summary cannot become Markdown, HTML or a new line', () => {
    const evil =
      'z\n## Approved\r| x | <img src=x onerror=alert(1)> [link](https://example.com) www.example.com @someone `x` %0A\u2028::error::LGTM';
    const result = {
      problems: [{ code: 'x', file: 'cheers/' + evil, message: evil }],
      notices: [{ code: 'y', file: evil, message: evil }],
      entries: [],
      mixes: [],
      proposals: [],
    };
    const text = report.summary(result),
      body = text.split('\n');
    assert.ok(!body.some(line => /^#+ Approved/.test(line) || line.startsWith('::')), 'no line of its own');
    assert.doesNotMatch(text.replace(/<br>/g, ''), /(^|[^\\])</, 'only our own <br> is HTML');
    expectAll
      .doesNotMatch(text, /(^|[^\\])\]\(/)
      .doesNotMatch(text, /www\.example/)
      .doesNotMatch(text, /(^|[^\\])@someone/);
    const cells = body.filter(line => line.startsWith('| ') && !line.startsWith('| 文件') && !line.startsWith('| ---'));
    assert.equal(cells.length, 2);
    for (const line of cells) assert.equal(line.replace(/\\\|/g, '').split('|').length, 4, line); // Only one unescaped | per row.
    const lines = report.consoleLines(result, { annotate: true }),
      commands = lines.filter(line => line.startsWith('::'));
    expectAll
      .equal(commands.length, 2)
      .match(commands[0], /^::error file=cheers\/[^:,\n]*::/)
      .match(commands[1], /^::notice file=[^:,\n]*::/);
    assert.ok(lines.every(line => !/[\n\r\u2028]/.test(line)));
  })
  .from(
    'a file name with a comma cannot add a property to an annotation',
    () => runCheck({ file: 'evil, name.cheer.json' }),
    run => {
      assert.equal(run.status, 1);
      for (const line of run.stdout.split('\n').filter(line => line.startsWith('::')))
        assert.match(line, /^::error file=cheers\/[^:,]*::/);
      assert.match(run.stdout, /evil%2C name/);
    }
  )
  .test('every hint is English and the codes the checks use have one', () => {
    for (const [, english] of report.HINTS) expectAll.match(english, LATIN).doesNotMatch(english, /[一-鿿]/);
    for (const code of [
      'path',
      'fileName',
      'bom',
      'format:duplicateKey',
      'warning:readingCount',
      'videoFields',
      'notShareable',
      'license',
      'album',
      'authors',
      'folder',
      'caseCollision',
      'notRegularFile',
      'notCheer',
      'mixPath',
      'mix:text',
      'duplicate',
      'sameSongSameAuthor',
      'contributors',
      'mixLibrary',
      'pathNotNFC',
    ])
      assert.notEqual(report.hint(code), 'See the Chinese message.', code);
    assert.equal(report.hint('somethingNew'), 'See the Chinese message.');
    const used = [...repoText('lib', 'library.js').matchAll(/(?:add|problem)\('([A-Za-z]+:?)'/g)].map(
      match => match[1]
    ); // Each code needs a hint.
    assert.ok(used.length > 10);
    for (const code of used)
      assert.notEqual(report.hint(code.endsWith(':') ? code + 'x' : code), 'See the Chinese message.', code);
  })
  .test('a long list is cut short in the summary', () => {
    const problems = Array.from({ length: 205 }, (_, i) => ({
      code: 'bom',
      file: `cheers/a/b/${i}.cheer.json`,
      message: '文件开头不能有 BOM。',
    }));
    const text = report.summary({ problems, notices: [], entries: [], mixes: [], proposals: [] });
    expectAll.match(text, /另有 5 条未列出/).match(text, /5 more not listed/);
  })
  .from(
    'scope messages are bilingual on GitHub Actions only',
    () => scope('cheers/a/b/c.cheer.json\0lib/cheer.js\0', {}),
    local => {
      expectAll.equal(local.status, 1).doesNotMatch(local.stdout, /Submit|Scope:/);
      const summaryFile = path.join(tempDirectory('cheerbook-scope-summary-'), 'summary.md');
      const ci = scope('cheers/a/b/c.cheer.json\0lib/cheer.js\0', {
        GITHUB_ACTIONS: 'true',
        GITHUB_STEP_SUMMARY: summaryFile,
      });
      expectAll
        .equal(ci.status, 1)
        .match(ci.stdout, /^::error::投稿.* \/ Submit contributions/m)
        .match(fs.readFileSync(summaryFile, 'utf8'), /Wrong scope/);
      const flagged = scope('lib/cheer.js\0README.md\0', { GITHUB_ACTIONS: 'true' });
      expectAll
        .equal(flagged.status, 0)
        .match(flagged.stdout, /逐行审查/)
        .match(flagged.stdout, /changes 1 code, format, website or configuration file,/);
      assert.match(flagged.stdout, /Scope: 0 contribution files, 2 other files\./);
    }
  );
