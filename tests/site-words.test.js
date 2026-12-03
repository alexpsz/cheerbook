'use strict';
// The words of the home and MIX pages' own scripts: the search count is one plural message per page,
// chosen by the count in the page's language, never a number glued to a unit.
const test = require('node:test');
const assert = require('node:assert/strict');
const { word } = require('../site/app');
const B = require('../lib/browse');

const zh = { locale: 'zh-Hans', messages: { 'site.filter.foundCheers': { other: '找到 {count} 份应援' }, 'site.filter.none': '没有找到' } };
const en = { locale: 'en', messages: { 'site.filter.foundCheers': { one: 'Found {count} cheer', other: 'Found {count} cheers' }, 'x.brace': '{{name}} is {name}' } };

test('the search count is chosen by the plural rules of the page’s language', () => {
  assert.equal(word('site.filter.foundCheers', { count: 3 }, zh), '找到 3 份应援');
  assert.equal(word('site.filter.foundCheers', { count: 1 }, en), 'Found 1 cheer');
  assert.equal(word('site.filter.foundCheers', { count: 2 }, en), 'Found 2 cheers');
  assert.equal(word('site.filter.none', {}, zh), '没有找到');
});

test('braces are literal when doubled, a missing parameter stays as written, a missing word shows its key', () => {
  assert.equal(word('x.brace', { name: 'A' }, en), '{name} is A');
  assert.equal(word('x.brace', {}, en), '{name} is {name}');
  assert.equal(word('site.filter.absent', {}, en), 'site.filter.absent');
  assert.equal(word('site.filter.none', {}, undefined), 'site.filter.none');
});

test('video labels name the kinds in the page’s language, Chinese by default', () => {
  const video = { platform: 'bilibili', id: 'BV1Fa4y1z7Qx', page: 2, kind: 'live' };
  assert.equal(B.videoLabel(video), 'Bilibili P2 · 现场');
  assert.equal(B.videoLabel(video, { live: 'Live' }), 'Bilibili P2 · Live');
  // A kind the names leave out, or one the format does not define, adds nothing.
  assert.equal(B.videoLabel(video, {}), 'Bilibili P2');
  assert.equal(B.videoLabel({ platform: 'youtube', id: 'Synth0Video', kind: 'toString' }, { toString: 'x' }), 'YouTube');
  assert.deepEqual(B.videoLabels([video, video], { live: 'Live' }), ['Bilibili P2 · Live 1', 'Bilibili P2 · Live 2']);
});
