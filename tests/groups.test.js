'use strict'; // Verify built-in member lists against this repository's version.
const { cue, suite, assert, expectAll } = require('./helpers.cjs'),
  G = require('../lib/groups'),
  cheer = require('../lib/cheer');
const { CheerEditor } = require('../lib/editor-model'),
  { newChart, validateChart } = require('../lib/editor');
const groupChart = (artist = '≒JOY') => newChart(cue.song(200, '合成曲', artist), '合成作者');
suite
  .test('three groups, current members only, each a valid member list', () => {
    assert.deepEqual(G.groupList(), [
      { id: 'equal-love', name: '＝LOVE', count: 10 },
      { id: 'not-equal-me', name: '≠ME', count: 11 },
      { id: 'nearly-equal-joy', name: '≒JOY', count: 12 },
    ]);
    for (const group of G.GROUPS) {
      for (const alias of [group.id, group.name, ...group.aliases]) assert.equal(G.groupForArtist(alias), group.id);
      const names = group.members.map(member => member.name);
      assert.equal(new Set(names).size, names.length, group.id + ' names are distinct');
      for (const member of group.members) {
        expectAll
          .match(member.color, /^#[0-9A-F]{6}$/, member.name)
          .ok(cheer.length(member.name) <= 32 && !cheer.isBlank(member.name), member.name);
        assert.ok(!cheer.isBlank(member.fullName) && member.fullName !== member.name, member.fullName);
      }
      const editor = new CheerEditor(groupChart(group.name)); // The whole group makes a chart the reader accepts.
      editor.addMembers(G.membersToAdd(editor.chart, group.id).add);
      assert.equal(validateChart(editor.chart).valid, true, group.id);
    }
  })
  .test("the song's artist picks its group, written any of the usual ways", () => {
    for (const [artist, id] of [
      ['＝LOVE', 'equal-love'],
      ['=LOVE', 'equal-love'],
      ['=love', 'equal-love'],
      [' イコラブ ', 'equal-love'],
      ['≠ME', 'not-equal-me'],
      ['ノイミー', 'not-equal-me'],
      ['≒JOY', 'nearly-equal-joy'],
      ['≒ＪＯＹ', 'nearly-equal-joy'],
      ['ニアジョイ', 'nearly-equal-joy'],
    ])
      assert.equal(G.groupForArtist(artist), id, artist);
    for (const artist of ['LOVE', 'ME', 'JOY', '合成组合', '', null, undefined])
      assert.equal(G.groupForArtist(artist), null, String(artist));
    assert.equal(
      G.groupForArtist('nearly-equal-joy'),
      'nearly-equal-joy',
      'Accept the group ID used in community folders'
    );
  })
  .test("the artist is shown as the group's own name when it is a built-in group, else as written", () => {
    expectAll
      .equal(G.artistName('nearly-equal-joy'), '≒JOY')
      .equal(G.artistName('ニアジョイ'), '≒JOY')
      .equal(G.artistName('=love'), '＝LOVE');
    assert.equal(G.artistName(' 合成组合 '), '合成组合');
    for (const artist of ['', null, undefined, 3]) assert.equal(G.artistName(artist), '');
  })
  .from(
    'adding a group skips members already in the chart and is one undo step',
    () => new CheerEditor(groupChart('≠ME')),
    editor => {
      editor.addMember('尾木波菜', '#000000');
      const plan = G.membersToAdd(editor.chart, 'not-equal-me');
      expectAll
        .equal(plan.group, '≠ME')
        .equal(plan.skipped, 1, 'a name written without the space is the same member')
        .equal(plan.add.length, 10);
      expectAll
        .equal(plan.add[0].name, 'きらりん/きらり', 'members are added under their call name')
        .deepEqual(editor.addMembers(plan.add).slice(0, 2), ['m2', 'm3']);
      expectAll.equal(editor.chart.members.length, 11).equal(editor.currentMember, 'm1', 'the current member stays');
      editor.undo();
      expectAll
        .equal(editor.chart.members.length, 1)
        .equal(G.membersToAdd(editor.chart, 'nobody'), null)
        .deepEqual(editor.addMembers([]), []);
      assert.equal(editor.canRedo, true, 'an empty add is no undo step');
    }
  )
  .test('members are added under the name fans shout, and found again by their full name', () => {
    const call = name => G.GROUPS.flatMap(group => group.members).find(member => member.fullName === name).name;
    assert.equal(call('齋藤 樹愛羅'), 'きあら', 'Preserve a distinct call name when it differs from the nickname');
    expectAll
      .equal(call('髙橋 舞'), 'まいちゃん')
      .equal(call('天野 香乃愛'), 'このあ/このたん')
      .equal(call('山田 杏佳'), 'ももか/ももちゃん');
    expectAll
      .equal(G.fullNameFor('みりにゃ'), '大谷 映美里')
      .equal(G.fullNameFor(' みりにゃ '), '大谷 映美里')
      .equal(G.fullNameFor('合成成员'), null);
    const editor = new CheerEditor(groupChart());
    editor.addMember('逢田 珠里依', '#000000');
    editor.addMember('あゆみん', '#000000');
    const plan = G.membersToAdd(editor.chart, 'nearly-equal-joy');
    assert.equal(plan.skipped, 2, 'Skip a member already listed by full name or call name');
    assert.ok(!plan.add.some(member => member.name === 'じゅりい' || member.name === 'あゆみん'));
  })
  .from(
    'a member renamed to one of its two call forms is still found',
    () => new CheerEditor(groupChart()),
    editor => {
      editor.addMembers(G.membersToAdd(editor.chart, 'nearly-equal-joy').add);
      const id = editor.chart.members.find(member => member.name === 'このあ/このたん').id;
      editor.edit(draft => {
        draft.members.find(member => member.id === id).name = 'このたん';
      });
      expectAll
        .equal(G.membersToAdd(editor.chart, 'nearly-equal-joy').add.length, 0)
        .equal(G.fullNameFor('このたん'), '天野 香乃愛');
      assert.equal(G.fullNameFor('このあ'), '天野 香乃愛');
    }
  )
  .from(
    'no name form is shared by two built-in members, so a name finds one member',
    () => new Map(),
    owner => {
      for (const member of G.GROUPS.flatMap(group => group.members)) {
        for (const form of new Set(
          [member.name, ...member.name.split('/'), member.fullName].map(name =>
            name
              .normalize('NFKC')
              .toLowerCase()
              .replace(/[\s　]+/g, '')
          )
        )) {
          assert.ok(!owner.has(form), `${form}: ${owner.get(form)} and ${member.fullName}`);
          assert.equal(G.fullNameFor(G.toKatakana(form)), member.fullName);
          owner.set(form, member.fullName);
        }
      }
    }
  )
  .test('renaming offers the name fans shout, both forms where call guides differ', () => {
    assert.deepEqual(G.callNamesFor('天野 香乃愛'), { fullName: '天野 香乃愛', choices: ['このあ', 'このたん'] });
    assert.deepEqual(
      G.callNamesFor('天野香乃愛'),
      G.callNamesFor('天野 香乃愛'),
      'the full name written without the space'
    );
    assert.deepEqual(
      G.callNamesFor('このあ/このたん'),
      G.callNamesFor('このたん'),
      'the call name as added, or one form of it'
    );
    assert.deepEqual(G.callNamesFor('大谷 映美里'), { fullName: '大谷 映美里', choices: ['みりにゃ'] });
    assert.deepEqual(G.callNamesFor(' みりにゃ '), { fullName: '大谷 映美里', choices: ['みりにゃ'] });
    for (const name of ['合成成员', '', '   ', null, undefined, 3])
      assert.equal(G.callNamesFor(name), null, String(name));
  })
  .from(
    'members still under a full name, or under both forms, can take the call name in one step',
    () => groupChart(),
    chart => {
      chart.members = [
        cue.member('m1', '逢田 珠里依', '#7E2E2D'),
        cue.member('m2', '天野香乃愛', '#F79AB9'), // One full name per call type.
        cue.member('m3', 'りこ/りこちゃん', '#08843C'),
        cue.member('m4', 'ありす', '#76BFB4'),
        cue.member('m5', '合成成员', '#000000'), // Both calls, a single call and an unknown member.
        cue.member('m6', '村山 結香', '#C0292E'),
        cue.member('m7', 'ゆうか', '#C0292F'), // The single call is already taken.
        cue.member('m8', '山田 杏佳', '#D4447F'),
        cue.member('m9', 'ももちゃん', '#D4447F'), // One of the two calls is taken.
      ];
      assert.deepEqual(G.callNameUpdates(chart), [
        { id: 'm1', name: '逢田 珠里依', fullName: '逢田 珠里依', choices: ['じゅりい'] },
        { id: 'm2', name: '天野香乃愛', fullName: '天野 香乃愛', choices: ['このあ', 'このたん'] },
        { id: 'm3', name: 'りこ/りこちゃん', fullName: '藤沢 莉子', choices: ['りこ', 'りこちゃん'] },
        { id: 'm8', name: '山田 杏佳', fullName: '山田 杏佳', choices: ['ももか'] },
      ]);
      chart.members = [
        cue.member('m1', '逢田 珠里依', '#7E2E2D'),
        cue.member('m2', '逢田珠里依', '#7E2E2D'),
        cue.member('m3', '天野 香乃愛', '#F79AB9'),
        cue.member('m4', 'このあ/このたん', '#F79AB9'),
      ];
      assert.deepEqual(
        G.callNameUpdates(chart).map(update => update.id),
        ['m1', 'm3'],
        'Offer just the first occurrence of a repeated member'
      );
      assert.deepEqual(G.callNameUpdates(newChart(cue.song(200, '合成曲', '合成'), '')), []);
      expectAll
        .deepEqual(G.callNameUpdates(null), [])
        .deepEqual(G.callNameUpdates({ members: [null, { id: 'm1' }, { id: 'm2', name: 5 }] }), []);
    }
  )
  .rows(
    'a whole group added under full names (a draft from before call names) can all be renamed',
    () => G.GROUPS,
    group => {
      const chart = groupChart(group.name);
      chart.members = group.members.map((member, i) => cue.member('m' + (i + 1), member.fullName, member.color));
      const updates = G.callNameUpdates(chart);
      assert.equal(updates.length, group.members.length, group.id);
      assert.deepEqual(
        updates.map(update => update.choices.join('/')),
        group.members.map(member => member.name),
        group.id
      );
    }
  )
  .test('call names convert between hiragana and katakana, and match either way', () => {
    expectAll.equal(G.toKatakana('あゆみん'), 'アユミン').equal(G.toKatakana('りこちゃん'), 'リコチャン');
    assert.equal(
      G.toKatakana('じゅりい/ゆうかー'),
      'ジュリイ/ユウカー',
      'the long-vowel mark and the slash stay as they are'
    );
    expectAll.equal(G.toHiragana('アユミン'), 'あゆみん').equal(G.toHiragana('合成ABC'), '合成ABC');
    expectAll
      .equal(G.inScript('このあ', 'katakana'), 'コノア')
      .equal(G.inScript('コノア', 'hiragana'), 'このあ')
      .equal(G.inScript('このあ', 'other'), 'このあ');
    assert.deepEqual(
      G.callNamesFor('アユミン'),
      G.callNamesFor('あゆみん'),
      'Match a built-in call name across kana scripts'
    );
    const chart = groupChart();
    chart.members = [
      cue.member('m1', 'アユミン', '#83438D'),
      cue.member('m2', '村山 結香', '#C0292E'),
      cue.member('m3', 'ユウカ', '#C0292F'),
    ];
    assert.deepEqual(
      G.callNameUpdates(chart),
      [],
      'A current katakana name remains reserved and is never offered again'
    );
  })
  .from(
    'adding a group and renaming follow the chosen script',
    () => groupChart(),
    chart => {
      const katakana = G.membersToAdd(chart, 'nearly-equal-joy', 'katakana').add.map(member => member.name);
      assert.ok(katakana.includes('アユミン') && katakana.includes('コノア/コノタン'), katakana.join(' '));
      assert.ok(
        G.membersToAdd(chart, 'nearly-equal-joy').add.some(member => member.name === 'あゆみん'),
        'without a script, as listed'
      );
      chart.members = [
        cue.member('m1', 'あゆみん', '#83438D'),
        cue.member('m2', 'ユウカ', '#C0292E'), // Hiragana to convert and katakana to keep.
        cue.member('m3', '天野 香乃愛', '#F79AB9'), // Both calls of the full name.
      ];
      assert.deepEqual(G.callNameUpdates(chart, 'katakana'), [
        { id: 'm1', name: 'あゆみん', fullName: '市原 愛弓', choices: ['アユミン'] },
        { id: 'm3', name: '天野 香乃愛', fullName: '天野 香乃愛', choices: ['コノア', 'コノタン'] },
      ]);
      assert.deepEqual(
        G.callNameUpdates(chart, 'hiragana').map(update => [update.id, update.choices]),
        [
          ['m2', ['ゆうか']],
          ['m3', ['このあ', 'このたん']],
        ]
      );
    }
  );
