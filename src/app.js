(() => {
  'use strict';

  const SESSION_FOLDER = '~/.claude/projects';
  const STEPS_PER_PAGE = 200;
  const PLOT_HEIGHT = 180;
  const MAX_TURN_LABELS = 24;
  const TIME_SCALE = [10, 20, 30, 60, 120, 240, 300, 600, 1200, 1800, 3600, 7200, 14400, 28800, 57600]; // seconds

  const SERIES = {
    cost: [
      { label: 'Output', color: 'series-1', value: turn => turn.cost.output },
      { label: 'Cache writes', color: 'series-2', value: turn => turn.cost.cacheWrite },
      { label: 'Cache reads', color: 'series-3', value: turn => turn.cost.cacheRead },
      { label: 'New input', color: 'series-4', value: turn => turn.cost.input },
    ],
    time: [
      { label: 'Model', color: 'series-1', value: turn => turn.modelMs },
      { label: 'Tools', color: 'series-2', value: turn => turn.toolMs },
      { label: 'Waiting for your answer', color: 'series-3', value: turn => turn.personMs },
    ],
  };

  const $ = id => document.getElementById(id);
  const sum = (list, valueOf) => list.reduce((total, item) => total + valueOf(item), 0);

  let session = null;
  const view = { turn: 0, finding: null, openStep: null, stepLimit: STEPS_PER_PAGE, measure: 'cost', tab: 'findings' };

  // Session text only ever enters the page as text, never as HTML.
  function element(tag, { data = {}, aria = {}, style = {}, ...properties } = {}, ...children) {
    const node = Object.assign(document.createElement(tag), properties);
    Object.assign(node.dataset, data);
    Object.assign(node.style, style);
    for (const [name, value] of Object.entries(aria)) node.setAttribute(`aria-${name}`, value);
    node.append(...children.filter(child => child !== null));
    return node;
  }
  const span = (className, ...children) => element('span', { className }, ...children);
  const button = (properties, ...children) => element('button', { type: 'button', ...properties }, ...children);

  const firstLine = text => text.split('\n')[0];
  const masked = text => ($('hide-text').checked ? text.replace(/\S/g, '•') : text);

  // Summary

  function renderSummary() {
    const { totals, turns, models } = session;
    const { cost } = totals;
    const allInput = totals.input + totals.cacheWrite + totals.cacheRead;
    const time = `${Format.time(totals.ms)} of active time`;
    const failed = totals.failed ? `, ${Format.number(totals.failed)} of which failed` : '';

    $('headline').textContent = Format.hasPrice(cost)
      ? `This session cost ${Format.cost(cost)} and took ${time}.`
      : `This session took ${time}.`;
    $('facts').textContent = [
      `${Format.models(models.map(model => model.id))} worked through ${Format.plural(turns.length, 'turn')}`,
      ` and made ${Format.plural(totals.calls, 'tool call')}${failed}.`,
      ` The largest context was ${Format.tokens(totals.largestContext)} tokens,`,
      ` and ${Format.percent(totals.cacheRead, allInput)} of all input came from the cache.`,
    ].join('');
    $('cost-note').textContent = costNote(cost).join(' ');
  }

  function costNote(cost) {
    const note = [
      `Costs are estimates at Anthropic’s API list prices, checked on ${Prices.CHECKED_ON}.`,
      'On a Claude subscription you don’t pay these amounts per session.',
    ];
    if (cost.unpriced)
      note.push(`Not included, because the price is not known: ${Format.plural(cost.unpriced, 'reply', 'replies')}.`);
    note.push('Subagents and background requests are not in this file, so they are not included.');
    if (session.recordedCost > cost.total) {
      note.push(
        `Claude Code last recorded ${Format.money(session.recordedCost)} for this session, with those included.`,
      );
    }
    return note;
  }

  // Chart

  // A round number at or above the largest value.
  function topOfScale(largest) {
    if (view.measure === 'time') {
      const seconds = largest / 1000;
      const step = TIME_SCALE.find(value => value >= seconds) || Math.ceil(seconds / 86400) * 86400;
      return step * 1000;
    }
    if (largest === 0) return 0.01;
    const magnitude = 10 ** Math.floor(Math.log10(largest));
    return [1, 2, 4, 5, 10].map(step => step * magnitude).find(value => value >= largest * 0.9999);
  }

  function renderChart() {
    const series = SERIES[view.measure];
    const format = view.measure === 'cost' ? Format.money : Format.time;
    const { turns } = session;
    const turnTotals = turns.map(turn => sum(series, part => part.value(turn)));
    const top = topOfScale(Math.max(...turnTotals));
    const scroll = $('chart').scrollLeft;

    $('legend').replaceChildren(
      ...series.map(({ label, color, value }) => {
        const total = sum(turns, value);
        const share = Format.percent(total, sum(turnTotals, Number));
        return span('', span(`swatch ${color}`), `${label} `, element('b', {}, format(total)), ` ${share}`);
      }),
    );
    $('scale').replaceChildren(span('', format(top)), span('', format(top / 2)), span('', '0'));
    $('chart').replaceChildren(...turns.map(turn => turnColumn(turn, series, format, top)));
    $('chart').scrollLeft = scroll;
  }

  function turnColumn(turn, series, format, top) {
    const selected = turn.index === view.turn;
    const labelEvery = Math.ceil(session.turns.length / MAX_TURN_LABELS);
    const showLabel = selected || turn.index % labelEvery === 0;
    const parts = series
      .map(({ label, color, value }) => ({
        label,
        color,
        value: value(turn),
        height: (PLOT_HEIGHT * value(turn)) / top,
      }))
      .filter(part => part.value > 0);
    const bars = parts
      .filter(part => part.height >= 0.5)
      .map(({ color, height }) => element('i', { className: color, style: { height: `${Math.max(height, 3)}px` } }))
      .reverse();
    const figures = `${Format.cost(turn.cost)}, ${Format.time(turn.ms)}`;

    return button(
      {
        className: 'col',
        tabIndex: selected ? 0 : -1,
        aria: { current: selected && !view.finding, label: `Turn ${turn.index + 1}, ${figures}` },
        data: {
          tip: [
            `Turn ${turn.index + 1}: ${Format.models(turn.models) || 'no reply'}`,
            figures,
            ...parts.map(part => `${part.label} ${format(part.value)}`),
          ].join('\n'),
        },
        onclick: () => selectTurn(turn.index),
      },
      ...bars,
      showLabel ? element('b', {}, turn.index + 1) : null,
    );
  }

  // Overview: findings, turns, models

  const EXPLAIN = {
    costliestTurn: ({ turn, steps }) => ({
      title: `Turn ${turn.index + 1} cost the most`,
      value: Format.cost(turn.cost),
      detail: `${Format.percent(turn.cost.total, session.totals.cost.total)} of the session, across ${Format.plural(steps.length, 'model reply', 'model replies')}. They are listed from most to least expensive.`,
    }),
    mostlyCacheReads: ({ cost }) => ({
      title: 'Most of the cost was re-reading the conversation',
      value: Format.money(cost),
      detail: `${Format.percent(cost, session.totals.cost.total)} of the session. Every reply reads the whole context again, so long sessions cost more per reply. Starting a new session for unrelated work avoids this.`,
    }),
    slowCalls: ({ steps, ms }) => ({
      title: `${Format.plural(steps.length, 'tool call')} took 30 seconds or longer`,
      value: Format.time(ms),
      detail: `${Format.percent(ms, session.totals.ms)} of active time. This can include waiting for you to approve a command.`,
    }),
    failedCalls: ({ steps, ms }) => ({
      title: `${Format.plural(steps.length, 'tool call')} failed`,
      value: Format.time(ms),
      detail: 'Some failures are useful, such as a test that reproduces a bug.',
    }),
    repeatedCalls: ({ steps, distinct, ms }) => ({
      title: `${Format.plural(distinct, 'call')} repeated with no file edit in between`,
      value: Format.time(ms),
      detail: `${Format.plural(steps.length, 'run')} in total. Repeating can be deliberate, for example to check a flaky test.`,
    }),
    largeResults: ({ steps, characters }) => ({
      title: `${Format.plural(steps.length, 'tool result')} returned 20,000 characters or more`,
      value: `~${Format.tokens(Math.round(characters / 4))} tokens`,
      detail: 'These stay in the context and are read again on every later reply. A narrower command returns less.',
    }),
    cacheMisses: ({ steps, tokens, extraCost, longestGapMs, modelChanges }) => ({
      title: `The prompt cache was missed ${steps.length === 1 ? 'once' : `${steps.length} times`}`,
      value: extraCost > 0 ? `${Format.money(extraCost)} extra` : `${Format.tokens(tokens)} tokens`,
      detail: [
        `${Format.tokens(tokens)} input tokens were processed again.`,
        `The longest gap before a miss was ${Format.time(longestGapMs)}.`,
        modelChanges ? `Misses that followed a change of model: ${modelChanges}.` : '',
      ].join(' '),
    }),
  };
  const explain = finding => EXPLAIN[finding.kind](finding);

  function overviewItem({ title, value, detail, oneLine = false }, pressed, onclick) {
    const textClass = oneLine ? 'truncate' : '';
    return button(
      { className: 'item', aria: { pressed }, onclick },
      element('strong', {}, span(textClass, title), span('', value)),
      element('small', { className: textClass }, detail),
    );
  }

  function findingItems() {
    if (!session.findings.length) {
      return [
        element('p', {}, 'Nothing stood out: no slow, failed or repeated calls, no large results, and the cache held.'),
      ];
    }
    return session.findings.map(finding => {
      const selected = view.finding === finding;
      return overviewItem(explain(finding), selected, () => show({ finding: selected ? null : finding }));
    });
  }

  function turnItems() {
    return session.turns.map(turn => {
      const title = turn.automatic ? 'Automatic message' : masked(firstLine(turn.prompt));
      const detail = [
        Format.models(turn.models) || 'No reply',
        Format.time(turn.ms),
        Format.plural(turn.calls, 'tool call'),
      ];
      if (turn.failures) detail.push(`${turn.failures} failed`);
      return overviewItem(
        {
          title: `${turn.index + 1}. ${title}`,
          value: Format.cost(turn.cost),
          detail: detail.join(', '),
          oneLine: true,
        },
        !view.finding && turn.index === view.turn,
        () => selectTurn(turn.index),
      );
    });
  }

  function table(headings, rows, footer = null) {
    const row = (cells, cellTag) =>
      element('tr', {}, ...cells.map((cell, index) => element(index ? cellTag : 'th', {}, cell)));
    return element(
      'table',
      {},
      element('thead', {}, row(headings, 'th')),
      element('tbody', {}, ...rows.map(cells => row(cells, 'td'))),
      footer && element('tfoot', {}, row(footer, 'td')),
    );
  }

  function modelTables() {
    const { models, totals } = session;
    const { cost } = totals;
    const allTokens = totals.output + totals.cacheWrite + totals.cacheRead + totals.input;
    return [
      table(
        ['Model', 'Replies', 'Output', 'Cost'],
        models.map(({ id, replies, output, cost: modelCost }) => [
          Prices.nameOf(id),
          Format.number(replies),
          Format.tokens(output),
          Format.cost(modelCost),
        ]),
      ),
      table(
        ['Tokens', 'Count', 'Cost'],
        [
          ['Output', Format.tokens(totals.output), Format.money(cost.output)],
          ['Cache writes', Format.tokens(totals.cacheWrite), Format.money(cost.cacheWrite)],
          ['Cache reads', Format.tokens(totals.cacheRead), Format.money(cost.cacheRead)],
          ['New input', Format.tokens(totals.input), Format.money(cost.input)],
        ],
        ['Total', Format.tokens(allTokens), Format.cost(cost)],
      ),
    ];
  }

  const TABS = { findings: findingItems, turns: turnItems, models: modelTables };
  const tabs = [...document.querySelectorAll('[role=tab]')];

  function renderOverview() {
    for (const tab of tabs) {
      const selected = tab.dataset.tab === view.tab;
      tab.setAttribute('aria-selected', selected);
      tab.tabIndex = selected ? 0 : -1;
    }
    $('overview').setAttribute('aria-labelledby', `tab-${view.tab}`);
    $('overview').replaceChildren(...TABS[view.tab]());
  }

  // Steps of the selected turn or finding

  function describeStep(step) {
    if (step.type === 'model') {
      const fallback = step.hasThinking ? 'Thinking' : 'Chose the next step';
      return { name: Prices.nameOf(step.model), text: step.text ? firstLine(step.text) : fallback };
    }
    const { command, file_path, pattern, query, url, description, prompt, questions = [] } = step.input;
    const question = questions[0] && questions[0].question;
    const text = command || file_path || pattern || query || url || description || prompt || question || '';
    return { name: step.name, text: firstLine(String(text)), isCommand: true };
  }

  function stepCost(step) {
    if (step.type === 'tool') return '';
    return step.cost ? Format.money(step.cost.total) : 'no price';
  }

  function stepColor(step) {
    if (step.type === 'model') return 'series-1';
    return step.asksPerson ? 'series-3' : 'series-2';
  }

  function stepTrack(step) {
    const { turn } = step;
    const percentOfTurn = ms => (100 * ms) / Math.max(1, turn.ms);
    const style = {
      left: `min(${percentOfTurn(step.start - turn.start)}%, calc(100% - 3px))`,
      width: `${percentOfTurn(step.end - step.start)}%`,
    };
    return span('track', element('i', { className: stepColor(step), style }));
  }

  function stepRow(step) {
    const { name, text, isCommand } = describeStep(step);
    const isOpen = view.openStep === step.id;
    const noResult = step.type === 'tool' && !step.done;
    const tip = view.finding
      ? `From turn ${step.turn.index + 1}`
      : `${name}\nStarts ${Format.time(step.start - step.turn.start)} into the turn`;
    return button(
      {
        className: `row grid ${view.finding ? 'no-track' : ''}`,
        aria: { expanded: isOpen },
        data: { step: step.id, tip },
        onclick: () => toggleStep(step.id),
      },
      span(
        'truncate',
        element('strong', {}, name),
        step.failed ? span('bad', '✕ Failed') : null,
        step.declined ? span('bad', 'Declined') : null,
        span(isCommand ? 'command' : '', masked(text)),
      ),
      view.finding ? null : stepTrack(step),
      span('number', noResult ? 'no result' : Format.time(step.end - step.start)),
      span('number', stepCost(step)),
    );
  }

  function replyDetail({ text, usage, cost, model }) {
    const line = (label, tokens, dollars) => {
      const count = `${label.padEnd(14)}${Format.number(tokens).padStart(10)} tokens`;
      return cost ? `${count}   ${Format.money(dollars)}` : count;
    };
    const prices = cost || {};
    const figures = [
      line('Output', usage.output, prices.output),
      line('Cache writes', usage.cacheWrite, prices.cacheWrite),
      line('Cache reads', usage.cacheRead, prices.cacheRead),
      line('New input', usage.input, prices.input),
    ];
    const mode = usage.speed === 'fast' ? ' in fast mode' : '';
    const sections = [[`Tokens, ${Prices.nameOf(model)}${mode}`, figures.join('\n')]];
    return text ? [['Reply', masked(text)], ...sections] : sections;
  }

  function callDetail({ input, output, outputLength, done }) {
    const sections = [['Input', masked(JSON.stringify(input, null, 2))]];
    if (!done) return [...sections, ['Result', 'No result was recorded.']];
    return [...sections, [`Result, ${Format.plural(outputLength, 'character')}`, masked(output || '(empty)')]];
  }

  function stepDetail(step) {
    const sections = step.type === 'model' ? replyDetail(step) : callDetail(step);
    return element(
      'div',
      { className: 'detail' },
      ...sections.flatMap(([heading, text]) => [element('h4', {}, heading), element('pre', {}, text)]),
    );
  }

  function stepsHeader(turn) {
    const axis = element('div', {}, span('', '0'), span('', Format.time(turn.ms)));
    return element(
      'div',
      { className: `head grid ${view.finding ? 'no-track' : ''}` },
      span('', 'Step'),
      view.finding ? null : axis,
      span('number', 'Time'),
      span('number', 'Cost'),
    );
  }

  function turnNote(turn) {
    return turn.automatic ? 'Started by an automatic message.' : masked(turn.prompt.slice(0, 300));
  }

  function renderSteps() {
    const { finding } = view;
    const turn = session.turns[view.turn];
    const { steps } = finding || turn;
    const remaining = steps.length - view.stepLimit;

    $('steps-title').textContent = finding ? explain(finding).title : `Turn ${turn.index + 1}`;
    $('steps-note').textContent = finding ? 'Select a step to see what was sent and returned.' : turnNote(turn);
    $('turn-buttons').hidden = Boolean(finding);
    $('previous').disabled = turn.index === 0;
    $('next').disabled = turn.index === session.turns.length - 1;

    const rows = steps
      .slice(0, view.stepLimit)
      .flatMap(step => (step.id === view.openStep ? [stepRow(step), stepDetail(step)] : [stepRow(step)]));
    const showMore = button({ onclick: showMoreSteps }, `Show more (${Format.number(remaining)} left)`);
    $('steps').replaceChildren(stepsHeader(turn), ...rows, ...(remaining > 0 ? [showMore] : []));
  }

  function toggleStep(id) {
    view.openStep = view.openStep === id ? null : id;
    renderSteps();
    document.querySelector(`[data-step="${id}"]`).focus({ preventScroll: true });
  }

  function showMoreSteps() {
    view.stepLimit += STEPS_PER_PAGE;
    renderSteps();
  }

  // Changing what is shown

  function render() {
    $('tip').hidden = true;
    renderSummary();
    renderChart();
    renderOverview();
    renderSteps();
  }

  function show(changes) {
    Object.assign(view, { finding: null, openStep: null, stepLimit: STEPS_PER_PAGE }, changes);
    render();
  }

  function selectTurn(index) {
    show({ turn: Math.max(0, Math.min(index, session.turns.length - 1)) });
    const chart = $('chart');
    const column = chart.children[view.turn];
    const left = column.offsetLeft - chart.offsetLeft;
    const isVisible = left >= chart.scrollLeft && left + column.offsetWidth <= chart.scrollLeft + chart.clientWidth;
    if (!isVisible) chart.scrollLeft = left - chart.clientWidth / 2;
  }

  function showMessage(text) {
    $('message').textContent = text;
    $('message').hidden = !text;
  }

  // Opening a session

  function open(text, name) {
    const opened = Analysis.analyse(text);
    if (!opened.steps.length) {
      showMessage(`No Claude Code conversation was found in ${name}. Choose a .jsonl file from ${SESSION_FOLDER}.`);
      return;
    }
    session = opened;

    const measure = Format.hasPrice(session.totals.cost) ? 'cost' : 'time';
    const size = turn => (measure === 'cost' ? turn.cost.total : turn.ms);
    const largest = session.turns.reduce((a, b) => (size(b) > size(a) ? b : a));
    const date = new Date(session.turns[0].start).toLocaleDateString(undefined, { dateStyle: 'long' });
    const skipped = [];
    if (session.subagentRecords) skipped.push(`${Format.plural(session.subagentRecords, 'subagent line')} left out.`);
    if (session.unreadable) skipped.push(`${Format.plural(session.unreadable, 'line')} could not be read.`);

    showMessage(skipped.join(' '));
    $('session-name').textContent = `${name}, ${date}`;
    $('main').hidden = false;
    document.querySelector(`input[name=measure][value=${measure}]`).checked = true;
    show({ turn: largest.index, tab: 'findings', measure });
  }

  async function openFile(file) {
    if (!file) return;
    showMessage(`Reading ${file.name}…`);
    try {
      open(await file.text(), file.name);
    } catch (error) {
      showMessage(`This file could not be read: ${error.message}`);
    }
  }

  const openSample = () => open(sampleSession(), 'Sample session (made up)');

  async function copyFolder() {
    const copyButton = $('copy-path');
    try {
      await navigator.clipboard.writeText(SESSION_FOLDER);
      copyButton.textContent = 'Copied';
    } catch {
      copyButton.textContent = 'Select the path to copy it';
    }
    setTimeout(() => (copyButton.textContent = 'Copy path'), 1800);
  }

  // Events

  const arrowStep = event => ({ ArrowLeft: -1, ArrowRight: 1 })[event.key];

  $('open-file').onclick = () => $('file').click();
  $('file').onchange = event => {
    openFile(event.target.files[0]);
    event.target.value = ''; // so the same file can be opened again
  };
  $('open-sample').onclick = openSample;
  $('copy-path').onclick = copyFolder;
  $('mac-hint').hidden = !navigator.platform.startsWith('Mac');
  $('hide-text').onchange = render;
  $('previous').onclick = () => selectTurn(view.turn - 1);
  $('next').onclick = () => selectTurn(view.turn + 1);

  for (const input of document.querySelectorAll('input[name=measure]')) {
    input.onchange = () => {
      view.measure = input.value;
      renderChart();
    };
  }

  $('chart').onkeydown = event => {
    const step = arrowStep(event);
    if (!step) return;
    event.preventDefault();
    selectTurn(view.turn + step);
    $('chart').children[view.turn].focus({ preventScroll: true });
  };

  tabs.forEach((tab, index) => {
    tab.onclick = () => {
      view.tab = tab.dataset.tab;
      renderOverview();
    };
    tab.onkeydown = event => {
      const step = arrowStep(event);
      if (!step) return;
      const next = tabs.at((index + step) % tabs.length);
      next.click();
      next.focus();
    };
  });

  // dragenter and dragleave also fire for child elements, so count them to know when the file has left the page.
  let dragDepth = 0;
  function setDragDepth(depth) {
    dragDepth = Math.max(0, depth);
    $('drop').hidden = dragDepth === 0;
  }
  addEventListener('dragenter', event => {
    if (event.dataTransfer.types.includes('Files')) setDragDepth(dragDepth + 1);
  });
  addEventListener('dragleave', () => setDragDepth(dragDepth - 1));
  addEventListener('dragover', event => event.preventDefault());
  addEventListener('drop', event => {
    event.preventDefault();
    setDragDepth(0);
    openFile(event.dataTransfer.files[0]);
  });

  const tip = $('tip');
  const hideTip = () => (tip.hidden = true);
  addEventListener('scroll', hideTip, true);
  addEventListener('mousemove', event => {
    const target = event.target.closest?.('[data-tip]');
    if (!target) {
      hideTip();
      return;
    }
    tip.textContent = target.dataset.tip;
    tip.hidden = false;
    const left = Math.min(event.clientX + 14, innerWidth - tip.offsetWidth - 8);
    const below = event.clientY + 20;
    const fitsBelow = below + tip.offsetHeight <= innerHeight;
    tip.style.left = `${Math.max(8, left)}px`;
    tip.style.top = `${fitsBelow ? below : event.clientY - tip.offsetHeight - 12}px`;
  });

  openSample();
})();
