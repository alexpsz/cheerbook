'use strict'; // Synthetic MIX tests cover both submission types, community checks, acceptance, suggestions, insertion and website output.
const {
  repoText,
  suite,
  checkEach,
  assert,
  expectAll,
  runTool,
  ROOT,
  SITE_INPUTS,
  makeRepo,
  textAt,
  existsAt,
  jsonAt,
  bytesAt,
  fs,
  os,
  path,
} = require('./helpers.cjs');
const { scope, makeLibrary, checkFiles } = require('./fixtures/library.cjs');
const {
  ChantIndex,
  proposalProblems,
  artistMixProblems,
  serializeLibrary,
  chantProblems,
  licenseOf,
  readFile,
  serializeArtistMix,
  MAX_BYTES,
  serializeProposal,
  suggestedID,
  acceptProposals,
  appliesTo,
  artistEntries,
} = require('../lib/mixes');
const suggest = require('../lib/suggest'),
  { checkLibrary, checkMixLibrary } = require('../lib/library');
const { serialize, eventTitle, validateChart } = require('../lib/editor'),
  { buildSite } = require('../tools/build-site');
const LIBRARY_TEXT = repoText('spec', 'mix-library.json'),
  library = JSON.parse(LIBRARY_TEXT),
  BOM = String.fromCodePoint(0xfeff);
const proposal = (overrides = {}) => ({
  format: 'cheerbook-mix-proposal',
  version: 1,
  id: 'synthetic-chant',
  name: '合成MIX',
  kind: 'mix',
  text: 'ゴウセイ！テスト！',
  romaji: 'Gōsei! Tesuto!',
  bars: [2, 4],
  positions: ['intro'],
  readings: { kana: ['ごうせい', 'てすと'], romaji: ['Gōsei', 'Tesuto'] },
  sources: ['https://example.org/a', 'https://example.net/b'],
  retrieved: '2026-10-20',
  ...overrides,
});
const artistMix = (overrides = {}) => ({
  format: 'cheerbook-artist-mix',
  version: 1,
  artist: '合成组合',
  id: 'fixture-call',
  name: '合成口号',
  kind: 'call',
  text: '合成！最高！',
  bars: [1, 2],
  positions: ['chorusLead'],
  credits: { authors: [{ name: '合成作者' }], permission: 'original' },
  ...overrides,
});
/** A repository in a temporary directory with tools/ as well. */ const makeToolRepo = files =>
  makeRepo(files, { inputs: [...SITE_INPUTS, 'tools'] });
