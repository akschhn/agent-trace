// Turns figures into short, readable text.
const Format = (() => {
  'use strict';

  const number = value => value.toLocaleString('en');
  const plural = (value, one, many = `${one}s`) => `${number(value)} ${value === 1 ? one : many}`;
  const percent = (part, whole) => `${whole ? Math.round((100 * part) / whole) : 0}%`;

  function tokens(value) {
    if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
    if (value >= 1e4) return `${Math.round(value / 1000)}K`;
    return number(value);
  }

  // 0 parts are left out: 2 min, 1 h 5 min
  function pair(value, size, large, small) {
    const rest = value % size;
    return `${Math.floor(value / size)} ${large}${rest ? ` ${rest} ${small}` : ''}`;
  }

  function time(ms) {
    const seconds = Math.round(ms / 1000);
    if (ms < 9950) return `${(ms / 1000).toFixed(1)} s`;
    if (seconds < 60) return `${seconds} s`;
    if (seconds < 600) return pair(seconds, 60, 'min', 's');
    const minutes = Math.round(ms / 60000);
    return minutes < 60 ? `${minutes} min` : pair(minutes, 60, 'h', 'min');
  }

  function money(dollars) {
    if (dollars === 0) return '$0';
    if (dollars < 0.001) return '<$0.001';
    if (dollars < 0.1) return `$${dollars.toFixed(3)}`;
    return `$${dollars.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  const hasPrice = cost => cost.total > 0 || cost.unpriced === 0;

  function cost(value) {
    if (!hasPrice(value)) return 'no price';
    return value.unpriced ? `at least ${money(value.total)}` : money(value.total);
  }

  function list(words) {
    if (words.length < 2) return words.join('');
    return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
  }

  const models = ids => list(ids.map(Prices.nameOf));

  return { number, plural, percent, tokens, time, money, hasPrice, cost, models };
})();
