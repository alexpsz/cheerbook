'use strict';
const { suite, assert, expectAll } = require('./helpers.cjs'),
  { menuOrigin, motionMilliseconds, tabTransform } = require('../lib/editor-motion');
suite
  .from(
    'menu pivot follows the anchor after placement against a viewport edge',
    () => ({ left: 230, right: 270 }),
    anchor => {
      expectAll
        .equal(menuOrigin(anchor, 40, 230, 'bottom'), 'right bottom')
        .equal(menuOrigin(anchor, 205, 230, 'top'), 'left top');
    }
  )
  .test('motion tokens accept CSS seconds and milliseconds, including reduced motion', () => {
    expectAll
      .equal(motionMilliseconds(' 0.22s '), 220)
      .equal(motionMilliseconds('140ms'), 140)
      .equal(motionMilliseconds('0ms'), 0);
    assert.equal(motionMilliseconds(''), 0);
  })
  .test('tab transform maps unequal, fractional or vertical bounds onto the painted box', () => {
    const from = { left: 10.5, top: 4, width: 50, height: 32 },
      to = { left: 62.5, top: 4, width: 80, height: 32 };
    assert.deepEqual(tabTransform(from, to), { x: -52, y: 0, scaleX: 0.625, scaleY: 1 });
    expectAll
      .deepEqual(tabTransform(from, { ...from, top: 40 }), { x: 0, y: -36, scaleX: 1, scaleY: 1 })
      .equal(tabTransform(from, { ...to, width: 0 }), null);
  });
