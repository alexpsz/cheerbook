'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { menuOrigin, motionMilliseconds } = require('../lib/editor-motion');

test('menu pivot follows the anchor after placement against a viewport edge', () => {
  const anchor = { left: 230, right: 270 };
  assert.equal(menuOrigin(anchor, 40, 230, 'bottom'), 'right bottom');
  assert.equal(menuOrigin(anchor, 205, 230, 'top'), 'left top');
});

test('motion tokens accept CSS seconds and milliseconds, including reduced motion', () => {
  assert.equal(motionMilliseconds(' 0.22s '), 220);
  assert.equal(motionMilliseconds('140ms'), 140);
  assert.equal(motionMilliseconds('0ms'), 0);
  assert.equal(motionMilliseconds(''), 0);
});
