'use strict';
// lib/groups.js: the built-in member lists (Liveglow runs the same file; its CheerBookLogic tests
// read the same answers) and CheerEditor.addMembers.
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
