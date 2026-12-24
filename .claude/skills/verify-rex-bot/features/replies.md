# Replies

A user writes to a bot from the pane and goes on working while it answers. The message stands on the right, the bot shows as working, and the answer appears below.

## Sub-features

- `reply-send` delivers a message and shows the answer.
- `reply-working` shows the bot as working until it has answered.
- `reply-failed` says when a message may not have arrived, and does not send it again.
- `reply-cancel` sends nothing.

## How to get to it (user POV)

- Open a bot with no approval waiting. Press `r`, type, press Enter. Escape cancels.

## Driving it with control-rex-bot

Preconditions:

- `$C doctor` passes. The fake Hermes answers after 3 seconds with `ANSWER-TO` and the message, and fails on `PLEASE-FAIL`.

- **Send.** Run `$C select "Text Bot"`, `$C key r`, `$C wait に返事`, `$C type "why?"`, `$C key enter`.
- **Working.** Run `$C wait 作業中 5` right after. It passes.
- **Answer.** `$C wait "ANSWER-TO why?"` and `$C gone 作業中` pass. `$C bot thread hermes:beta | jq '[.messages[] | select(.text == "why?")] | length'` prints `1`.
- **Cancel.** Run `$C key r`, `$C type "never sent"`, `$C key escape`. `$C bot thread hermes:beta` does not have `never sent`.
- **Failure.** Send `PLEASE-FAIL` the same way. `$C wait 送信失敗` passes. Run `$C bot work`, wait 5 seconds: `$C bot thread hermes:beta` still has it once, with `"delivery":"failed"`.
- **Proof.** Run `$C proof reply` after the answer and `$C proof reply-failed` after the failure.

## Gotchas

- `送信中` shows only until Hermes has stored the message, which is at once here. Wait for `作業中`.
- With a question open, `r` answers the question instead. See approvals.
