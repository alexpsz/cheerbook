'use strict';
const { suite, assert } = require('./helpers.cjs'),
  { nearbyCards, durationMs } = require('../site/app');
suite
  .test('the padded viewport includes a partially visible tall card in the preceding grid row', () => {
    const rects = [
        [-500, -260],
        [-250, -100],
        [-250, -80],
        [-50, 0],
        [0, 30],
        [195, 240],
        [200, 300],
      ],
      cards = rects.map(([top, bottom]) => ({ top, bottom }));
    assert.deepEqual([...nearbyCards(cards, 100, card => card).keys()], [cards[2], cards[3], cards[4], cards[5]]);
  })
  .from(
    'a distant scroll position needs only the nearby rows and a logarithmic lookup',
    () => Array.from({ length: 12000 }, (_, i) => i),
    cards => {
      let reads = 0;
      assert.equal(
        nearbyCards(cards, 100, card => {
          reads++;
          const top = Math.floor(card / 4) * 40 - 80000;
          return { top, bottom: top + 38 };
        }).size,
        32
      );
      assert.ok(reads < 65);
    }
  )
  .rows(
    'empty and wholly offscreen lists have no nearby cards',
    () => [[], [{ top: -850, bottom: -701 }], [{ top: 300, bottom: 400 }]],
    cards => assert.equal(nearbyCards(cards, 100, card => card).size, 0)
  );
suite.rows(
  'CSS times retain seconds, fractional milliseconds and zero for reduced motion',
  () => [
    [' .25s ', 250],
    ['15.5ms', 15.5],
    ['0ms', 0],
    ['', 0],
  ],
  ([token, expected]) => assert.equal(durationMs(token), expected)
);
