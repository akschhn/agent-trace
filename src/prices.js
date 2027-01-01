// Anthropic API list prices, in US dollars per million tokens.
// Source: https://platform.claude.com/docs/en/about-claude/pricing
const Prices = (() => {
  'use strict';

  const CHECKED_ON = '2027-01-01';
  const PER_WEB_SEARCH = 0.01;
  const CACHE_WRITE_5M = 1.25; // times the input price
  const CACHE_WRITE_1H = 2;
  const US_ONLY = 1.1;

  const price = (input, output, cacheRead) => ({ input, output, cacheRead });

  const PRICES = {
    'claude-fable-5-2': price(8, 40, 0.2),
    'claude-fable-5-1': price(10, 50, 0.25),
    'claude-fable-5': price(10, 50, 1),
    'claude-mythos-5-2': price(8, 40, 0.2),
    'claude-mythos-5-1': price(10, 50, 0.25),
    'claude-mythos-5': price(10, 50, 1),
    'claude-opus-5-6': price(4, 20, 0.2),
    'claude-opus-5-5': price(4, 20, 0.2),
    'claude-opus-5': price(5, 25, 0.5),
    'claude-opus-4-8': price(5, 25, 0.5),
    'claude-opus-4-7': price(5, 25, 0.5),
    'claude-opus-4-6': price(5, 25, 0.5),
    'claude-opus-4-5': price(5, 25, 0.5),
    'claude-opus-4-1': price(15, 75, 1.5),
    'claude-opus-4': price(15, 75, 1.5),
    'claude-sonnet-5-6': price(2, 10, 0.1),
    'claude-sonnet-5-5': price(2, 10, 0.1),
    'claude-sonnet-5': price(2, 10, 0.2),
    'claude-sonnet-4-6': price(3, 15, 0.3),
    'claude-sonnet-4-5': price(3, 15, 0.3),
    'claude-sonnet-4': price(3, 15, 0.3),
    'claude-haiku-5-5': price(0.1, 0.5, 0.01),
    'claude-haiku-4-5': price(1, 5, 0.1),
  };

  // Models that cost more when the prompt is longer than a limit.
  const LONG_PROMPT = { 'claude-haiku-5-5': { limit: 100000, price: price(0.5, 2.5, 0.05) } };

  // Models with fast mode, and how many times the normal price it costs.
  const FAST_MODE = { 'claude-opus-5-5': 2, 'claude-opus-5': 2, 'claude-fable-5-2': 2, 'claude-mythos-5-2': 2 };

  // Removes a context-window suffix or release date: claude-opus-4-5-20251101 -> claude-opus-4-5
  const baseId = model => model.replace(/\[1m\]$/, '').replace(/-\d{8}$/, '');

  // Returns null when the price is not known.
  function costOf(model, usage) {
    const id = baseId(model);
    const isFast = usage.speed === 'fast';
    if (!PRICES[id] || (isFast && !FAST_MODE[id])) return null;

    const long = LONG_PROMPT[id];
    const promptTokens = usage.input + usage.cacheWrite5m + usage.cacheWrite1h + usage.cacheRead;
    const rate = long && promptTokens > long.limit ? long.price : PRICES[id];
    const multiplier = (isFast ? FAST_MODE[id] : 1) * (usage.geo === 'us' ? US_ONLY : 1);
    const dollars = (tokens, perMillion) => (tokens * perMillion * multiplier) / 1e6;

    const cost = {
      output: dollars(usage.output, rate.output),
      cacheWrite:
        dollars(usage.cacheWrite5m, rate.input * CACHE_WRITE_5M) +
        dollars(usage.cacheWrite1h, rate.input * CACHE_WRITE_1H),
      cacheRead: dollars(usage.cacheRead, rate.cacheRead),
      input: dollars(usage.input, rate.input) + usage.searches * PER_WEB_SEARCH,
    };
    cost.total = cost.output + cost.cacheWrite + cost.cacheRead + cost.input;
    return cost;
  }

  // claude-opus-5-6 -> Opus 5.6
  function nameOf(model) {
    const match = /^claude-([a-z]+)-(\d+)(?:-(\d+))?$/.exec(baseId(model));
    if (!match) return model;
    const [, family, major, minor] = match;
    const version = minor ? `${major}.${minor}` : major;
    return `${family[0].toUpperCase()}${family.slice(1)} ${version}`;
  }

  return { costOf, nameOf, CHECKED_ON };
})();
