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

test('tab transform maps unequal, fractional or vertical bounds onto the painted box', () => {
  const { tabTransform } = require('../lib/editor-motion');
  const from = { left: 10.5, top: 4, width: 50, height: 32 };
  const to = { left: 62.5, top: 4, width: 80, height: 32 };
  assert.deepEqual(tabTransform(from, to), { x: -52, y: 0, scaleX: 0.625, scaleY: 1 });
  assert.deepEqual(tabTransform(from, { ...from, top: 40 }), { x: 0, y: -36, scaleX: 1, scaleY: 1 });
  assert.equal(tabTransform(from, { ...to, width: 0 }), null);
});
