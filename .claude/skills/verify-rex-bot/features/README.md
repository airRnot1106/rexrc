# rex-bot verification map

The maintained list of what a user can do in the Bots pane, and how to prove each.

## Baseline preconditions

- `C=.claude/skills/verify-rex-bot/bin/control-rex-bot`, and `$C start` has printed six `ok` lines.
- The bots are `Card Bot` (a report made of cards, longer than the pane), `Text Bot` (a report in Markdown) and `Paused Bot`.
- No approval waits. Each file says when it needs a fresh instance.

## Driving conventions

- Go to a bot with `$C select NAME`. The list moves bots with news to the top.
- Use `$C wait TEXT` and `$C gone TEXT`, not a fixed sleep.
- A card ignores `y` and `n` for 0.8 seconds after it appears. Sleep 1 second after `wait`.
- The pane is 80 columns wide, so long text is wrapped. Wait for a short piece of it.

## Proof and skip reporting

- Take `$C proof FEATURE-before` and `$C proof FEATURE-after` around the key that matters.
- Name the sub-feature in the file name, such as `approve-before`.
- Report what could not be reached, with the command that was tried. Do not count another way in as proof of it.

## Features

- [Open the bots](./open.md): the binding, a session of its own, first in the list.
- [Bot list](./bot-list.md): order, unread counts, activity.
- [Reports](./reports.md): cards, Markdown, scrolling.
- [Replies](./replies.md): sending, waiting, answers, failures.
- [Approvals](./approvals.md): approve, reject, a moved target, questions.
- [Activity](./activity.md): what the bots report to Rex's activity view.