const fields = problems => problems.map(found => found.field);
suite
  .test('a batch cites the first matching chant in every prefix, including duplicate texts and IDs', () => {
    const entries = [],
      index = new ChantIndex({ entries: [null, []] });
    const rows = [
      { id: 'a', text: '甲', name: '第一项' },
      { id: 'b', text: '甲', name: '同口号' },
      { id: 'a', text: '乙', name: '同编号' },
    ];
    for (const row of [null, ...rows]) {
      if (row) {
        entries.push(row);
        index.add(row);
      }
      checkEach(
        rows,
        seen => entries.find(entry => entry.text === seen.text),
        (first, seen) => {
          const expected = first ? [{ name: first.name }] : [],
            conflicts = proposalProblems(proposal(seen), { library: index });
          assert.deepEqual(
            conflicts.filter(p => p.code === 'proposalInLibrary').map(p => p.params),
            expected
          );
          assert.equal(
            conflicts.some(p => p.code === 'idTaken'),
            entries.some(entry => entry.id === seen.id)
          );
          const artist = artistMixProblems(artistMix(seen), { library: index });
          assert.deepEqual(
            artist.filter(p => p.code === 'artistInLibrary').map(p => p.params),
            expected
          );
        }
      );
    }
  })
  .test('the library file keeps its own style when written back', () => {
    assert.equal(serializeLibrary(library), LIBRARY_TEXT);
    assert.deepEqual(checkMixLibrary(ROOT), []);
    for (const entry of library.entries) assert.deepEqual(chantProblems(entry, true), [], entry.id); // Built-ins must satisfy proposal rules too.
  })
  .test('a proposal needs the library’s fields, two pages and a real date', () => {
    assert.deepEqual(
      proposalProblems(proposal(), { file: 'mix/proposals/synthetic-chant.mix.json', library, today: '2026-10-26' }),
      []
    );
    const without = proposal();
    delete without.readings;
    assert.deepEqual(fields(proposalProblems(without, { library })), ['readings']);
    assert.deepEqual(fields(proposalProblems(proposal({ readings: { kana: ['ごうせい', 'てすと'] } }), { library })), [
      'readings',
    ]);
    assert.deepEqual(
      fields(proposalProblems(proposal({ readings: { kana: ['ごうせい'], romaji: ['Gōsei'] } }), { library })),
      ['readings']
    );
    assert.deepEqual(fields(proposalProblems(proposal({ romaji: undefined }), { library })), ['romaji']);
    assert.deepEqual(fields(proposalProblems(proposal({ id: 'standard' }), { library })), ['id']);
    assert.deepEqual(fields(proposalProblems(proposal({ id: 'Upper' }), { library })), ['id']);
    assert.deepEqual(
      fields(
        proposalProblems(proposal({ text: library.entries[0].text, readings: library.entries[0].readings }), {
          library,
        })
      ),
      ['text']
    );
    assert.deepEqual(fields(proposalProblems(proposal({ sources: ['https://example.org/a'] }), { library })), [
      'sources',
    ]);
    assert.deepEqual(
      fields(proposalProblems(proposal({ sources: ['https://example.org/a', 'HTTPS://EXAMPLE.ORG/a'] }), { library })),
      ['sources']
    );
    assert.deepEqual(
      fields(proposalProblems(proposal({ sources: ['https://example.org/a', 'javascript:alert(1)'] }), { library })),
      ['sources']
    );
    // Links Liveglow's reader would refuse (and with them the whole library): white space, controls.
    [
      'https://exa' + String.fromCharCode(9) + 'mple.org/',
      'https://example.org/' + String.fromCharCode(1),
      'https://example.org/a b',
    ].forEach(url =>
      assert.deepEqual(
        fields(proposalProblems(proposal({ sources: ['https://example.net/b', url] }), { library })),
        ['sources'],
        JSON.stringify(url)
      )
    );
    for (const id of ['nul', 'con', 'com1', 'lpt9'])
      assert.deepEqual(fields(proposalProblems(proposal({ id }), { library })), ['id'], id);
    assert.deepEqual(fields(proposalProblems(proposal({ retrieved: '2026-02-30' }), { library })), ['retrieved']);
    assert.deepEqual(
      fields(proposalProblems(proposal({ retrieved: '2026-10-27' }), { library, today: '2026-10-26' })),
      ['retrieved']
    );
    assert.deepEqual(fields(proposalProblems(proposal({ lyrics: 'x' }), { library })), ['']);
    assert.deepEqual(fields(proposalProblems(proposal({ bars: [4, 2] }), { library })), ['bars']);
    assert.deepEqual(fields(proposalProblems(proposal({ positions: ['intro', 'intro'] }), { library })), ['positions']);
    assert.deepEqual(fields(proposalProblems(proposal({ text: '壊れた{name' }), { library })), ['text', 'readings']);
    assert.deepEqual(fields(proposalProblems(proposal(), { file: 'mix/proposals/other.mix.json', library })), ['id']);
    assert.deepEqual(fields(proposalProblems(proposal({ format: 'liveglow-cheer' }), { library })), ['format']);
  })
  .from(
    'an artist MIX is credited and licensed like a cheer file',
    () => 'mix/artists/合成组合/fixture-call.mix.json',
    file => {
      assert.deepEqual(artistMixProblems(artistMix(), { file, library }), []);
      // The folder follows the artist and compares without case, as cheer folders do.
      assert.deepEqual(
        artistMixProblems(artistMix({ artist: 'Fixture Unit' }), {
          file: 'mix/artists/FIXTURE UNIT/fixture-call.mix.json',
        }),
        []
      );
      assert.deepEqual(fields(artistMixProblems(artistMix(), { file: 'mix/artists/别的组合/fixture-call.mix.json' })), [
        'id',
      ]);
      assert.deepEqual(
        artistMixProblems(artistMix({ readings: { romaji: ['Gōsei', 'Saikō'] } }), { file }),
        [],
        'Accept matching readings'
      );
      assert.deepEqual(fields(artistMixProblems(artistMix({ readings: { romaji: ['Gōsei'] } }), { file })), [
        'readings',
      ]);
      assert.deepEqual(artistMixProblems(artistMix({ songs: ['合成曲目', '另一首'] }), { file }), []);
      assert.deepEqual(fields(artistMixProblems(artistMix({ songs: [] }), { file })), ['songs']);
      assert.deepEqual(fields(artistMixProblems(artistMix({ songs: ['合成曲目', '合成 曲目'] }), { file })), ['songs']);
      const credits = extra =>
        artistMix({ credits: { authors: [{ name: '合成作者' }], permission: 'original', ...extra } });
      assert.deepEqual(fields(artistMixProblems(credits({ permission: 'public-only' }), { file })), [
        'credits.permission',
      ]);
      assert.deepEqual(
        fields(artistMixProblems(credits({ sources: [{ kind: 'video', url: 'https://example.org/v' }] }), { file })),
        ['credits.permission']
      );
      assert.deepEqual(fields(artistMixProblems(credits({ permission: 'open-license' }), { file })), [
        'credits.license',
      ]);
      assert.deepEqual(
        artistMixProblems(
          credits({
            permission: 'open-license',
            license: 'CC-BY-SA-4.0',
            sources: [{ kind: 'other', url: 'https://example.org/s' }],
          }),
          { file }
        ),
        []
      );
      assert.deepEqual(fields(artistMixProblems(credits({ license: 'MIT' }), { file })), ['credits.license']);
      assert.deepEqual(fields(artistMixProblems(credits({ authors: [] }), { file })), ['credits.authors']);
      assert.deepEqual(fields(artistMixProblems(credits({ authors: [{ name: '甲', email: 'x' }] }), { file })), [
        'credits.authors[0]',
      ]);
      assert.deepEqual(fields(artistMixProblems(artistMix({ name: '名'.repeat(33) }), { file })), ['name']);
      assert.deepEqual(
        fields(artistMixProblems(artistMix({ kind: 'mix', text: library.entries[0].text }), { library })),
        ['text']
      );
      expectAll.equal(licenseOf(artistMix().credits), 'CC-BY-4.0').equal(licenseOf({ permission: 'consented' }), null);
    }
  )
  .from(
    'a fan edition can cite a video without changing its sharing permission',
    () => artistMix(),
    chart => {
      const video = { url: 'https://example.org/video', retrieved: '2026-11-25', title: '现场参考', kind: 'video' };
      chart.credits.references = [video];
      assert.deepEqual(artistMixProblems(chart), []);
      assert.deepEqual(readFile(new TextEncoder().encode(serializeArtistMix(chart))).value.credits, chart.credits);
      chart.credits.references = [{ kind: 'video', url: 'javascript:void(0)' }];
      assert.deepEqual(fields(artistMixProblems(chart)), ['credits.references']);
      Object.assign(chart.credits, { references: [video], permission: 'open-license' });
      assert.deepEqual(fields(artistMixProblems(chart)), ['credits.license']);
    }
  )
  .test('files are read strictly: no byte order mark, no repeated keys, not too large', () => {
    const bytes = text => new TextEncoder().encode(text);
    assert.ok(readFile(bytes(JSON.stringify(artistMix()))).value);
    expectAll
      .match(readFile(bytes(BOM + '{}')).problems[0].message, /BOM/)
      .match(readFile(bytes('{"id": "a", "id": "b"}')).problems[0].message, /两次/);
    assert.match(readFile(bytes('{"id": "\\ud800"}')).problems[0].message, /代理项/);
    expectAll
      .match(readFile(bytes('{')).problems[0].message, /JSON/)
      .match(readFile(new Uint8Array(MAX_BYTES + 1)).problems[0].message, /KB/);
  });
