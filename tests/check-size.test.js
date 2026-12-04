'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { inspect, SLACK } = require('../tools/check-size');

const limits = { default: 1200, over: { 'big.js': 6400 } };

test('a file within the default limit passes, one line over fails', () => {
  assert.deepEqual(inspect(limits, { 'a.js': 1200, 'big.js': 6400 }), []);
  assert.match(inspect(limits, { 'a.js': 1201, 'big.js': 6400 })[0], /a\.js 有 1201 行，超过 1200 行/);
});

test('a registered large file may not grow past its own cap', () => {
  assert.match(inspect(limits, { 'big.js': 6401 })[0], /超过登记的上限 6400/);
});

test('a registered large file that shrank must have its cap lowered', () => {
  assert.deepEqual(inspect(limits, { 'big.js': 6400 - SLACK }), []);
  assert.match(inspect(limits, { 'big.js': 6400 - SLACK - 1 })[0], /调低到 6299/);
  assert.match(inspect(limits, { 'big.js': 900 })[0], /删除这一条/);
});

test('stale or pointless registrations are reported', () => {
  assert.match(inspect(limits, {})[0], /登记了不存在的文件 big\.js/);
  assert.match(inspect({ default: 1200, over: { 'a.js': 1000 } }, { 'a.js': 10 }).join('\n'), /不高于默认值/);
});
