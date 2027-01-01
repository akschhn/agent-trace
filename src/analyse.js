// Adds time, cost, totals and findings to a session.
const Analysis = (() => {
  'use strict';

  const COST_PARTS = ['output', 'cacheWrite', 'cacheRead', 'input', 'total'];

  const sum = (list, valueOf) => list.reduce((total, item) => total + valueOf(item), 0);
  const unique = list => [...new Set(list)];

  // Replies without a known price are counted, so the page can say the total is incomplete.
  function addCosts(replies) {
    const priced = replies.filter(reply => reply.cost);
    const cost = { unpriced: replies.length - priced.length };
    for (const part of COST_PARTS) cost[part] = sum(priced, reply => reply.cost[part]);
    return cost;
  }

  function addTurnFigures(turn, replies) {
    const calls = turn.steps.filter(step => step.type === 'tool');
    turn.ms = turn.end - turn.start;
    turn.personMs = Findings.timeCovered(calls.filter(call => call.asksPerson));
    turn.toolMs = Findings.timeCovered(calls) - turn.personMs;
    turn.modelMs = Math.max(0, turn.ms - turn.toolMs - turn.personMs);
    turn.calls = calls.length;
    turn.failures = calls.filter(call => call.failed).length;
    turn.models = unique(replies.map(reply => reply.model));
    turn.cost = addCosts(replies);
  }

  function summariseModels(replies) {
    return unique(replies.map(reply => reply.model))
      .map(id => {
        const own = replies.filter(reply => reply.model === id);
        return { id, replies: own.length, output: sum(own, reply => reply.usage.output), cost: addCosts(own) };
      })
      .sort((a, b) => b.cost.total - a.cost.total);
  }

  function addTotals(turns, replies, calls) {
    return {
      calls: calls.length,
      failed: calls.filter(call => call.failed).length,
      ms: sum(turns, turn => turn.ms),
      input: sum(replies, reply => reply.usage.input),
      cacheWrite: sum(replies, reply => reply.usage.cacheWrite),
      cacheRead: sum(replies, reply => reply.usage.cacheRead),
      output: sum(replies, reply => reply.usage.output),
      largestContext: Math.max(0, ...replies.map(reply => reply.context)),
      cost: addCosts(replies),
    };
  }

  function analyse(text) {
    const session = Session.read(text);
    const { turns } = session;
    const steps = turns.flatMap(turn => turn.steps);
    const calls = steps.filter(step => step.type === 'tool');
    // Claude Code writes its own notices, such as errors, as replies from a "<synthetic>" model.
    const replies = steps.filter(step => step.type === 'model' && step.model !== '<synthetic>');

    steps.forEach((step, id) => (step.id = id));
    for (const reply of replies) {
      const { input, cacheWrite, cacheRead } = reply.usage;
      reply.context = input + cacheWrite + cacheRead;
      reply.cost = Prices.costOf(reply.model, reply.usage);
    }
    for (const turn of turns) {
      addTurnFigures(
        turn,
        replies.filter(reply => reply.turn === turn),
      );
    }

    const analysed = { ...session, steps, calls, replies, totals: addTotals(turns, replies, calls) };
    return { ...analysed, models: summariseModels(replies), findings: Findings.find(analysed) };
  }

  return { analyse };
})();
