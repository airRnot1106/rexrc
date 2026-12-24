# Activity

Rex's activity view says which programs wait for the user. The Bots session carries a one-line terminal under the pane, running `rex-bot activity`, which reports one record per bot: waiting for approval, at work, or with a report to read.

## Sub-features

- `activity-blocked` reports a waiting approval or question as `blocked`, with the request's title.
- `activity-working` reports a bot at work, and a merge that runs, as `working`.
- `activity-done` reports an unread report as `done`.
- `activity-clear` drops a bot's record once nothing waits and nothing is unread.
- `activity-one` keeps a single activity terminal however often the bots are opened.
- `activity-focus` sends focus on to the pane when the user focuses the activity terminal.
- `activity-stale` keeps the records and names the trouble on its line when a source cannot be read.

## How to get to it (user POV)

- Press Ctrl+B, Ctrl+A. The terminal starts with the session and reports by itself.
- Open the activity view of the Rex app to read the records.
- Click the activity terminal. Focus lands in the Bots pane instead.

## Driving it with control-rex-bot

Preconditions:

- `$C doctor` passes. Run `$C close-pane` and `$C open-bots`, so the session `Bots` holds the pane and the activity terminal.
- `$C activity` prints the records as JSON. Give a report a second to arrive:

```bash
waitfor() { for _ in $(seq 20); do $C activity | jq -e "$1" >/dev/null && return; sleep 1; done; $C activity; return 1; }
```

- **Blocked.** Run `$C offer act-1`, then `waitfor '.records[] | select(.state == "blocked" and .kind == "permission" and .msg == "Merge act-1?")'`. `$C proof activity-blocked` keeps it in `activity-blocked.activity.json`.
- **Settled.** Run `$C wait "Merge act-1?"`, `sleep 1`, `$C key y`, then `waitfor '[.records[] | select(.state == "blocked")] | length == 0'`.
- **Working.** Run `$C select "Text Bot"`, `$C key r`, `$C type "hi"`, `$C key enter`, then `waitfor '.records[] | select(.state == "working")'`. The record goes once Hermes has the reply: `waitfor '[.records[] | select(.state == "working")] | length == 0'`.
- **Done and clear.** A bot whose report nobody has read is `done` with the message `新しい報告`. Run `$C select "Card Bot"`, which marks it read, then `waitfor '[.records[] | select(.title == "Card Bot")] | length == 0'`.
- **One terminal.** Run `$C open-bots` twice more. `$C rex block ls -s Bots --json | jq '[.blocks[] | select(.label == "Bots activity")] | length'` prints `1`.
- **Focus.** Focus the terminal and read where focus went:

```bash
$C rex block focus "$($C rex block ls -s Bots --json | jq -r '[.blocks[] | select(.label == "Bots activity")][0].block_id')"
$C rex api call session.view "$(jq -nc --arg id "$($C rex ls --json | jq -r '.sessions[] | select(.label == "Bots") | .session_id')" '{session_id: $id}')" |
	jq -r '.windows[].focused_block_id'
```

It prints the block id of the `inbox` block in `$C rex block ls -s Bots --json`.

- **After a kill.** Run `kill "$($C activity | jq -r '.records[0].owner.pid')"`, which needs at least one record. Never kill it by name, as the user's own Rex runs the same program. The terminal closes with it, and `$C open-bots` brings back one terminal and the records.
- **A source it cannot read.** Deny the bots' schedule and wait half a minute:

```bash
world=$(sed -n 's/^world=//p' "${XDG_CACHE_HOME:-$HOME/.cache}/rex-bot-verify/current" | tr -d "'")
jobs=$world/home/.hermes/profiles/alpha/cron/jobs.json
chmod 000 "$jobs" && sleep 34
$C rex capture -b "$($C rex block ls -s Bots --json | jq -r '[.blocks[] | select(.label == "Bots activity")][0].block_id')"
chmod 644 "$jobs"
```

  The line reads `取得できません hermes: EACCES…`, and `$C activity` still holds the records from before. Another half minute later the line is back to the usual one.

## Gotchas

- The records belong to the terminal. They are gone once it closes, so `$C activity` fails after `$C close-pane`.
- `working` and `blocked` disappear when the program stops; `done` and `error` would stay, which is why the program clears every record as it ends.
- A record holds no control character and at most 192 bytes of title, so a long bot name arrives cut.
- The Rex app draws the records. This harness has no app, so only the records themselves can be checked here.
