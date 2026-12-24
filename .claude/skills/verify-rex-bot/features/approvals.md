# Approvals

A bot asks before it does something that cannot be undone, such as merging a pull request. The card opens by itself. The user approves or rejects it with one key, and it runs once at most, on exactly the commit the card showed.

## Sub-features

- `approve` runs the action once.
- `reject` runs nothing.
- `approve-moved` asks again when the pull request changed after the card was made.
- `question` takes a written answer, and ignores `y`.
- `approve-once` holds with two panes and many keys, and after a restart of the plugin.

## How to get to it (user POV)

- A new card opens its bot. Press `y` to approve, `n` to reject, `r` to answer a question.

## Driving it with control-rex-bot

Preconditions:

- No approval waits: `$C bot snapshot | jq '[.requests[] | select(.state == "pending")] | length'` prints `0`.

- **Approve.** Run `$C offer yes-1`, `$C wait "Merge yes-1?"`, `sleep 1`, `$C proof approve-before`, `$C key y`, `$C gone "Merge yes-1?"`, `$C proof approve-after`. The stored state is `done`, and `approve-after.journal.log` has one line with `yes-1` and `effect`.
- **Reject.** Do the same with `no-1` and the key `n`. The state is `rejected`, and the journal has no `no-1`.
- **Moved.** Run `$C offer moved-1`, `$C wait "Merge moved-1?"`, `$C moved moved-1`, `sleep 1`, `$C key y`, `$C wait 2222222`. `moved-1` is `invalidated`, `moved-1~2` is `pending`, and the journal has no `effect` for either. Press `n` after a second.
- **All of it.** On a fresh instance run `$C e2e`. It prints twelve `ok` lines, among them questions, two panes and the restart. They are kept in `e2e.txt`.

## Gotchas

- A key within 0.8 seconds of a new card is ignored, and the last line says so.
- `y` is refused while the card does not fit in the pane.
- An approval left over from an earlier recipe takes the next `y`. This is why `e2e` wants a fresh instance.
- The merge is fake. The real tool, `~/.hermes/rex-bot-merge`, is outside this repository.
