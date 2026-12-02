'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { nearbyCards, durationMs } = require('../site/app');

test('the padded viewport includes a partially visible tall card in the preceding grid row', () => {
  const rects = [[-500, -260], [-250, -100], [-250, -80], [-50, 0], [0, 30], [195, 240], [200, 300]];
  const cards = rects.map(([top, bottom]) => ({ top, bottom }));
  const nearby = nearbyCards(cards, 100, card => card);
  assert.deepEqual([...nearby.keys()], [cards[2], cards[3], cards[4], cards[5]]);
});

test('a distant scroll position needs only the nearby rows and a logarithmic lookup', () => {
  const cards = Array.from({ length: 12000 }, (_, i) => i);
  let reads = 0;
  const result = nearbyCards(cards, 100, card => {
    reads++;
    const top = Math.floor(card / 4) * 40 - 80000;
    return { top, bottom: top + 38 };
  });
  assert.equal(result.size, 32);
  assert.ok(reads < 65);
});

test('empty and wholly offscreen lists have no nearby cards', () => {
  for (const cards of [[], [{ top: -850, bottom: -701 }], [{ top: 300, bottom: 400 }]]) {
    assert.equal(nearbyCards(cards, 100, card => card).size, 0);
  }
});

test('CSS times retain seconds, fractional milliseconds and zero for reduced motion', () => {
  for (const [token, expected] of [[' .25s ', 250], ['15.5ms', 15.5], ['0ms', 0], ['', 0]]) {
    assert.equal(durationMs(token), expected);
  }
});
