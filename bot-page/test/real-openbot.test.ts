// Evidence 5: the snapshot has to agree with sqlite3 asking the live database the same
// questions a different way. Message bodies never leave this file: only counts and names
// are compared, and only match or mismatch is printed.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import type { Snapshot } from "../src/types.ts";
import { expectOk, runCli, workspace } from "./helpers/cli.ts";
import { REAL_DB, skipWithoutRealDb } from "./helpers/real-db.ts";

const CHAT_TYPES = "('', 'agentMessage', 'commentary', 'question_prompt', 'routine', 'agent-exchange')";

const READ_MARK = `(select k.created_at from projection_thread_reads rd
     join projection_thread_messages k on k.thread_id = rd.thread_id and k.message_id = rd.through_message_id
     where rd.thread_id = a.thread_id order by k.created_at desc, k.ordinal desc limit 1)`;

const READ_ORDINAL = `(select k.ordinal from projection_thread_reads rd
     join projection_thread_messages k on k.thread_id = rd.thread_id and k.message_id = rd.through_message_id
     where rd.thread_id = a.thread_id order by k.created_at desc, k.ordinal desc limit 1)`;

const QUERY = `
select a.agent_id as id,
  json_extract(a.agent_json, '$.name') as name,
  (select min(t.next_run_at) from projection_routine_triggers t
    where t.routine_id in (select r.routine_id from projection_agent_routines r
                            where r.agent_id = a.agent_id and r.active = 1)) as next_run,
  (select max(at) from (
     select updated_at as at from projection_routine_runs
       where status = 'succeeded'
         and routine_id in (select routine_id from projection_agent_routines where agent_id = a.agent_id)
     union all
     select occurred_at as at from orchestration_events
       where aggregate_type = 'routine-run' and event_type = 'routine.run-succeeded'
         and aggregate_id in (select routine_id from projection_agent_routines where agent_id = a.agent_id)
   )) as last_success,
  (select count(*) from projection_thread_messages m
    where m.thread_id = a.thread_id
      and m.author in ('assistant', 'agent')
      and coalesce(m.item_type, '') in ${CHAT_TYPES}
      and trim(coalesce(json_extract(m.message_json, '$.text'), '')) <> ''
      and (m.created_at > coalesce(${READ_MARK}, '')
           or (m.created_at = coalesce(${READ_MARK}, '') and m.ordinal > coalesce(${READ_ORDINAL}, -1)))) as unread
from projection_agents a
order by a.sort_order, a.agent_id;
`;

type Independent = { id: string; name: string; next_run: string | null; last_success: string | null; unread: number };

function askSqlite3(): Independent[] {
  const result = spawnSync("sqlite3", ["-readonly", "-json", REAL_DB, QUERY], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`sqlite3 failed: ${result.stderr}`);
  return JSON.parse(result.stdout === "" ? "[]" : result.stdout) as Independent[];
}

function takeSnapshot(): Snapshot {
  const space = workspace();
  try {
    return expectOk(
      runCli(["snapshot"], { BOT_PAGE_STATE_DIR: space.stateDir, OPENBOT_DB: REAL_DB }),
    ) as unknown as Snapshot;
  } finally {
    space.cleanup();
  }
}

function differences(snapshot: Snapshot, independent: Independent[]): string[] {
  const found: string[] = [];
  if (snapshot.bots.length !== independent.length) {
    found.push(`bot count: snapshot ${snapshot.bots.length}, sqlite3 ${independent.length}`);
    return found;
  }
  const fields: { name: string; same: (index: number) => boolean }[] = [
    { name: "ids", same: (i) => snapshot.bots[i]?.id === independent[i]?.id },
    { name: "names", same: (i) => snapshot.bots[i]?.name === independent[i]?.name },
    { name: "next run", same: (i) => (snapshot.bots[i]?.nextRunAt ?? null) === (independent[i]?.next_run ?? null) },
    {
      name: "last success",
      same: (i) => (snapshot.bots[i]?.lastSuccessAt ?? null) === (independent[i]?.last_success ?? null),
    },
    { name: "unread", same: (i) => snapshot.bots[i]?.unread === independent[i]?.unread },
  ];
  for (const field of fields) {
    const wrong = snapshot.bots.map((_, index) => index).filter((index) => !field.same(index));
    if (wrong.length > 0) found.push(`${field.name}: ${wrong.length} of ${snapshot.bots.length} differ`);
  }
  return found;
}

describe("the live OpenBot database", { skip: skipWithoutRealDb() }, () => {
  it("answers the snapshot the same way sqlite3 does", (t) => {
    let found: string[] = [];
    let counts = "";
    // The database is live, so a write between the two readings can look like a mismatch.
    for (let attempt = 0; attempt < 3; attempt++) {
      const independent = askSqlite3();
      const snapshot = takeSnapshot();
      found = differences(snapshot, independent);
      counts = `bots ${snapshot.bots.length} vs ${independent.length}, fields compared: ids, names, next run, last success, unread`;
      if (found.length === 0) break;
    }
    t.diagnostic(found.length === 0 ? `match (${counts})` : `mismatch (${counts}): ${found.join("; ")}`);
    assert.deepEqual(found, []);
  });

  it("reads a real thread in chat order", (t) => {
    const snapshot = takeSnapshot();
    const bot = snapshot.bots.find((candidate) => candidate.id !== undefined);
    assert.ok(bot !== undefined, "the live database holds no bots");
    const space = workspace();
    try {
      const thread = expectOk(
        runCli(["thread", bot.id], { BOT_PAGE_STATE_DIR: space.stateDir, OPENBOT_DB: REAL_DB }),
      ) as unknown as { messages: { text: string; at: string }[] };
      const sorted = thread.messages.every(
        (message, index) => index === 0 || (thread.messages[index - 1]?.at ?? "") <= message.at,
      );
      t.diagnostic(`${thread.messages.length} messages, oldest first: ${sorted}`);
      assert.ok(thread.messages.length <= 50);
      assert.equal(sorted, true);
      assert.equal(thread.messages.every((message) => message.text.trim() !== ""), true);
    } finally {
      space.cleanup();
    }
  });
});
