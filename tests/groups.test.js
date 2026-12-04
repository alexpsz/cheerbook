'use strict';
// lib/groups.js: the built-in member lists (Liveglow runs the copy it pinned; its
// CheerBookLogic tests read that copy's answers) and CheerEditor.addMembers.
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../lib/groups');
const cheer = require('../lib/cheer');
const { CheerEditor, newChart, validateChart } = require('../lib/editor');

test('three groups, current members only, each a valid member list', () => {
  assert.deepEqual(G.groupList(), [
    { id: 'equal-love', name: '＝LOVE', count: 10 },
    { id: 'not-equal-me', name: '≠ME', count: 11 },
    { id: 'nearly-equal-joy', name: '≒JOY', count: 12 },
  ]);
  for (const group of G.GROUPS) {
    const names = group.members.map(member => member.name);
    assert.equal(new Set(names).size, names.length, group.id + ' names are distinct');
    for (const member of group.members) {
      assert.match(member.color, /^#[0-9A-F]{6}$/, member.name);
      assert.ok(cheer.length(member.name) <= 32 && !cheer.isBlank(member.name), member.name);
      assert.ok(!cheer.isBlank(member.fullName) && member.fullName !== member.name, member.fullName);
    }
    // The whole group makes a chart the reader accepts.
    const editor = new CheerEditor(newChart({ title: '合成曲', artist: group.name, duration: 200 }, '合成作者'));
    editor.addMembers(G.membersToAdd(editor.chart, group.id).add);
    assert.equal(validateChart(editor.chart).valid, true, group.id);
  }
});

test('the song\'s artist picks its group, written any of the usual ways', () => {
  for (const [artist, id] of [['＝LOVE', 'equal-love'], ['=LOVE', 'equal-love'], ['=love', 'equal-love'], [' イコラブ ', 'equal-love'],
    ['≠ME', 'not-equal-me'], ['ノイミー', 'not-equal-me'], ['≒JOY', 'nearly-equal-joy'], ['≒ＪＯＹ', 'nearly-equal-joy'], ['ニアジョイ', 'nearly-equal-joy']]) {
    assert.equal(G.groupForArtist(artist), id, artist);
  }
  for (const artist of ['LOVE', 'ME', 'JOY', '合成组合', '', null, undefined]) assert.equal(G.groupForArtist(artist), null, String(artist));
  // The id a community file's folder is named after (and its artist may carry) finds the group too.
  assert.equal(G.groupForArtist('nearly-equal-joy'), 'nearly-equal-joy');
});

test('the artist is shown as the group\'s own name when it is a built-in group, else as written', () => {
  assert.equal(G.artistName('nearly-equal-joy'), '≒JOY');
  assert.equal(G.artistName('ニアジョイ'), '≒JOY');
  assert.equal(G.artistName('=love'), '＝LOVE');
  assert.equal(G.artistName(' 合成组合 '), '合成组合');
  for (const artist of ['', null, undefined, 3]) assert.equal(G.artistName(artist), '');
});

test('adding a group skips members already in the chart and is one undo step', () => {
  const editor = new CheerEditor(newChart({ title: '合成曲', artist: '≠ME', duration: 200 }, '合成作者'));
  editor.addMember('尾木波菜', '#000000');
  const plan = G.membersToAdd(editor.chart, 'not-equal-me');
  assert.equal(plan.group, '≠ME');
  assert.equal(plan.skipped, 1, 'a name written without the space is the same member');
  assert.equal(plan.add.length, 10);
  assert.equal(plan.add[0].name, 'きらりん/きらり', 'members are added under their call name');
  const ids = editor.addMembers(plan.add);
  assert.deepEqual(ids.slice(0, 2), ['m2', 'm3']);
  assert.equal(editor.chart.members.length, 11);
  assert.equal(editor.currentMember, 'm1', 'the current member stays');
  editor.undo();
  assert.equal(editor.chart.members.length, 1);
  assert.equal(G.membersToAdd(editor.chart, 'nobody'), null);
  assert.deepEqual(editor.addMembers([]), []);
  assert.equal(editor.canRedo, true, 'an empty add is no undo step');
});

test('members are added under the name fans shout, and found again by their full name', () => {
  // Call names that differ from the nickname, and the two forms kept where call guides disagree.
  const call = name => G.GROUPS.flatMap(group => group.members).find(member => member.fullName === name).name;
  assert.equal(call('齋藤 樹愛羅'), 'きあら');
  assert.equal(call('髙橋 舞'), 'まいちゃん');
  assert.equal(call('天野 香乃愛'), 'このあ/このたん');
  assert.equal(call('山田 杏佳'), 'ももか/ももちゃん');
  assert.equal(G.fullNameFor('みりにゃ'), '大谷 映美里');
  assert.equal(G.fullNameFor(' みりにゃ '), '大谷 映美里');
  assert.equal(G.fullNameFor('合成成员'), null);
  // A member added earlier under the full name, or already under the call name, is skipped.
  const editor = new CheerEditor(newChart({ title: '合成曲', artist: '≒JOY', duration: 200 }, '合成作者'));
  editor.addMember('逢田 珠里依', '#000000');
  editor.addMember('あゆみん', '#000000');
  const plan = G.membersToAdd(editor.chart, 'nearly-equal-joy');
  assert.equal(plan.skipped, 2);
  assert.ok(!plan.add.some(member => member.name === 'じゅりい' || member.name === 'あゆみん'));
});

test('a member renamed to one of its two call forms is still found', () => {
  const editor = new CheerEditor(newChart({ title: '合成曲', artist: '≒JOY', duration: 200 }, '合成作者'));
  editor.addMembers(G.membersToAdd(editor.chart, 'nearly-equal-joy').add);
  const id = editor.chart.members.find(member => member.name === 'このあ/このたん').id;
  editor.edit(draft => { draft.members.find(member => member.id === id).name = 'このたん'; });
  assert.equal(G.membersToAdd(editor.chart, 'nearly-equal-joy').add.length, 0);
  assert.equal(G.fullNameFor('このたん'), '天野 香乃愛');
  assert.equal(G.fullNameFor('このあ'), '天野 香乃愛');
});

test('no name form is shared by two built-in members, so a name finds one member', () => {
  const owner = new Map();
  for (const member of G.GROUPS.flatMap(group => group.members)) {
    for (const form of new Set([member.name, ...member.name.split('/'), member.fullName].map(name => name.normalize('NFKC').toLowerCase().replace(/[\s　]+/g, '')))) {
      assert.ok(!owner.has(form), `${form}: ${owner.get(form)} and ${member.fullName}`);
      owner.set(form, member.fullName);
    }
  }
});

test('renaming offers the name fans shout, both forms where call guides differ', () => {
  assert.deepEqual(G.callNamesFor('天野 香乃愛'), { fullName: '天野 香乃愛', choices: ['このあ', 'このたん'] });
  assert.deepEqual(G.callNamesFor('天野香乃愛'), G.callNamesFor('天野 香乃愛'), 'the full name written without the space');
  assert.deepEqual(G.callNamesFor('このあ/このたん'), G.callNamesFor('このたん'), 'the call name as added, or one form of it');
  assert.deepEqual(G.callNamesFor('大谷 映美里'), { fullName: '大谷 映美里', choices: ['みりにゃ'] });
  assert.deepEqual(G.callNamesFor(' みりにゃ '), { fullName: '大谷 映美里', choices: ['みりにゃ'] });
  for (const name of ['合成成员', '', '   ', null, undefined, 3]) assert.equal(G.callNamesFor(name), null, String(name));
});

test('members still under a full name, or under both forms, can take the call name in one step', () => {
  const chart = newChart({ title: '合成曲', artist: '≒JOY', duration: 200 }, '合成作者');
  chart.members = [
    { id: 'm1', name: '逢田 珠里依', color: '#7E2E2D' }, // full name: one call name
    { id: 'm2', name: '天野香乃愛', color: '#F79AB9' }, // full name of a two-form one
    { id: 'm3', name: 'りこ/りこちゃん', color: '#08843C' }, // both forms, as added
    { id: 'm4', name: 'ありす', color: '#76BFB4' }, // already a call name
    { id: 'm5', name: '合成成员', color: '#000000' }, // not built in
    { id: 'm6', name: '村山 結香', color: '#C0292E' },
    { id: 'm7', name: 'ゆうか', color: '#C0292F' }, // another member already has that name
    { id: 'm8', name: '山田 杏佳', color: '#D4447F' },
    { id: 'm9', name: 'ももちゃん', color: '#D4447F' }, // takes one of the two forms
  ];
  assert.deepEqual(G.callNameUpdates(chart), [
    { id: 'm1', name: '逢田 珠里依', fullName: '逢田 珠里依', choices: ['じゅりい'] },
    { id: 'm2', name: '天野香乃愛', fullName: '天野 香乃愛', choices: ['このあ', 'このたん'] },
    { id: 'm3', name: 'りこ/りこちゃん', fullName: '藤沢 莉子', choices: ['りこ', 'りこちゃん'] },
    { id: 'm8', name: '山田 杏佳', fullName: '山田 杏佳', choices: ['ももか'] },
  ]);
  // The same member listed twice: only the first is offered, so the two never end with one name.
  chart.members = [{ id: 'm1', name: '逢田 珠里依', color: '#7E2E2D' }, { id: 'm2', name: '逢田珠里依', color: '#7E2E2D' }, { id: 'm3', name: '天野 香乃愛', color: '#F79AB9' }, { id: 'm4', name: 'このあ/このたん', color: '#F79AB9' }];
  assert.deepEqual(G.callNameUpdates(chart).map(update => update.id), ['m1', 'm3']);
  assert.deepEqual(G.callNameUpdates(newChart({ title: '合成曲', artist: '合成', duration: 200 }, '')), []);
  assert.deepEqual(G.callNameUpdates(null), []);
  assert.deepEqual(G.callNameUpdates({ members: [null, { id: 'm1' }, { id: 'm2', name: 5 }] }), []);
});

test('a whole group added under full names (a draft from before call names) can all be renamed', () => {
  for (const group of G.GROUPS) {
    const chart = newChart({ title: '合成曲', artist: group.name, duration: 200 }, '合成作者');
    chart.members = group.members.map((member, i) => ({ id: 'm' + (i + 1), name: member.fullName, color: member.color }));
    const updates = G.callNameUpdates(chart);
    assert.equal(updates.length, group.members.length, group.id);
    assert.deepEqual(updates.map(update => update.choices.join('/')), group.members.map(member => member.name), group.id);
  }
});

test('call names convert between hiragana and katakana, and match either way', () => {
  assert.equal(G.toKatakana('あゆみん'), 'アユミン');
  assert.equal(G.toKatakana('りこちゃん'), 'リコチャン');
  assert.equal(G.toKatakana('じゅりい/ゆうかー'), 'ジュリイ/ユウカー', 'the long-vowel mark and the slash stay as they are');
  assert.equal(G.toHiragana('アユミン'), 'あゆみん');
  assert.equal(G.toHiragana('合成ABC'), '合成ABC');
  assert.equal(G.inScript('このあ', 'katakana'), 'コノア');
  assert.equal(G.inScript('コノア', 'hiragana'), 'このあ');
  assert.equal(G.inScript('このあ', 'other'), 'このあ');
  // A call name typed in katakana is the same built-in member.
  assert.deepEqual(G.callNamesFor('アユミン'), G.callNamesFor('あゆみん'));
  // A member already renamed to the katakana form is not offered again, and blocks that name for others.
  const chart = newChart({ title: '合成曲', artist: '≒JOY', duration: 200 }, '合成作者');
  chart.members = [
    { id: 'm1', name: 'アユミン', color: '#83438D' },
    { id: 'm2', name: '村山 結香', color: '#C0292E' },
    { id: 'm3', name: 'ユウカ', color: '#C0292F' },
  ];
  assert.deepEqual(G.callNameUpdates(chart), []);
});

test('adding a group and renaming follow the chosen script', () => {
  const chart = newChart({ title: '合成曲', artist: '≒JOY', duration: 200 }, '合成作者');
  const katakana = G.membersToAdd(chart, 'nearly-equal-joy', 'katakana').add.map(member => member.name);
  assert.ok(katakana.includes('アユミン') && katakana.includes('コノア/コノタン'), katakana.join(' '));
  assert.ok(G.membersToAdd(chart, 'nearly-equal-joy').add.some(member => member.name === 'あゆみん'), 'without a script, as listed');
  chart.members = [
    { id: 'm1', name: 'あゆみん', color: '#83438D' }, // a call name in hiragana: offered in katakana
    { id: 'm2', name: 'ユウカ', color: '#C0292E' }, // already katakana: nothing to do
    { id: 'm3', name: '天野 香乃愛', color: '#F79AB9' }, // full name: both forms, in katakana
  ];
  assert.deepEqual(G.callNameUpdates(chart, 'katakana'), [
    { id: 'm1', name: 'あゆみん', fullName: '市原 愛弓', choices: ['アユミン'] },
    { id: 'm3', name: '天野 香乃愛', fullName: '天野 香乃愛', choices: ['コノア', 'コノタン'] },
  ]);
  assert.deepEqual(G.callNameUpdates(chart, 'hiragana').map(update => [update.id, update.choices]), [['m2', ['ゆうか']], ['m3', ['このあ', 'このたん']]]);
});
