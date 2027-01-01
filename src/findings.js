// Picks out what is worth a closer look in an analysed session.
// Each finding has a kind, the steps behind it, and the figures needed to explain it.
const Findings = (() => {
  'use strict';

  const SLOW_MS = 30000;
  const LARGE_RESULT = 20000; // characters
  const LARGE_CACHE_MISS = 20000; // tokens
  const MAX_READS_LISTED = 20;
  const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

  const duration = step => step.end - step.start;
  const sum = (list, valueOf) => list.reduce((total, item) => total + valueOf(item), 0);
  const descending = valueOf => (a, b) => valueOf(b) - valueOf(a);

  // Total time covered by a list of steps. Steps that overlap are counted once.
  function timeCovered(steps) {
    let total = 0;
    let coveredUntil = -Infinity;
    for (const { start, end } of steps.slice().sort((a, b) => a.start - b.start)) {
      if (end <= coveredUntil) continue;
      total += end - Math.max(start, coveredUntil);
      coveredUntil = end;
    }
    return total;
  }

  function costliestTurn({ turns, totals }) {
    if (turns.length < 3 || totals.cost.total === 0) return null;
    const [turn] = turns.slice().sort(descending(t => t.cost.total));
    if (turn.cost.total < totals.cost.total / 4) return null;
    const steps = turn.steps.filter(step => step.cost).sort(descending(step => step.cost.total));
    return { kind: 'costliestTurn', turn, steps };
  }

  function mostlyCacheReads({ replies, totals }) {
    const { cacheRead, total } = totals.cost;
    if (total === 0 || cacheRead < total / 2) return null;
    const steps = replies
      .filter(reply => reply.cost)
      .sort(descending(reply => reply.cost.cacheRead))
      .slice(0, MAX_READS_LISTED);
    return { kind: 'mostlyCacheReads', cost: cacheRead, steps };
  }

  function slowCalls({ calls }) {
    const steps = calls.filter(call => !call.asksPerson && duration(call) >= SLOW_MS).sort(descending(duration));
    return steps.length ? { kind: 'slowCalls', steps, ms: timeCovered(steps) } : null;
  }

  function failedCalls({ calls }) {
    const steps = calls.filter(call => call.failed);
    return steps.length ? { kind: 'failedCalls', steps, ms: timeCovered(steps) } : null;
  }

  // The same tool with the same input, and no file edited in between.
  function repeatedCalls({ calls }) {
    const previous = new Map();
    const groups = new Map();
    let edits = 0;
    for (const call of calls.slice().sort((a, b) => a.start - b.start)) {
      if (EDIT_TOOLS.has(call.name)) {
        if (!call.failed && !call.declined) edits++;
        continue;
      }
      const key = `${call.name} ${JSON.stringify(call.input)}`;
      const last = previous.get(key);
      if (last && last.edits === edits && !call.asksPerson) {
        if (!groups.has(key)) groups.set(key, new Set());
        groups.get(key).add(last.call).add(call);
      }
      previous.set(key, { call, edits });
    }
    if (!groups.size) return null;
    const steps = [...groups.values()].sort(descending(group => group.size)).flatMap(group => [...group]);
    return { kind: 'repeatedCalls', distinct: groups.size, steps, ms: timeCovered(steps) };
  }

  function largeResults({ calls }) {
    const steps = calls.filter(call => call.outputLength >= LARGE_RESULT).sort(descending(call => call.outputLength));
    return steps.length ? { kind: 'largeResults', steps, characters: sum(steps, call => call.outputLength) } : null;
  }

  // Most of the previous context was not read from the cache, and no compaction explains it.
  function cacheMisses({ replies, compactions }) {
    const misses = [];
    replies.slice(1).forEach((reply, index) => {
      const before = replies[index];
      const uncached = reply.usage.input + reply.usage.cacheWrite;
      const compacted = compactions.some(time => time >= before.start && time <= reply.end);
      if (compacted || uncached < LARGE_CACHE_MISS || reply.usage.cacheRead >= before.context / 2) return;
      misses.push({
        reply,
        tokens: uncached,
        gapMs: Math.max(0, reply.start - before.end),
        modelChanged: before.model !== reply.model,
        extraCost: extraCost(reply, uncached),
      });
    });
    if (!misses.length) return null;
    return {
      kind: 'cacheMisses',
      steps: misses.map(miss => miss.reply),
      tokens: sum(misses, miss => miss.tokens),
      extraCost: sum(misses, miss => miss.extraCost),
      longestGapMs: Math.max(...misses.map(miss => miss.gapMs)),
      modelChanges: misses.filter(miss => miss.modelChanged).length,
    };
  }

  // What the uncached input cost, minus what the same tokens cost as cache reads.
  function extraCost({ model, usage, cost }, uncached) {
    if (!cost) return 0;
    const asReads = { ...usage, input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: uncached };
    return cost.cacheWrite + cost.input - Prices.costOf(model, asReads).cacheRead;
  }

  const CHECKS = [costliestTurn, mostlyCacheReads, slowCalls, failedCalls, repeatedCalls, largeResults, cacheMisses];
  const find = session => CHECKS.map(check => check(session)).filter(Boolean);

  return { find, timeCovered };
})();
