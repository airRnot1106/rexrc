# Open the bots

A user presses Ctrl+B, Ctrl+A anywhere in Rex and lands in the Bots pane. It lives in a session called `Bots`, which is the first in the session list, and there is only ever one.

## Sub-features

- `open-create` makes the `Bots` session when no Bots pane exists.
- `open-first` puts that session before all others.
- `open-again` goes to the existing pane instead of making another.

## How to get to it (user POV)

- Press Ctrl+B, then Ctrl+A in the Rex app.
- Choose `Bots: Open` among the app's actions.

## Driving it with control-rex-bot

Preconditions:

- `$C doctor` passes. A pane is open in the session `work`.

- **Existing pane.** Run `$C open-bots`. It prints a `session.select` for the session `work`, and `$C rex ls` shows no `Bots`.
- **Create.** Run `$C close-pane`, then `$C open-bots`. `$C rex ls` lists `Bots` on the first line, before `work`. `$C wait "Card Bot"` passes.
- **Stay first.** Run `$C rex new later -- sleep 9999`, then `$C open-bots`. `Bots` is still first, and `$C rex ls | grep -c Bots` prints `1`.
- **Proof.** Run `$C proof open`. `open.sessions.txt` starts with `Bots`.

## Gotchas

- `open-bots` looks up the action bound to the two keys and performs it. Joining the two keys, and switching the screen on `session.select`, happen in the Rex app, which this harness has none of. Report these two as unreachable here. The user can check them with one press.
- A session moved above `Bots` by hand stays there until the next open.
