---
name: rex-workspace
description: Determines where to work within the Rex environment (when REX_BLOCK is set). Use this when starting dev servers, running long tests/builds, tailing logs, monitoring CI, running other persistent/tracking commands, investigating or reviewing in a separate context, deciding between a Rex session and a subagent, or switching to another branch.
---

# Choosing Where to Work in Rex

Follow the rex skill for basic Rex operations. However, for deciding where work should take place, this skill takes precedence and overrides any conflicting examples in the rex skill (such as running tests in a separate tab via `rex run`).

Split the request into separate pieces of work. For each piece, evaluate the following rules from top to bottom and go with the first match:

1. **Working on a different branch**: Regardless of the goal, run `rex do new_task repo=<path relative to ghq root> branch=<branch name> --json`.
2. **A separate task on the same branch that ends on its own (investigations, code reviews, etc.)**: Choose between a Rex derived session and a Claude Code subagent. A persistent or long-running process is not this rule's work, even when the user calls it a separate task or asks for a subagent; it goes to rule 3.
   - **The user should be able to watch the work as it runs**: Run `rex do new_derived_session purpose=<short English word describing the purpose (e.g., review)> --json`. Derived sessions inherit the current directory without creating a new worktree, so they share its uncommitted changes. The session opens only an idle shell, so the user sees nothing unless you put the work there: run the read-only commands that show the work (diffs, searches, test runs) in its pane with `rex send -s <block_id> -b <block_id>`, and read their output with `rex capture`. Do not edit files or change git state there; if the work needs that, use rule 1 with a new branch.
   - **Only the conclusion matters** (fan-out searches across many files, parallel independent lookups, a review not anchored on your own reading, etc.): Delegate to a subagent and do not create a Rex session. A subagent runs inside your conversation, has no pane, ends when its task is done, and returns only a summary, so it keeps the file dumps out of your context. It cannot hold a persistent process; such work goes to rule 3.
3. **Running persistent processes or commands with output you want visible** (dev servers, long-running tests/builds, log tailing, CI monitoring, etc.):
   Do not hide them in the background with Bash; run them in a pane or tab visible to the user.
   - Pick the anchor pane `$ANCHOR`. If this piece of work got a session from rule 1 or 2, use `.block_id` from that action's JSON output, because the user's view has switched to that session. Otherwise use `$REX_BLOCK`.
   - Pass `-s "$ANCHOR"` to every rex command below and to every later command on the new pane (see Notes).
   - When the anchor came from rule 1 or 2, also pass `-c` with that action's `worktree` or `cwd` to `rex split` and `rex window new`. A new pane starts in your own current directory, not the anchor's.
   - Check the total number of panes in the anchor's tab.
     Grab `.block.window_id` from `rex block inspect -s "$ANCHOR" "$ANCHOR" --json` and pass it to `rex block ls -s "$ANCHOR" -w <window_id> --json`.
   - **3 or fewer panes (fewer than 4)**: Split the anchor using `rex split -s "$ANCHOR" -b "$ANCHOR"`. Without `-b`, Rex splits whichever pane the user has focused. Pick the direction from the anchor's width, `.columns` of `rex block call -s "$ANCHOR" -b "$ANCHOR" size`: pass `--split=right` only when it is 160 or more, so both halves keep at least 80 columns; otherwise pass `--split=below`.
   - **4 or more panes**: Open a new tab in the anchor's session using `rex window new -s "$ANCHOR"`.
   - In either case, pass `--focus=false`. For launch instructions, refer to the rex skill guide for each specific use case (use `--keep-open -- <command>` for tests/builds that need to run to completion; spawn a shell and run via `rex send` for dev servers).
4. **Quick, one-off commands** (unit tests, grep, git, answering questions, etc.): Run them directly in the current pane without splitting or opening tabs in Rex. This covers a few commands whose output you need yourself; an investigation that sweeps many files belongs to rule 2.

## Notes & Operational Rules

- `new_derived_session` and `new_task` are custom actions defined in `init.lua` that handle session names, layout order, working directories, and worktrees automatically. Never try to replace them manually using `git worktree add` or `rex new`.
- Session label format:
  - `new_task`: `<repo's leaf directory name>/<branch>`
  - `new_derived_session`: `<current session label>:<purpose>`
- A new session acts as a "viewing screen" for the user to monitor progress. The agent itself stays in the current pane, targeting the new session's directory to run and continue commands, sends the commands that show a derived session's work into its pane (rule 2), and puts rule 3 output next to the new session's pane. Retrieve these from the command's JSON output: the directory is `worktree` (for `new_task`) or `cwd` (for `new_derived_session`), and the pane is `block_id`.
- Running the actions above will automatically switch the user's Rex view to the new session. Because of this, be sure to explicitly inform the user of: (1) the created session's label, (2) that their view has switched, and (3) that work will continue seamlessly from the current pane.
- Every rex command that targets a block in another session (`rex send`, `rex send-key`, `rex capture`, `rex wait`, `rex block call`, etc.) needs `-s` with that block's ID or its session's anchor. Without it, rex looks for blocks only in your own session and fails with "not found". This covers the derived session's pane in rule 2 as well as the panes made in rule 3.
- For one-off commands run in a separate pane or tab, finish your inline work first, then verify their completion and output right before reporting the task as done. A pane launched with a program (`--keep-open -- <command>`) is done when `rex wait` reports that the program exited; read the output with `rex capture`. A command sent into a shell with `rex send` leaves the shell running, so `rex wait` cannot tell when it finishes; capture the pane until the prompt returns. For background services like dev servers, use `rex capture` to confirm they have started successfully before moving on to the next step.
