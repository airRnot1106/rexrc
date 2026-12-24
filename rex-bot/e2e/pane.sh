#!/usr/bin/env bash
# Drives the real pane with keys and checks the screen, the store and the executor's journal.
# usage: REX=/path/to/rex-wrapper REX_BOT_BIN=... REX_BOT_STATE_DIR=... REX_BOT_EXECUTOR=fake pane.sh
# REX must reach a throwaway Rex 1.1 server that loads the plugin with the same three variables.
set -uo pipefail
[ "${REX_BOT_EXECUTOR:-}" = fake ] || {
	echo "REX_BOT_EXECUTOR must be fake: this approves merges" >&2
	exit 2
}
: "${REX:?}" "${REX_BOT_BIN:?}" "${REX_BOT_STATE_DIR:?}"
failed=0
bot=$("$REX_BOT_BIN" snapshot | jq -r '.bots[2].id')
run=$(date +%s)

open() { "$REX" block new -s e2e dev.rex-bot.inbox; }
key() { "$REX" send-key -s e2e -b "$1" "$2"; }
screen() { "$REX" capture -s e2e -b "$1"; }
state() { "$REX_BOT_BIN" snapshot | jq -r --arg i "$1" '.requests[] | select(.id == $i) | .state'; }
effects() { grep -c "\"key\":\"$1\",\"phase\":\"effect\"" "$REX_BOT_STATE_DIR/fake/journal.log" 2>/dev/null; }
ask() {
	jq -n --arg i "$1" --arg b "$bot" --arg k "${2:-review}" --argjson n "$RANDOM" '{id: $i, botId: $b, kind: $k, title: ("e2e " + $i),
    fields: [{label: "PR", value: "example/app"}], options: (if $k == "question" then ["A", "B"] else [] end), action: "merge",
    target: {kind: "pull_request", repo: "example/app", number: $n, revision: "1111111aaaaaaa"}}' | "$REX_BOT_BIN" add - >/dev/null
}
check() { if [ "$2" = "$3" ]; then echo "ok    $1"; else
	echo "FAIL  $1: expected $2, got $3"
	failed=1
fi; }
shows() {
	for _ in {1..40}; do
		screen "$1" | grep -qF -- "$2" && {
			sleep 1; return 0
		}
		sleep 0.25
	done; return 1
}
until_state() { for _ in {1..40}; do
	[ "$(state "$1")" = "$2" ] && return
	sleep 0.25
done; }

"$REX" kill e2e >/dev/null 2>&1
"$REX" new e2e -- sh -c 'sleep 100000' >/dev/null
a=$(open)
key "$a" x

ask "$run-yes"
shows "$a" "e2e $run-yes"
check "a new request takes over the screen" 0 $?
key "$a" y
until_state "$run-yes" "done"
check "y approves and executes" "done" "$(state "$run-yes")"
check "one effect" 1 "$(effects "$run-yes")"

ask "$run-no"
shows "$a" "e2e $run-no"
key "$a" n
until_state "$run-no" rejected
check "n rejects" rejected "$(state "$run-no")"
check "a rejected request has no effect" 0 "$(effects "$run-no")"

ask "$run-moved"
shows "$a" "e2e $run-moved"
n=$("$REX_BOT_BIN" snapshot | jq -r --arg i "$run-moved" '.requests[] | select(.id == $i) | .target.number')
echo '{"state":"open","revision":"2222222bbbbbbb"}' >"$REX_BOT_STATE_DIR/fake/targets/example_app#$n.json"
key "$a" y
until_state "$run-moved" invalidated
check "a target that moved is not touched" "invalidated 0" "$(state "$run-moved") $(effects "$run-moved")"
shows "$a" "2222222"
check "and is asked again at its new commit" "0 pending" "$? $(state "$run-moved~2")"
key "$a" n
until_state "$run-moved~2" rejected

ask "$run-q" question
shows "$a" "e2e $run-q"
key "$a" y
sleep 1
check "y does not settle a question" pending "$(state "$run-q")"
key "$a" r
sleep 0.5
"$REX" send -s e2e -b "$a" "Bで"
key "$a" enter
until_state "$run-q" "done"
check "r answers a question" "Bで" "$("$REX_BOT_BIN" snapshot | jq -r --arg i "$run-q" '.requests[] | select(.id == $i) | .answer')"

b=$(open)
key "$b" x
ask "$run-two"
shows "$a" "e2e $run-two"
shows "$b" "e2e $run-two"
for _ in {1..10}; do
	key "$a" y &
	key "$b" y &
done
wait
until_state "$run-two" "done"
check "20 keys in two panes make one effect" "done 1" "$(state "$run-two") $(effects "$run-two")"

ask "$run-reload"
shows "$a" "e2e $run-reload"
before=$(screen "$a")
plugin() { "$REX" server status | sed -n 's/^plugin: rex-bot: running (pid \([0-9]*\).*/\1/p'; }
old=$(plugin)
"$REX" api call server.plugin_restart '{"name":"rex-bot"}' >/dev/null
sleep 3
check "the plugin restarted" yes "$([ -n "$(plugin)" ] && [ "$(plugin)" != "$old" ] && echo yes)"
key "$a" x
shows "$a" "e2e $run-reload"
check "the screen is the same after a reload" "$before" "$(screen "$a")"
key "$a" n
until_state "$run-reload" rejected
exit "$failed"
