const test = require('node:test');
const assert = require('node:assert/strict');
const { Analysis, Findings, sampleSession } = require('./load.js');

// Helpers that write session lines. Times are in seconds.
let nextId = 0;
const line = (type, seconds, rest) =>
  JSON.stringify({
    type,
    uuid: `line-${nextId++}`,
    timestamp: new Date(Date.UTC(2026, 0, 1) + seconds * 1000).toISOString(),
    ...rest,
  });
const prompt = (seconds, content, rest) => line('user', seconds, { message: { content }, ...rest });
const reply = (seconds, id, block, usage = {}, rest = {}) =>
  line('assistant', seconds, { message: { id, model: 'claude-opus-5-6', content: [block], usage }, ...rest });
const text = (value = 'ok') => ({ type: 'text', text: value });
const toolUse = (id, name, input = {}) => ({ type: 'tool_use', id, name, input });
const result = (seconds, id, content, isError = false) =>
  prompt(seconds, [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }]);

const analyse = (...lines) => Analysis.analyse(lines.join('\n'));
const findingOf = (session, kind) => session.findings.find(finding => finding.kind === kind);

test('overlapping steps count once', () => {
  const steps = [
    { start: 0, end: 10 },
    { start: 5, end: 15 },
    { start: 20, end: 25 },
    { start: 21, end: 22 },
  ];
  assert.equal(Findings.timeCovered(steps), 20);
});

test('usage repeated across the lines of one reply is counted once', () => {
  const usage = {
    input_tokens: 5,
    cache_creation_input_tokens: 100,
    cache_read_input_tokens: 1000,
    output_tokens: 50,
  };
  const { replies, totals } = analyse(
    prompt(0, 'start'),
    reply(1, 'a', { type: 'thinking', thinking: '' }, usage),
    reply(2, 'a', text(), usage),
  );
  assert.equal(replies.length, 1);
  assert.deepEqual([totals.input, totals.cacheWrite, totals.cacheRead, totals.output], [5, 100, 1000, 50]);
});

test('parallel tools are not counted twice, and time between turns is left out', () => {
  const { turns, totals } = analyse(
    prompt(0, 'start'),
    reply(2, 'a', toolUse('slow', 'Bash')),
    reply(2, 'a', toolUse('quick', 'Read')),
    result(8, 'quick', 'ok'),
    result(12, 'slow', 'ok'),
    reply(15, 'b', text()),
    prompt(1000, 'next'),
    reply(1003, 'c', text()),
  );
  assert.equal(turns.length, 2);
  assert.deepEqual([turns[0].ms, turns[0].toolMs, turns[0].modelMs], [15000, 10000, 5000]);
  assert.equal(totals.ms, 18000);
});

test('time spent waiting for a person is separate', () => {
  const { turns } = analyse(
    prompt(0, 'start'),
    reply(1, 'a', toolUse('question', 'AskUserQuestion')),
    result(61, 'question', 'yes'),
    reply(62, 'b', text()),
  );
  assert.deepEqual([turns[0].personMs, turns[0].toolMs, turns[0].modelMs], [60000, 0, 2000]);
});

test('failed and declined calls are different', () => {
  const { calls } = analyse(
    prompt(0, 'start'),
    reply(1, 'a', toolUse('failed', 'Bash')),
    result(2, 'failed', 'exit 1', true),
    reply(3, 'b', toolUse('declined', 'Bash')),
    result(4, 'declined', "The user doesn't want to proceed with this tool use.", true),
  );
  assert.deepEqual(
    calls.map(({ failed, declined }) => ({ failed, declined })),
    [
      { failed: true, declined: false },
      { failed: false, declined: true },
    ],
  );
});

test('a repeat counts only when no file was edited in between', () => {
  const repeatedCount = (...names) => {
    const lines = names.flatMap((name, index) => [
      reply(index * 2 + 1, `reply-${index}`, toolUse(`call-${index}`, name)),
      result(index * 2 + 2, `call-${index}`, 'ok'),
    ]);
    const finding = findingOf(analyse(prompt(0, 'start'), ...lines), 'repeatedCalls');
    return finding ? finding.steps.length : 0;
  };
  assert.equal(repeatedCount('Bash', 'Bash', 'Bash'), 3);
  assert.equal(repeatedCount('Bash', 'Edit', 'Bash'), 0);
  assert.equal(repeatedCount('Bash', 'Bash', 'Edit', 'Bash', 'Bash'), 4);
});

test('a cache miss is reported, unless a compaction explains it', () => {
  const start = [prompt(0, 'start'), reply(1, 'a', text(), { cache_creation_input_tokens: 50000 })];
  const compaction = line('system', 3000, { subtype: 'compact_boundary' });
  const miss = [prompt(3999, 'next'), reply(4000, 'b', text(), { cache_creation_input_tokens: 51000 })];
  const hit = [
    prompt(5, 'next'),
    reply(6, 'c', text(), { cache_read_input_tokens: 50000, cache_creation_input_tokens: 25000 }),
  ];
  assert.equal(findingOf(analyse(...start, ...miss), 'cacheMisses').tokens, 51000);
  assert.equal(findingOf(analyse(...start, compaction, ...miss), 'cacheMisses'), undefined);
  assert.equal(findingOf(analyse(...start, ...hit), 'cacheMisses'), undefined);
});

test('turn costs add up to the session cost, and mostly cache reads is reported', () => {
  const write = { cache_creation_input_tokens: 1000, cache_creation: { ephemeral_1h_input_tokens: 1000 } };
  const session = analyse(
    prompt(0, 'start'),
    reply(1, 'a', text(), { ...write, output_tokens: 100 }),
    prompt(5, 'next'),
    reply(6, 'b', text(), { cache_read_input_tokens: 1000000, output_tokens: 100 }),
  );
  const [first, second] = session.turns;
  assert.equal(session.totals.cost.total.toFixed(6), '0.212000');
  assert.equal((first.cost.total + second.cost.total).toFixed(6), '0.212000');
  assert.equal(findingOf(session, 'mostlyCacheReads').steps[0], second.steps[0]);
});

test('damaged and duplicate lines are skipped', () => {
  const first = prompt(0, 'start');
  const session = analyse(first, first, '{broken', 'null', reply(1, 'a', text()));
  assert.equal(session.turns.length, 1);
  assert.equal(session.unreadable, 2);
  assert.equal(analyse('').turns.length, 0);
});

test('subagent lines are left out of a main session, but a subagent file can be opened', () => {
  const subagent = { isSidechain: true };
  const main = analyse(prompt(0, 'start'), reply(1, 'a', text()), reply(2, 'b', text(), {}, subagent));
  assert.deepEqual([main.replies.length, main.subagentRecords], [1, 1]);

  const own = analyse(prompt(0, 'start', subagent), reply(1, 'a', text(), {}, subagent));
  assert.deepEqual([own.replies.length, own.subagentRecords], [1, 0]);
});

test('the sample session shows each finding except mostly cache reads', () => {
  const kinds = Analysis.analyse(sampleSession()).findings.map(finding => finding.kind);
  const expected = ['costliestTurn', 'slowCalls', 'failedCalls', 'repeatedCalls', 'largeResults', 'cacheMisses'];
  assert.deepEqual(kinds, expected);
});
