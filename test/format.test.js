const test = require('node:test');
const assert = require('node:assert/strict');
const { Format } = require('./load.js');

test('time is shown in the largest useful unit', () => {
  const seconds = [4.2, 9.97, 47, 120, 316, 660, 3600, 11400];
  const expected = ['4.2 s', '10 s', '47 s', '2 min', '5 min 16 s', '11 min', '1 h', '3 h 10 min'];
  assert.deepEqual(
    seconds.map(value => Format.time(value * 1000)),
    expected,
  );
});

test('small amounts of money keep enough digits', () => {
  const expected = ['$0', '<$0.001', '$0.046', '$0.50', '$1,234.50'];
  assert.deepEqual([0, 0.0004, 0.046, 0.5, 1234.5].map(Format.money), expected);
});

test('a cost says when it is incomplete', () => {
  assert.equal(Format.cost({ total: 2, unpriced: 0 }), '$2.00');
  assert.equal(Format.cost({ total: 2, unpriced: 1 }), 'at least $2.00');
  assert.equal(Format.cost({ total: 0, unpriced: 1 }), 'no price');
});
