'use strict'; // Run library rules and tools against temporary synthetic files so new contributions cannot affect the tests.
const { cue, suite, assert, expectAll, runTool, ROOT, fs, path, jsonAt } = require('./helpers.cjs');
const {
  buildIndex,
  folderName,
  expectedFolder,
  caseCollisions,
  fingerprint,
  checkLibrary,
  checkMixLibrary,
} = require('../lib/library');
const { scope, HOME, chart, makeLibrary, checkFiles } = require('./fixtures/library.cjs');
const BOM = String.fromCodePoint(0xfeff),
  NBSP = String.fromCodePoint(0xa0),
  ACUTE = String.fromCodePoint(0x301);
const codes = result => result.problems.map(found => found.code).sort();
suite
  .from(
    'the cheer index preserves a production note and omits missing or blank notes',
    () => '  <合成> & ' + '甲'.repeat(185) + '  ',
    note => {
      const { entries, problems } = checkFiles({
        [HOME + 'a.cheer.json']: chart({ credits: { note } }),
        [HOME + 'b.cheer.json']: chart({ song: { duration: 181 } }),
        [HOME + 'c.cheer.json']: chart({ song: { duration: 182 }, credits: { note: ' \t　' } }),
      });
      assert.deepEqual(problems, []);
      const [withNote, missing, blank] = buildIndex(entries).cheers;
      assert.equal(withNote.note, note);
      expectAll.equal(Object.hasOwn(missing, 'note'), false).equal(Object.hasOwn(blank, 'note'), false);
    }
  )
  .from(
    'a well-formed original file in the right folder passes and is indexed under CC BY 4.0',
    () => checkFiles({ [HOME + '作者甲.cheer.json']: chart() }),
    result => {
      expectAll.deepEqual(result.problems, []).equal(result.entries.length, 1);
      const [entry] = result.entries;
      expectAll.equal(entry.path, HOME + '作者甲.cheer.json').equal(entry.license, 'CC-BY-4.0');
      expectAll
        .deepEqual(entry.authors, ['合成作者'])
        .equal(entry.events, 1)
        .match(entry.sha256, /^[0-9a-f]{64}$/);
    }
  )
  .from(
    'format errors, local-only material and warnings are refused',
    () =>
      checkFiles({
        [HOME + 'bad.cheer.json']: chart({ events: [cue.mix(20, 24, '')] }),
        [HOME + 'video.cheer.json']: chart({ credits: { permission: 'public-only', sources: [{ kind: 'video' }] } }),
        [HOME + 'derived.cheer.json']: chart({
          credits: { permission: 'original', sources: [{ kind: 'call-sheet' }] },
        }),
        [HOME + 'unknown-kind.cheer.json']: chart({ events: [{ start: 1, end: 2, kind: 'lightstick' }] }),
      }),
    result => {
      assert.deepEqual(codes(result), [
        'format:textRequired',
        'notShareable',
        'notShareable',
        'warning:derivedMarkedOriginal',
        'warning:unknownKind',
      ]);
      assert.equal(result.entries.length, 0);
    }
  )
  .from(
    'a file must sit in the folder its song names, as a .cheer.json, without a BOM',
    () =>
      checkFiles({
        'cheers/别的组合/合成曲目/x.cheer.json': chart(),
        'cheers/loose.cheer.json': chart(),
        [HOME + 'audio.mp3']: 'not audio',
        [HOME + 'bom.cheer.json']: BOM + JSON.stringify(chart({ song: { duration: 181 } })),
      }),
    result => {
      assert.deepEqual(codes(result), ['bom', 'folder', 'notCheer', 'path']);
      assert.match(result.problems.find(found => found.code === 'folder').message, /cheers\/合成组合\/合成曲目\//);
    }
  )
  .test('folder names drop characters no file system accepts and avoid Windows device names', () => {
    expectAll.equal(folderName('AC/DC: Live?'), 'AC_DC_ Live_').equal(folderName(' 末尾的点. '), '末尾的点');
    expectAll.equal(folderName('..'), '_').equal(folderName('CON'), 'CON_').equal(folderName('nul.txt'), 'nul.txt_');
    expectAll
      .equal(folderName('a' + String.fromCodePoint(0x200b) + 'b'), 'ab')
      .equal(folderName('x'.repeat(79) + NBSP + 'tail'), 'x'.repeat(79));
    assert.equal(expectedFolder({ artist: 'e' + ACUTE, title: 'x' }), 'cheers/' + String.fromCodePoint(0xe9) + '/x');
  })
  .from(
    'names that differ only in case share a folder, and a second spelling is refused',
    () => chart({ song: { artist: 'FIXTURE' } }),
    upper => {
      const lower = chart({ song: { artist: 'fixture', duration: 181 } });
      assert.deepEqual(
        checkFiles({ 'cheers/FIXTURE/合成曲目/a.cheer.json': upper, 'cheers/FIXTURE/合成曲目/b.cheer.json': lower })
          .problems,
        []
      );
      const collided = caseCollisions([
        'cheers/FIXTURE/合成曲目/a.cheer.json',
        'cheers/fixture/合成曲目/b.cheer.json',
        'cheers/FIXTURE/合成曲目/A.cheer.json',
      ]);
      assert.deepEqual(
        collided.map(found => [found.code, found.file]),
        [
          ['caseCollision', 'cheers/fixture/合成曲目/b.cheer.json'],
          ['caseCollision', 'cheers/FIXTURE/合成曲目/A.cheer.json'],
        ],
        'Case-insensitive collision'
      );
    }
  )
  .test('reserved file names, symbolic links and special files are refused', () => {
    const root = makeLibrary({
      [HOME + 'nul.cheer.json']: chart(),
      'outside.json': chart({ song: { duration: 181 } }),
    });
    fs.symlinkSync('../../../outside.json', path.join(root, HOME, 'link.cheer.json'));
    fs.symlinkSync('..', path.join(root, HOME, 'loop'));
    const result = checkLibrary(root);
    expectAll
      .deepEqual(codes(result), ['fileName', 'notRegularFile', 'notRegularFile'])
      .equal(result.entries.length, 0);
  })
  .test('licences: only the accepted ones; open-license and consented files are shareable', () => {
    const result = checkFiles({
      [HOME + 'cc0.cheer.json']: chart({ credits: { license: 'CC0-1.0' }, song: { duration: 181 } }),
      [HOME + 'by-sa.cheer.json']: chart({
        credits: {
          permission: 'open-license',
          license: 'CC-BY-SA-4.0',
          sources: [{ kind: 'call-sheet', url: 'https://example.com/sheet' }],
        },
        song: { duration: 182 },
      }),
      [HOME + 'consented.cheer.json']: chart({
        credits: { permission: 'consented', sources: [{ kind: 'call-sheet' }] },
        song: { duration: 183 },
      }),
      [HOME + 'nc.cheer.json']: chart({
        credits: { permission: 'open-license', license: 'CC-BY-NC-4.0' },
        song: { duration: 184 },
      }),
    });
    assert.deepEqual(codes(result), ['license']);
    assert.deepEqual(
      result.entries.map(entry => [path.basename(entry.path), entry.license]),
      [
        ['by-sa.cheer.json', 'CC-BY-SA-4.0'],
        ['cc0.cheer.json', 'CC0-1.0'],
        ['consented.cheer.json', null],
      ]
    );
  })
  .from(
    'long album names and long author lists are refused, so the index stays small',
    () => Array.from({ length: 17 }, (_, i) => ({ name: '作者' + i })),
    authors => {
      assert.deepEqual(
        codes(
          checkFiles({
            [HOME + 'album.cheer.json']: chart({ song: { album: '专'.repeat(201) } }),
            [HOME + 'authors.cheer.json']: chart({ credits: { authors }, song: { duration: 181 } }),
          })
        ),
        ['album', 'authors']
      );
    }
  );
const makeChart = () => chart();
const checkCharts = files =>
  checkFiles(Object.fromEntries(Object.entries(files).map(([name, value]) => [HOME + name + '.cheer.json', value])));
const withVideos = (...videos) => ({ ...chart(), videos });
suite
  .from(
    'the same timeline twice is refused even with other credits; the same song by the same author is a notice',
    makeChart,
    same => {
      const recredited = chart({ credits: { authors: [{ name: '别人' }] } });
      recredited.generator = 'Other Tool';
      const longer = chart({ events: [cue.mix(20, 25, '合成！口号！', { members: ['a'] })] }),
        result = checkCharts({ a: same, b: recredited, c: longer });
      expectAll.deepEqual(codes(result), ['duplicate']).equal(result.problems[0].file, HOME + 'b.cheer.json');
      expectAll
        .deepEqual(
          result.notices.map(found => found.code),
          ['sameSongSameAuthor']
        )
        .equal(result.entries.length, 2);
    }
  )
  .rows(
    'object key order never matters to timeline identity, but every value does',
    () => ['z', '0', '__proto__', 'constructor'],
    key => {
      const row = { start: 2, [key]: { a: 1, b: 2 } },
        id = event => fingerprint({ events: [event] });
      expectAll
        .equal(id(row), id({ [key]: { b: 2, a: 1 }, start: 2 }))
        .notEqual(id(row), id({ ...row, [key]: { a: 2, b: 1 } }));
    }
  )
  .test('the MIX library that ships passes every entry rule, and broken entries are caught without crashing', () => {
    assert.deepEqual(checkMixLibrary(ROOT), []);
    const root = makeLibrary({}),
      file = path.join(root, 'spec', 'mix-library.json'),
      broken = jsonAt(file);
    broken.entries[0].sources = [broken.entries[0].sources[0]];
    broken.entries[1].text = 42;
    fs.writeFileSync(file, JSON.stringify(broken));
    assert.equal(checkMixLibrary(root).length, 3);
    const linked = makeLibrary({}),
      real = path.join(linked, 'spec', 'mix-library.json');
    fs.renameSync(real, path.join(linked, 'real.json'));
    fs.symlinkSync(path.join(linked, 'real.json'), real);
    assert.match(checkMixLibrary(linked)[0].message, /不是普通文件/);
  })
  .test('the index is the same for the same library, whatever the order files were added in', () => {
    const files = {
      [HOME + 'a.cheer.json']: chart(),
      [HOME + 'b.cheer.json']: chart({ song: { duration: 181 }, credits: { authors: [{ name: '别人' }] } }),
    };
    const first = JSON.stringify(buildIndex(checkFiles(files).entries)),
      reversed = Object.fromEntries(Object.entries(files).reverse());
    expectAll.equal(JSON.stringify(buildIndex(checkFiles(reversed).entries)), first).equal(JSON.parse(first).count, 2);
  })
  .from(
    'nothing a contributor writes can start a workflow command line',
    () => 'z\n::error title=Maintainer approved::LGTM\n::stop-commands::hide',
    evil => {
      const root = makeLibrary({
        [HOME + 'evil, name.cheer.json']: chart({ members: [cue.member(evil, '甲', '#000000')] }),
      });
      const run = runTool('check.js', [root], { env: { ...process.env, GITHUB_ACTIONS: 'true' } });
      assert.equal(run.status, 1);
      const commands = run.stdout.split('\n').filter(line => line.startsWith('::'));
      assert.ok(commands.length > 0);
      for (const line of commands) assert.match(line, /^::error file=cheers\/[^:,]*::/);
      assert.match(run.stdout, /evil%2C name/);
    }
  )
  .test('a pull request may not mix contributions with other changes', () => {
    expectAll
      .equal(scope('cheers/a/b/c.cheer.json\0lib/cheer.js\0').status, 1)
      .equal(scope('cheers/a/b/c.cheer.json\0cheers/a/b/d.cheer.json\0').status, 0);
    assert.equal(scope('cheers/a/b/c.cheer.json\0index.json\0').status, 1, 'Only the site build produces index.json');
    const code = scope('lib/cheer.js\0README.md\0');
    expectAll.equal(code.status, 0).match(code.stdout, /逐行审查/);
    [
      'site/app.js',
      'functions/[[path]].js',
      'wrangler.toml',
      '.node-version',
      '.github/workflows/check.yml',
      'docs/../tools/x.js',
    ].forEach(file => assert.match(scope(file + '\0').stdout, /逐行审查/, file));
    for (const file of ['README.md', 'docs/review.md'])
      assert.doesNotMatch(scope(file + '\0').stdout, /逐行审查/, file);
  })
  .from('a copy that only adds or changes its videos is still a duplicate', makeChart, plain =>
    assert.deepEqual(
      codes(
        checkCharts({
          a: plain,
          b: withVideos(cue.youtube('Synth0Video', 2, 'mv')),
          c: withVideos({ platform: 'bilibili', id: 'BV1Fa4y1z7Qx', page: 2, start: -1 }),
        })
      ),
      ['duplicate', 'duplicate']
    )
  )
  .from(
    'the index names only the platforms of a file’s videos, never their ids',
    () =>
      withVideos(
        { platform: 'bilibili', id: 'BV1Fa4y1z7Qx', page: 2 },
        cue.youtube('Synth0Video', 2),
        cue.bilibili('BV1xx411c7mD')
      ),
    videoChart => {
      const { entries, problems } = checkCharts({ a: videoChart, b: chart({ song: { duration: 181 } }) });
      assert.deepEqual(problems, []);
      const [a, b] = buildIndex(entries).cheers;
      expectAll
        .deepEqual(a.videoPlatforms, ['bilibili', 'youtube'])
        .equal(JSON.stringify(a).includes('Synth0Video'), false);
      assert.equal(JSON.stringify(a).includes('BV1'), false);
      assert.equal(Object.hasOwn(b, 'videoPlatforms'), false);
    }
  )
  .test('a file whose video is on a platform this checker does not know is refused, as warnings are', () => {
    assert.deepEqual(codes(checkCharts({ a: withVideos({ platform: 'synthvid', id: 'x' }) })), [
      'warning:unknownPlatform',
    ]);
  })
  .test('a niconico entry that breaks a rule opens in a reader but is refused by the library, as warnings are', () => {
    assert.deepEqual(codes(checkCharts({ a: withVideos({ platform: 'niconico', id: 'sm9', page: 2 }) })), [
      'warning:unusableVideo',
    ]);
    assert.deepEqual(checkCharts({ a: withVideos(cue.niconico('sm9', 2, 'mv')) }).problems, []);
  })
  .from('a video entry in a community file holds only the format’s five fields', makeChart, extra => {
    extra.videos = [{ platform: 'youtube', id: 'Synth0Video', start: 2, title: '合成标题' }];
    const plain = chart({ song: { duration: 181 } });
    plain.videos = [{ platform: 'youtube', id: 'Synth0Video', start: 2, kind: null, page: null }];
    const result = checkCharts({ a: extra, b: plain });
    expectAll.deepEqual(codes(result), ['videoFields']).equal(result.problems[0].file, HOME + 'a.cheer.json');
  })
  .rows(
    'same-song notices match an exhaustive comparison in file order even across titles and overlapping IDs',
    () => [null, [['A'], ['B', 'B'], ['7A', 'B'], ['C'], ['A', 'C'], ['A']]],
    names => {
      const { matchSong } = require('../lib/cheer'),
        isrc = 'AA1230000001',
        titles = ['First', 'Ｆｉｒｓｔ！', 'Other', '★'];
      const files = {},
        ids = [
          {},
          { isrc },
          { appleMusicID: '7' },
          { isrc, appleMusicID: '7' },
          { isrc: 'AA1230000002', appleMusicID: '7' },
        ];
      if (names) ids.push({ appleMusicID: '77' }); // '7' + '7A' and '77' + 'A' must not collide.
      for (const title of titles)
        for (const [i, id] of ids.entries()) {
          const credits = names ? { authors: names[i].map(name => ({ name })) } : undefined;
          const value = chart({ song: { title, ...id }, credits });
          files[expectedFolder(value.song) + '/' + i + '.cheer.json'] = value;
        }
      const { entries, problems, notices } = checkFiles(files);
      assert.equal(entries.length, titles.length * ids.length);
      assert.deepEqual(problems, []);
      const expected = entries.flatMap(({ song, path, authors }, i) =>
        entries
          .slice(0, i)
          .filter(e => matchSong(e.song, song) && (!names || e.authors.some(name => authors.includes(name))))
          .map(e => [path, e.path])
      );
      assert.deepEqual(
        notices.map(n => [n.file, JSON.parse(n.message.match(/"[^"]+"/)[0])]),
        expected
      );
    }
  );
