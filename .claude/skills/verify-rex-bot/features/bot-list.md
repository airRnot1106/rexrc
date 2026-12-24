# Bot list

The left side names every bot with a mark and a status. Bots that need the user come first. The open bot is highlighted and its name, last success and next run stand on the right.

## Sub-features

- `list-move` opens the next or previous bot.
- `list-unread` counts reports not looked at yet, and forgets them after a key.
- `list-order` puts waiting approvals first, then activity, then unread.
- `list-paused` shows no next run for a paused bot.

## How to get to it (user POV)

- Open the Bots pane. Press `j` or down, `k` or up.

## Driving it with control-rex-bot

Preconditions:

- A fresh instance: `$C stop` and `$C start`, as looking at a bot marks it read.

- **Unread.** Run `$C proof unread-before`. The screen shows `新着1` for `Card Bot` and `Text Bot`, and `待機` for `Paused Bot`.
- **Move.** Press `j` with `$C key j`. Then `$C screen | sed -n 3p` ends in another bot's name.
- **Read.** The key also marked the bot it left as read. `$C bot snapshot | jq '[.bots[].unread]'` has one `1` fewer than before.
- **Paused.** Run `$C select "Paused Bot"`. The right side shows `次回 —` and `PAUSED-FOR-A-TEST`.
- **Order.** Run `$C offer order-1`, then `$C wait "Merge order-1?"`. `Text Bot` is on the first row with `!` and `承認待ち`. Press `n` after a second to clear it.

## Gotchas

- An open pane alone marks nothing as read. Only a key does.
- The list wraps around, so `j` on the last bot goes to the first.
- A new approval opens its bot by itself, unless a reply is being typed or another approval is open.
