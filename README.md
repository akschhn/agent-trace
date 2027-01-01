# Agent Trace

See what a [Claude Code](https://code.claude.com/docs) session cost, where the time went, and what went wrong.

![Agent Trace showing the sample session: a cost chart of every turn, findings, and the steps of one turn](docs/agent-trace.png)

Claude Code saves every session as a `.jsonl` file. Agent Trace reads one in your browser and answers:

- What did the session cost, and which turn and model cost the most?
- How much time went to the model, to tools, and to waiting for your answer?
- Which tool calls were slow, failed, or repeated without a file edit in between?
- Which results filled the context, and what did prompt cache misses cost?

Each finding opens the steps behind it, so you can decide whether it matters.

## Quick start

1. Download or clone this repository. There is nothing to install or build.
2. Open `index.html` in a browser. It starts with a made-up sample session.
3. Choose **Open session file**, or drop a file anywhere on the page.

### Find your session files

Claude Code writes these files as you work. They are in `~/.claude/projects`, with one folder per project. Each
`.jsonl` file directly inside a project folder is one session.

The `.claude` folder is hidden. On a Mac, press `Cmd + Shift + G` in Finder or the file window and paste the path, or
run `open ~/.claude/projects` in Terminal.

Claude Code deletes sessions after 30 days by default, so copy any you want to keep. You can change the period with
[`cleanupPeriodDays`](https://code.claude.com/docs/en/settings-reference#cleanupperioddays).

## Privacy

Session files can contain code, file contents and credentials. Agent Trace reads them only in your browser, and its
content security policy blocks network requests.

Turn on **Hide text** before taking a screenshot. It masks messages, commands and results. File, tool and model names
stay visible.

## How it measures

- **Tokens.** Claude Code saves one reply as several lines that repeat the same usage. Each reply is counted once;
  adding up every line overstates the total.
- **Cost.** Uses Anthropic's [API list prices](https://platform.claude.com/docs/en/about-claude/pricing), including
  cache writes and reads, fast mode, US-only inference and long prompts on Haiku 5.5. Prices and the date they were
  checked are in [`src/prices.js`](src/prices.js). A model without a known price is reported, not guessed.
- **Time.** A turn runs from a message to the last reply or tool result after it. Overlapping tools are counted once,
  and time between turns is left out. Model time is what remains after tools and questions, so it includes network and
  queueing time.

## Limits

- Cost is an estimate. It is not what you pay on a Claude subscription, and cloud providers set their own prices.
- Subagents and background requests are not in the main session file, so Claude Code's own total is usually higher. The
  page shows that total when the file records it. Subagent files can be opened separately.
- Tool time includes waiting for you to approve a command, because the file does not separate the two.
- Edits made through shell commands are not detected when looking for repeated calls.
- The token size of large results is estimated at 4 characters per token.
- The session format is not a published standard and can change between Claude Code versions.

## Development

Plain HTML, CSS and JavaScript, with no dependencies. The tests need Node.js.

```bash
npm test
```

| File              | Purpose                                                       |
| ----------------- | ------------------------------------------------------------- |
| `src/session.js`  | Reads a session file into turns, model replies and tool calls |
| `src/analyse.js`  | Adds time, cost and totals                                    |
| `src/findings.js` | Picks out what is worth a closer look                         |
| `src/prices.js`   | Model prices and names                                        |
| `src/format.js`   | Turns figures into readable text                              |
| `src/app.js`      | The interface                                                 |
| `src/sample.js`   | The made-up sample session                                    |

## Related tools

[claude-code-log](https://pypi.org/project/claude-code-log/) converts sessions to HTML or Markdown, and
[ClawView](https://pypi.org/project/clawview) is a live dashboard. Agent Trace is for reviewing one session afterwards.

## License

[MIT](LICENSE). This is an independent project and is not affiliated with Anthropic.