suite
  .test('files are written in a fixed order that reads back the same', () => {
    const { credits, ...rest } = artistMix({
      credits: { permission: 'original', authors: [{ url: 'https://example.org/me', name: '甲' }] },
    });
    const shuffled = { credits, ...rest },
      text = serializeArtistMix(shuffled);
    assert.match(text, /^\{\n {2}"format": "cheerbook-artist-mix",\n {2}"version": 1,\n {2}"artist"/);
    expectAll
      .match(text, /"bars": \[1, 2\]/)
      .match(text, /"name": "甲",\n\s+"url"/)
      .ok(text.endsWith('}\n'));
    assert.deepEqual(JSON.parse(text), JSON.parse(JSON.stringify(shuffled)));
    assert.equal(serializeProposal(JSON.parse(serializeProposal(proposal()))), serializeProposal(proposal()));
    expectAll
      .equal(suggestedID('Taigā! Faiyā! (Saibā)'), 'taiga-faiya-saiba')
      .equal(suggestedID('！？'), '')
      .equal(suggestedID('Taigā! {name}! {name:a}!'), 'taiga');
  })
  .test('accepted proposals join the library with their pages coded', () => {
    const next = acceptProposals(library, [
      proposal({ sources: [library.sources.C, 'https://example.org/new'] }),
      proposal({
        id: 'second-chant',
        text: 'ニ！バンメ！',
        romaji: 'Ni! Banme!',
        readings: { kana: ['に', 'ばんめ'], romaji: ['Ni', 'Banme'] },
        sources: ['https://example.org/new', 'https://example.net/other'],
      }),
    ]);
    expectAll.equal(library.entries.length + 2, next.entries.length, 'adds to the end').notEqual(next, library);
    assert.equal(Object.keys(library.sources).length + 2, Object.keys(next.sources).length);
    const [first, second] = next.entries.slice(-2);
    assert.equal(first.sources[0], 'C', 'a page the library cites keeps its code');
    const fresh = first.sources[1];
    expectAll
      .equal(next.sources[fresh], 'https://example.org/new')
      .equal(second.sources[0], fresh, 'the same new page gets one code');
    assert.deepEqual(Object.keys(first), [
      'id',
      'name',
      'kind',
      'text',
      'romaji',
      'bars',
      'positions',
      'sources',
      'readings',
      'retrieved',
    ]);
    assert.equal(first.retrieved, '2026-10-20');
    // A new page is stored as the browser resolves it: punycode host, escaped path.
    const resolved = acceptProposals(library, [
      proposal({ sources: ['https://例え.テスト/パス', 'https://EXAMPLE.net'] }),
    ]);
    assert.deepEqual(
      resolved.entries.at(-1).sources.map(code => resolved.sources[code]),
      ['https://xn--r8jz45g.xn--zckzah/%E3%83%91%E3%82%B9', 'https://example.net/']
    );
    const usable = suggest.libraryEntries(next).map(entry => entry.id);
    assert.ok(
      usable.includes('synthetic-chant') && usable.includes('second-chant'),
      'Both entries must be readable by the suggestion engine'
    );
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    const pages = codes => Object.fromEntries(codes.map(code => [code, 'https://example.org/' + code])),
      full = { ...library, sources: pages(letters) };
    assert.equal(acceptProposals(full, [proposal()]).entries.at(-1).sources[0], 'AA', 'Use two letters after source Z');
    const pool = pages([...letters, ...letters.flatMap(first => letters.map(last => first + last))]);
    checkEach(
      Object.keys(pool),
      gap => ({ ...pool }),
      (sources, gap) => {
        delete sources[gap];
        const first = gap === 'A' ? 'B' : 'A',
          alias = pool[first].replace('example.org', 'EXAMPLE.ORG:443');
        sources[gap === 'ZZ' ? 'ZY' : 'ZZ'] = alias;
        const next = acceptProposals({ ...library, sources }, [proposal({ sources: [alias, pool[gap]] })]);
        assert.deepEqual(next.entries.at(-1).sources, [first, gap], 'first historical spelling and free code ' + gap);
      }
    );
  })
  .from(
    'the community check covers mix/: proposals one after another, artist MIX, stray files',
    () =>
      checkFiles({
        'mix/proposals/synthetic-chant.mix.json': proposal(),
        'mix/proposals/twin-chant.mix.json': proposal({ id: 'twin-chant' }),
        'mix/artists/合成组合/fixture-call.mix.json': artistMix(),
        'mix/artists/合成组合/same-chant.mix.json': artistMix({ id: 'same-chant' }),
        'mix/artists/合成组合/notes.txt': 'x',
        'mix/README.md': '# MIX',
      }),
    ({ problems, proposals, mixes: records }) => {
      assert.deepEqual(
        proposals.map(item => item.path),
        ['mix/proposals/synthetic-chant.mix.json']
      );
      assert.deepEqual(
        problems.map(found => [found.file, found.code]),
        [
          ['mix/artists/合成组合/notes.txt', 'mixPath'],
          ['mix/proposals/twin-chant.mix.json', 'mix:text'],
          ['mix/artists/合成组合/same-chant.mix.json', 'duplicate'],
        ]
      );
      assert.equal(records.length, 1);
      assert.deepEqual(
        { ...records[0], sha256: 'x' },
        {
          path: 'mix/artists/合成组合/fixture-call.mix.json',
          sha256: 'x',
          artist: '合成组合',
          id: 'fixture-call',
          name: '合成口号',
          kind: 'call',
          text: '合成！最高！',
          authors: ['合成作者'],
          permission: 'original',
          license: 'CC-BY-4.0',
        }
      );
    }
  )
  .test('a chant is either an artist MIX or a library proposal, never both', () => {
    const {
      problems,
      proposals,
      mixes: records,
    } = checkFiles({
      // Acceptance would duplicate a published artist MIX.
      'mix/artists/合成组合/fixture-call.mix.json': artistMix({ kind: 'mix', text: 'ゴウセイ！テスト！' }),
      'mix/proposals/synthetic-chant.mix.json': proposal(),
    });
    assert.deepEqual(
      problems.map(found => [found.file, found.code]),
      [['mix/proposals/synthetic-chant.mix.json', 'mix:text']]
    );
    expectAll
      .match(problems[0].message, /艺人专属 MIX/)
      .equal(proposals.length, 0)
      .equal(records.length, 1);
    assert.equal(
      checkFiles({
        'mix/proposals/synthetic-chant.mix.json': proposal(),
        'mix/artists/合成组合/fixture-call.mix.json': artistMix({
          kind: 'mix',
          text: 'ゴウセイ！テスト！',
          id: 'fixture-call',
        }),
      }).problems.length,
      1,
      'Compare against the library including pending proposals'
    );
  })
  .from(
    'non-object MIX documents report their own errors and leave other submissions checkable',
    () => [null, false, 7, 'text', []],
    invalid => {
      const proposals = invalid.map((value, i) => [`mix/proposals/bad-${i}.mix.json`, JSON.stringify(value)]);
      const artists = invalid.map((value, i) => [`mix/artists/Group/bad-${i}.mix.json`, JSON.stringify(value)]);
      const root = makeLibrary(
          Object.fromEntries([...proposals, ...artists, ['mix/proposals/synthetic-chant.mix.json', proposal()]])
        ),
        result = checkLibrary(root);
      assert.deepEqual(
        result.problems.map(item => [item.file, item.code]),
        [...proposals, ...artists].map(([file]) => [file, 'mix:file'])
      );
      assert.equal(result.proposals.length, 1);
      fs.writeFileSync(path.join(root, 'spec/mix-library.json'), 'null');
      assert.ok(checkMixLibrary(root).every(item => item.code === 'mixLibrary'));
      assert.ok(checkMixLibrary(root).length > 0);
    }
  )
  .from(
    'a folder named like a contribution is refused',
    () => makeLibrary({}),
    root => {
      fs.mkdirSync(path.join(root, 'mix', 'artists', '合成组合', 'fixture-call.mix.json'), { recursive: true });
      fs.mkdirSync(path.join(root, 'cheers', '甲', '乙', '丙.cheer.json'), { recursive: true });
      assert.deepEqual(
        checkLibrary(root).problems.map(found => [found.file, found.code]),
        [
          ['cheers/甲/乙/丙.cheer.json', 'notRegularFile'],
          ['mix/artists/合成组合/fixture-call.mix.json', 'notRegularFile'],
        ]
      );
    }
  )
  .from(
    'symbolic links under mix/ are refused, not followed',
    () => makeLibrary({}),
    root => {
      fs.mkdirSync(path.join(root, 'mix', 'artists'), { recursive: true });
      fs.symlinkSync(path.join(root, 'spec'), path.join(root, 'mix', 'artists', 'link'));
      assert.deepEqual(
        checkLibrary(root).problems.map(found => [found.file, found.code]),
        [['mix/artists/link', 'notRegularFile']]
      );
    }
  );
const accept = (root, ...args) => runTool('accept-mix-proposals.js', ['--root', root, ...args], { source: root });
suite
  .test('the accept tool moves merged proposals into the library and deletes them', () => {
    const root = makeToolRepo({ 'mix/proposals/synthetic-chant.mix.json': proposal() }),
      dry = accept(root, '--check');
    expectAll
      .equal(dry.status, 0, dry.stderr)
      .match(dry.stdout, /可以并入 1 条/)
      .equal(textAt(root, 'spec', 'mix-library.json'), LIBRARY_TEXT);
    const run = accept(root);
    expectAll.equal(run.status, 0, run.stderr).ok(!existsAt(root, 'mix', 'proposals', 'synthetic-chant.mix.json'));
    const written = textAt(root, 'spec', 'mix-library.json');
    expectAll
      .equal(JSON.parse(written).entries.at(-1).id, 'synthetic-chant')
      .equal(serializeLibrary(JSON.parse(written)), written);
    expectAll.deepEqual(checkLibrary(root).problems, []).match(accept(root).stdout, /没有待并入/);
  })
  .test('a proposal that clashes after both merged is left for the maintainer; the rest of the work goes on', () => {
    const root = makeToolRepo({
      // Two pull requests, each green against the library of its time, merged one after the other.
      'mix/proposals/synthetic-chant.mix.json': proposal(),
      'mix/proposals/twin-chant.mix.json': proposal({ id: 'twin-chant' }),
    });
    const run = accept(root);
    expectAll
      .equal(run.status, 0, run.stderr)
      .match(run.stdout, /twin-chant\.mix\.json/)
      .match(run.stdout, /留在原处/);
    expectAll
      .equal(jsonAt(root, 'spec', 'mix-library.json').entries.at(-1).id, 'synthetic-chant')
      .ok(!existsAt(root, 'mix', 'proposals', 'synthetic-chant.mix.json'));
    assert.ok(existsAt(root, 'mix', 'proposals', 'twin-chant.mix.json'));
    assert.equal(
      runTool('check.js', [root], { source: root }).status,
      1,
      'Pending MIX proposals still need to pass review'
    );
    assert.deepEqual(buildSite(root, path.join(root, '_site')), { entries: 0, mixes: 0 });
    fs.writeFileSync(path.join(root, 'spec', 'mix-library.json'), '{');
    assert.equal(accept(root).status, 1, 'A broken library must stop the tool');
  })
  .from(
    'an artist MIX applies to its artist, and to named songs only when it names them',
    () => artistMix(),
    all => {
      const named = artistMix({ id: 'named', songs: ['合成曲目'] });
      assert.equal(appliesTo(all, { title: '任何歌', artist: '合成组合' }), 'artist');
      expectAll
        .equal(appliesTo(all, { title: '任何歌', artist: '合成組合' }), null)
        .equal(appliesTo(all, { title: '任何歌', artist: '别的组合、合成组合' }), 'artist');
      assert.equal(appliesTo(all, { title: '任何歌', artist: '别的组合 feat. 合成组合' }), 'artist');
      expectAll
        .equal(appliesTo(named, { title: '合成曲目', artist: '合成组合' }), 'song')
        .equal(appliesTo(named, { title: '另一首', artist: '合成组合' }), null);
      const found = artistEntries(
        [
          { path: 'mix/artists/合成组合/fixture-call.mix.json', ...all },
          { path: 'mix/artists/合成组合/named.mix.json', ...named },
          { path: 'mix/artists/合成组合/broken.mix.json', ...artistMix({ id: 'broken', bars: [0, 1] }) },
          { path: 'mix/artists/别的组合/fixture-call.mix.json', ...artistMix({ artist: '别的组合' }) },
        ],
        { title: '合成曲目', artist: '合成组合' }
      );
      expectAll
        .deepEqual(
          found.map(entry => [entry.id, entry.match]),
          [
            ['named', 'song'],
            ['fixture-call', 'artist'],
          ]
        )
        .equal(found[0].scope, 'artist');
      assert.deepEqual(artistEntries(null, {}), []);
    }
  );
const grid = suggest.makeGrid(0.5, 0, 'beatMap'); // Both tests use this beat, lyrics and blank chart by `artist`.
const line = (start, text) => ({ start, text, words: [{ start, end: start + 3.5, text }] });
const lyrics = { lines: [line(16, 'a'), line(20, 'b'), line(24, 'c'), line(64, 'd'), line(68, 'e')] };
const baseBy = artist => ({
  format: 'liveglow-cheer',
  version: 1,
  song: { title: '曲', artist, duration: 104 },
  offset: 0,
  members: [{ id: 'm1', name: 'Alpha', color: '#E4007F' }],
  events: [],
  credits: { authors: [{ name: '甲' }], sources: [], permission: 'original' },
});
suite
  .test('an inserted artist MIX carries its own name, and suggestions offer it for its gap', () => {
    const [entry] = artistEntries(
      [
        {
          path: 'mix/artists/合成组合/fixture-mix.mix.json',
          ...artistMix({
            id: 'fixture-mix',
            kind: 'mix',
            bars: [4, 4],
            positions: ['interlude'],
            readings: { romaji: ['Gōsei', 'Saikō'] },
          }),
        },
      ],
      { title: '曲', artist: '合成组合' }
    );
    const event = suggest.mixEvent(entry, 10, 18, 'm1');
    expectAll
      .equal(event.name, '合成口号')
      .equal(event.mixRef, undefined)
      .deepEqual(event.readings, { romaji: ['Gōsei', 'Saikō'] });
    const base = baseBy('合成组合'),
      inserted = suggest.insertMix(base, entry, 50, grid, 'm1'),
      placed = inserted.chart.events[inserted.index];
    expectAll.equal(placed.name, '合成口号').equal(eventTitle(placed, inserted.chart, library), '合成口号');
    expectAll
      .deepEqual(validateChart(inserted.chart).errors, [])
      .match(serialize(inserted.chart), /"name" : "合成口号"/);
    const offered = suggest.suggestions(lyrics, 104, grid, base, library, { extra: [entry] });
    assert.ok(
      offered
        .find(item => item.gap.kind === 'interlude')
        .candidates.some(run => run.length === 1 && run[0].scope === 'artist')
    );
    const without = suggest.suggestions(lyrics, 104, grid, base, library).find(item => item.gap.kind === 'interlude');
    assert.ok(without.candidates.every(run => run.every(mix => mix.scope !== 'artist')));
    assert.ok(
      offered.find(item => item.gap.kind === 'intro').candidates.every(run => run[0].scope !== 'artist'),
      'Offer in a listed position'
    );
    const nowhere = { ...entry, positions: [] };
    assert.ok(
      suggest
        .suggestions(lyrics, 104, grid, base, library, { extra: [nowhere] })
        .every(item => item.candidates.every(run => run[0] !== nowhere))
    );
  })
  .from(
    'an accepted proposal is suggested where its places say, and the built-in suggestions stay as they were',
    () => baseBy('组'),
    base => {
      const grown = acceptProposals(library, [proposal({ positions: ['interlude'], bars: [8, 18] })]);
      const runsOf = lib =>
        suggest
          .suggestions(lyrics, 104, grid, base, lib)
          .map(item => [item.gap.kind, item.candidates.map(run => run.map(mix => mix.id).join('+'))]);
      const before = runsOf(library),
        after = runsOf(grown);
      assert.deepEqual(
        after.find(([kind]) => kind === 'intro'),
        before.find(([kind]) => kind === 'intro'),
        'Preserve intro suggestions'
      );
      assert.ok(after.find(([kind]) => kind === 'interlude')[1].includes('synthetic-chant'));
      assert.ok(
        before.every(([, runs]) => runs.every(run => !run.includes('ppph') && !run.includes('arabic'))),
        'Exclude PPPH and the Arabic MIX'
      );
    }
  )
  .from(
    'the website lists artist MIX, publishes their files and one list for the editor',
    () => '<b>合成</b>',
    evil => {
      const file = `mix/artists/${evil.replace(/[<>/]/g, '_')}/fixture-call.mix.json`;
      const root = makeRepo({ [file]: artistMix({ artist: evil, songs: ['<i>曲</i>'] }) }),
        out = path.join(root, '_site'),
        original = bytesAt(root, file);
      assert.deepEqual(buildSite(root, out, { onVersion: () => fs.writeFileSync(path.join(root, file), '{}') }), {
        entries: 0,
        mixes: 1,
      });
      const page = textAt(out, 'mix', 'index.html');
      expectAll.doesNotMatch(page, /<b>合成|<i>曲/).match(page, /&lt;b&gt;合成&lt;\/b&gt;/);
      expectAll
        .match(page, /\/editor\/mix\/\?mix=/)
        .match(page, /\/editor\/mix\/\?type=proposal/)
        .ok(existsAt(out, file));
      assert.deepEqual(bytesAt(out, file), original, 'the download keeps the bytes checked for the index');
      const list = jsonAt(out, 'mix', 'artists.json');
      expectAll.equal(list.mixes.length, 1).equal(list.mixes[0].path, file).equal(list.mixes[0].artist, evil);
      expectAll
        .equal(jsonAt(out, 'index.json').mixes[0].path, file)
        .match(textAt(out, '_headers'), /\/mix\/artists\/\*\n {2}Access-Control-Allow-Origin: \*/);
    }
  )
  .test('a pull request keeps MIX contributions apart from other changes', () => {
    expectAll
      .equal(scope('mix/proposals/a.mix.json\0').status, 0)
      .equal(scope('mix/artists/甲/a.mix.json\0cheers/a/b/c.cheer.json\0').status, 0);
    expectAll
      .equal(scope('mix/artists/甲/a.mix.json\0lib/mixes.js\0').status, 1)
      .equal(scope('mix/artists/甲/a.mix.json\0contributors.json\0').status, 1);
    const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-scope-')); // Reject mixed proposal and library edits even without files.
    fs.mkdirSync(path.join(tree, 'mix', 'proposals'), { recursive: true });
    fs.writeFileSync(path.join(tree, 'mix', 'proposals', 'kept.mix.json'), '{}');
    const scopeIn = input => scope(input, undefined, tree);
    assert.equal(scope('mix/proposals/a.mix.json\0spec/mix-library.json\0').status, 1, 'no --root, no exception');
    assert.equal(
      scopeIn('mix/proposals/kept.mix.json\0spec/mix-library.json\0').status,
      1,
      'the proposal is still there'
    );
    assert.equal(scopeIn('mix/proposals/a.mix.json\0mix/proposals/kept.mix.json\0spec/mix-library.json\0').status, 1);
    // Accepting proposals removes them while updating the library. This is allowed but still requires maintainer review.
    for (const accepted of [
      'mix/proposals/a.mix.json\0spec/mix-library.json\0',
      'contributors.json\0mix/proposals/a.mix.json\0mix/proposals/b.mix.json\0spec/mix-library.json\0',
    ]) {
      const run = scopeIn(accepted);
      expectAll.equal(run.status, 0, accepted).match(run.stdout, /逐行审查/);
    }
    [
      'mix/proposals/a.mix.json\0contributors.json\0',
      'mix/proposals/a.mix.json\0spec/mix-library.json\0lib/mixes.js\0', // Nothing else may ride along.
      'mix/proposals/a.mix.json\0spec/mix-library.json\0spec/cheer.schema.json\0',
      'mix/artists/甲/a.mix.json\0spec/mix-library.json\0',
      'mix/proposals/a.mix.json\0cheers/a/b/c.cheer.json\0spec/mix-library.json\0',
      'cheers/a/b/c.cheer.json\0spec/mix-library.json\0',
    ].forEach(mixed => assert.equal(scopeIn(mixed).status, 1, mixed));
    assert.match(scope('contributors.json\0').stdout, /逐行审查/);
  })
  .test('a damaged contributors.json fails the check', () => {
    assert.deepEqual(
      checkFiles({ 'contributors.json': { format: 'cheerbook-contributors', version: 1, files: {} } }).problems,
      []
    );
    const broken = checkFiles({
      'contributors.json':
        '{"format": "cheerbook-contributors", "version": 1, "files": {"cheers/a/b/c.cheer.json": {"id": "x"}}}',
    });
    assert.deepEqual(
      broken.problems.map(found => [found.file, found.code]),
      [['contributors.json', 'contributors']]
    );
  });
