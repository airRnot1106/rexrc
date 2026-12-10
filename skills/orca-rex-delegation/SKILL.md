---
name: orca-rex-delegation
description: How an Orca bot hands work to a Claude Code worker in Rex, gets its report back, and cleans up. Use when an Orca bot starts, reports on, or finishes work in Rex, or when writing a bot's SOUL.md that mentions Rex.
---

# Delegating from an Orca bot to Rex

## Start a worker

1. Write the worker's instructions to a file made with `mktemp`. State the goal and when to stop; how to report is added for you.
2. Run:
   ```sh
   ~/.config/rex/bin/orca-rex-delegate --bot <your bot name> --repo github.com/<owner>/<repo> --branch <branch> --prompt-file <file>
   ```
   - `<branch>` is the PR's branch, or a new branch name for work on the default branch; a new branch starts from `origin/HEAD`.
   - It clones the repository with ghq if needed, creates a worktree and a Rex session named `<repo leaf>/<branch>`, starts `claude` there, and prints `{session_id, worktree}`.
   - Running it again for the same branch reuses the session and worktree.
   - It refuses a repository whose checkout Claude Code does not trust yet, since the worker would stop at the trust prompt. Ask your owner to open `claude` in that checkout once and trust it, then run it again.
3. The worker reports to your Home Chat with `orca agent send`. Wait for that message.

## Finish

After the work is done or abandoned, run `rex do close_task repo=github.com/<owner>/<repo> branch=<branch> --json`. It removes the worktree, ends the session and its derived sessions (`<label>:*`), and deletes the local branch. If it fails, git refused to drop uncommitted changes or unpushed commits: leave them and tell your owner what the error names. Running it again after fixing that finishes the rest.

## Rules and what enforces them

| Rule | Enforced by |
|---|---|
| Start workers only with `orca-rex-delegate`, never `rex new`, `git clone` or `git worktree` | `~/.config/rex/bin/check-orca-bots` fails on a SOUL.md that does otherwise |
| Workers report with `orca agent send`, never `orca orchestration send` | `orchestration send` fails in Rex with `no_active_sender_terminal`; `orca-rex-delegate` writes the report command into the worker's instructions |
| Clean up with `close_task`, never `rex kill` | `check-orca-bots` |
| Cleanup never loses unpushed work | git: `worktree remove` and `branch -d` refuse |
