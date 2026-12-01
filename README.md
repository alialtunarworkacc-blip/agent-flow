# agent-flow

A side panel for Claude Code that shows what the agent is doing while it works: every
thought and tool call on a timeline, what each step added to the context window, and
which files changed in the session.

![The agent-flow panel: the context jar on the left, the step waterfall on the right](docs/panel.png)

## What you get

- **Flow view**: a slim context jar on the left and a waterfall on the right. Each thought
  and tool call is a bar whose length is its duration, with the tokens it added at the end.
  Click a step to see what was sent and what entered the context.
- **Files tab**: every file that differs from `HEAD` plus files the agent edited outside git,
  as a one-line list (change bar, +/−) beside the selected file's diff on a wide pane (⏎ for the full
  diff). Click a line, write a comment, and send it straight to the chat box.
- **Plan limits**: bars for the rate-limit windows Claude Code reports (weekly "All models",
  and the 5-hour window when it is reported), with the reset time. The bar turns red at 85%.
- Works in the terminal pane and the desktop app.

## Install

Point Claude Code at the folder in `~/.claude/settings.json`:

```json
{ "env": { "CLAUDE_CODE_PLUGIN_DIRS": "/path/to/agent-flow" } }
```

Restart the session, then run `/agent-flow` to open the panel. Keys: `f` files, `g` task list,
`h` reminders, `l` back to live, `[` `]` browse tasks.

## Notes and limits

- Plan limits show only the windows the engine reports. Per-model windows (for example a
  separate Fable limit) appear only if Claude Code sends them; nothing is invented.
- In the Files tab, changes made by Bash to files outside a git repository are not tracked;
  only Edit and Write are.

## Development

```
claude plugin test .
claude plugin validate .
```

## License

MIT
