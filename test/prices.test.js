const test = require('node:test');
const assert = require('node:assert/strict');
const { Prices } = require('./load.js');

const NO_USAGE = { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, searches: 0 };
const costOf = (model, usage) => Prices.costOf(model, { ...NO_USAGE, ...usage });
const assertClose = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

test('each kind of token has its own price', () => {
  const million = { input: 1e6, cacheWrite5m: 1e6, cacheWrite1h: 1e6, cacheRead: 1e6, output: 1e6 };
  const cost = costOf('claude-opus-5-6', million);
  assertClose(cost.input, 4);
  assertClose(cost.cacheWrite, 5 + 8);
  assertClose(cost.cacheRead, 0.2);
  assertClose(cost.output, 20);
  assertClose(cost.total, 37.2);
});

test('long prompts on Haiku 5.5 cost more', () => {
  assertClose(costOf('claude-haiku-5-5', { cacheRead: 100000, output: 1000 }).total, 0.0015);
  assertClose(costOf('claude-haiku-5-5', { cacheRead: 200000, output: 1000 }).total, 0.0125);
});

test('fast mode, US-only inference and web searches change the cost', () => {
  assertClose(costOf('claude-opus-5-5', { output: 1e6, speed: 'fast' }).total, 40);
  assertClose(costOf('claude-opus-5-5', { output: 1e6, geo: 'us' }).total, 22);
  assertClose(costOf('claude-opus-5-5', { searches: 3 }).total, 0.03);
});

test('an unknown price is not guessed', () => {
  assert.equal(costOf('some-other-model', { output: 5 }), null);
  assert.equal(costOf('claude-opus-5-6', { output: 5, speed: 'fast' }), null);
});

test('model names are readable', () => {
  const names = {
    'claude-opus-5-6': 'Opus 5.6',
    'claude-opus-4-5-20251101': 'Opus 4.5',
    'claude-sonnet-5': 'Sonnet 5',
    'claude-opus-4-20250514': 'Opus 4',
    'claude-opus-5-5[1m]': 'Opus 5.5',
    'some-other-model': 'some-other-model',
  };
  for (const [id, name] of Object.entries(names)) assert.equal(Prices.nameOf(id), name);
});
