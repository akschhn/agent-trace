// Reads the text of a Claude Code session file into turns, each with its model replies and tool calls.
const Session = (() => {
  'use strict';

  const MAX_TEXT = 6000; // characters kept for display
  const ASKS_PERSON = new Set(['AskUserQuestion', 'ExitPlanMode']);
  const CONVERSATION = new Set(['user', 'assistant', 'system']);
  const DECLINED = /user doesn't want to (proceed|take this action)|tool use was rejected/i;
  const NOT_A_PROMPT = /^(\[Request interrupted|<local-command-)/;
  const AUTOMATIC_PROMPT = /^<(task-notification|system-reminder)/;

  const shorten = text => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n… shortened for display` : text);
  const blocksOf = content => (Array.isArray(content) ? content : []);

  function textOf(content) {
    if (typeof content === 'string') return content;
    const parts = { text: block => block.text, image: () => '[image]' };
    return blocksOf(content)
      .filter(block => parts[block.type])
      .map(block => parts[block.type](block))
      .join('\n');
  }

  function parseLine(line) {
    try {
      const record = JSON.parse(line);
      return record && typeof record === 'object' ? record : null;
    } catch {
      return null;
    }
  }

  function readRecords(text) {
    const records = [];
    const seen = new Set();
    let unreadable = 0;
    let recordedCost = 0;

    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      const record = parseLine(line);
      if (!record) {
        unreadable++;
        continue;
      }
      if (record.type === 'cost-state' && record.totalCostUSD > 0 && !record.hasUnknownModelCost) {
        recordedCost = record.totalCostUSD;
      }

      const time = Date.parse(record.timestamp);
      if (!CONVERSATION.has(record.type) || Number.isNaN(time) || seen.has(record.uuid)) continue;
      if (record.uuid) seen.add(record.uuid);
      records.push({ ...record, time });
    }
    return { ...withoutSubagents(records), unreadable, recordedCost };
  }

  // A main session file can include subagent records. In a subagent's own file, every record is one.
  function withoutSubagents(records) {
    const main = records.filter(record => !record.isSidechain);
    const isSubagentFile = !main.some(record => record.type !== 'system');
    if (isSubagentFile) return { records, subagentRecords: 0 };
    return { records: main, subagentRecords: records.length - main.length };
  }

  function newTurn(index, time, prompt) {
    return {
      index,
      prompt: shorten(prompt),
      automatic: AUTOMATIC_PROMPT.test(prompt),
      start: time,
      end: time,
      lastInput: time, // when the model last received something to work on
      steps: [],
    };
  }

  function newReply(turn, message, time) {
    return {
      type: 'model',
      turn,
      model: message.model || 'unknown',
      start: Math.min(turn.lastInput, time),
      end: time,
      text: '',
      hasThinking: false,
      usage: {
        input: 0,
        cacheWrite: 0,
        cacheWrite5m: 0,
        cacheWrite1h: 0,
        cacheRead: 0,
        output: 0,
        searches: 0,
        speed: null,
        geo: null,
      },
    };
  }

  function newToolCall(turn, block, time) {
    return {
      type: 'tool',
      turn,
      name: block.name || 'unknown',
      input: block.input || {},
      start: time,
      end: time,
      asksPerson: ASKS_PERSON.has(block.name),
      done: false,
      failed: false,
      declined: false,
      output: '',
      outputLength: 0,
    };
  }

  // A reply is saved as several lines that repeat its usage, so keep the largest value instead of adding.
  function recordUsage(usage, saved = {}) {
    const breakdown = saved.cache_creation || {};
    const searches = saved.server_tool_use || {};
    const keepLargest = (key, value = 0) => (usage[key] = Math.max(usage[key], value));

    keepLargest('input', saved.input_tokens);
    keepLargest('output', saved.output_tokens);
    keepLargest('cacheRead', saved.cache_read_input_tokens);
    keepLargest('cacheWrite', saved.cache_creation_input_tokens);
    keepLargest('cacheWrite1h', breakdown.ephemeral_1h_input_tokens);
    keepLargest('searches', searches.web_search_requests);
    // Without a breakdown, assume the default cache lifetime of 5 minutes.
    usage.cacheWrite5m = Math.max(0, usage.cacheWrite - usage.cacheWrite1h);
    usage.speed = saved.speed || usage.speed;
    usage.geo = saved.inference_geo || usage.geo;
  }

  function recordResult(call, block, time) {
    const output = textOf(block.content);
    call.done = true;
    call.end = Math.max(call.start, time);
    call.output = shorten(output);
    call.outputLength = output.length;
    call.declined = Boolean(block.is_error) && DECLINED.test(output);
    call.failed = Boolean(block.is_error) && !call.declined;
    call.turn.end = Math.max(call.turn.end, call.end);
    call.turn.lastInput = Math.max(call.turn.lastInput, call.end);
  }

  function read(text) {
    const { records, ...file } = readRecords(text);
    const turns = [];
    const replies = new Map();
    const calls = new Map();
    const compactions = [];

    function startTurn(time, prompt) {
      turns.push(newTurn(turns.length, time, prompt));
    }

    function readUser({ message = {}, time, isMeta, isCompactSummary }) {
      const results = blocksOf(message.content).filter(block => block.type === 'tool_result');
      for (const block of results) {
        const call = calls.get(block.tool_use_id);
        if (call) recordResult(call, block, time);
      }
      if (results.length || isMeta || isCompactSummary) return;
      const prompt = textOf(message.content).trim();
      if (prompt && !NOT_A_PROMPT.test(prompt)) startTurn(time, prompt);
    }

    function readAssistant({ message = {}, time, uuid }) {
      if (!turns.length) startTurn(time, '(The file starts partway through a turn)');
      const id = message.id || uuid;
      if (!replies.has(id)) {
        const turn = turns.at(-1);
        replies.set(id, newReply(turn, message, time));
        turn.steps.push(replies.get(id));
      }
      const reply = replies.get(id);
      const { turn } = reply;
      reply.end = Math.max(reply.end, time);
      turn.end = Math.max(turn.end, time);
      recordUsage(reply.usage, message.usage);

      for (const block of blocksOf(message.content)) {
        if (block.type === 'text') reply.text = shorten([reply.text, block.text].filter(Boolean).join('\n'));
        if (block.type === 'thinking') reply.hasThinking = true;
        if (block.type === 'tool_use') {
          const call = newToolCall(turn, block, time);
          calls.set(block.id, call);
          turn.steps.push(call);
        }
      }
    }

    for (const record of records) {
      if (record.type === 'user') readUser(record);
      else if (record.type === 'assistant') readAssistant(record);
      else if (record.subtype === 'compact_boundary') compactions.push(record.time);
    }
    for (const turn of turns) turn.steps.sort((a, b) => a.start - b.start || a.end - b.end);

    return { ...file, turns, compactions };
  }

  return { read };
})();
