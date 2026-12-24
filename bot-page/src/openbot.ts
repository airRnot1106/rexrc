// A read-only view of OpenBot's projection tables. The database is live and in WAL mode,
// so we open it read-only and never immutable: immutable would hide everything still in the WAL.

import { DatabaseSync } from "node:sqlite";
import type { Bot, BotSource, Message } from "./types.ts";

const OVERDUE_MS = 5 * 60 * 1000;

/** Item types OpenBot shows as chat. Left out are bookkeeping, progress notes
 * and the instructions a routine starts with, which would push the reports off the screen. */
const CHAT_ITEM_TYPES = ["", "agentMessage", "question_prompt", "agent-exchange"];

const BOT_AUTHORS = ["assistant", "agent"];

const TEXT = "json_extract(message_json, '$.text')";

const VISIBLE = `coalesce(item_type, '') in (${CHAT_ITEM_TYPES.map(() => "?").join(", ")})
  and trim(coalesce(${TEXT}, '')) <> ''`;

type AgentRow = { agent_id: string; thread_id: string | null; name: string | null; preview: string | null };

type Cutoff = { at: string; ordinal: number };

const BEGINNING: Cutoff = { at: "", ordinal: -1 };

function later(a: Cutoff, b: Cutoff): Cutoff {
  if (a.at !== b.at) return a.at > b.at ? a : b;
  return a.ordinal >= b.ordinal ? a : b;
}

function authorOf(author: string): Message["author"] {
  if (author === "user") return "owner";
  if (BOT_AUTHORS.includes(author)) return "bot";
  return "system";
}

export class OpenBotSource implements BotSource {
  readonly id = "openbot";
  #db: DatabaseSync;
  #seenAt: (botId: string) => string | null;

  constructor(path: string, seenAt: (botId: string) => string | null) {
    this.#db = new DatabaseSync(path, { readOnly: true, timeout: 2000 });
    this.#seenAt = seenAt;
  }

  close(): void {
    this.#db.close();
  }

  bots(now: Date): Bot[] {
    const agents = this.#db
      .prepare(
        `select agent_id, thread_id,
                json_extract(agent_json, '$.name') as name,
                json_extract(agent_json, '$.preview') as preview
         from projection_agents order by sort_order, agent_id`,
      )
      .all() as AgentRow[];

    const nextRun = this.#byAgent(
      `select r.agent_id as agent_id, min(t.next_run_at) as value
       from projection_agent_routines r
       join projection_routine_triggers t on t.routine_id = r.routine_id
       where r.active = 1 group by r.agent_id`,
    );
    // Runs get pruned, so the event log is the longer memory of the two. Take whichever is newer.
    const lastFromRuns = this.#byAgent(
      `select agent_id, max(updated_at) as value from projection_routine_runs
       where status = 'succeeded' group by agent_id`,
    );
    const lastFromEvents = this.#byAgent(
      `select r.agent_id as agent_id, max(e.occurred_at) as value
       from orchestration_events e
       join projection_agent_routines r on r.routine_id = e.aggregate_id
       where e.aggregate_type = 'routine-run' and e.event_type = 'routine.run-succeeded'
       group by r.agent_id`,
    );
    const busyRuns = this.#byAgent(
      `select agent_id, count(*) as value from projection_routine_runs
       where status in ('queued', 'running') group by agent_id`,
    );
    const activeTurn = this.#byAgent(
      `select agent_id, count(*) as value from projection_threads
       where active_turn_id is not null group by agent_id`,
    );

    const overdueBefore = new Date(now.getTime() - OVERDUE_MS).toISOString();
    return agents.map((agent) => {
      const next = nextRun.get(agent.agent_id) ?? null;
      const working = activeTurn.get(agent.agent_id) !== undefined || busyRuns.get(agent.agent_id) !== undefined;
      const overdue = next !== null && String(next) < overdueBefore;
      const fromRuns = lastFromRuns.get(agent.agent_id) ?? null;
      const fromEvents = lastFromEvents.get(agent.agent_id) ?? null;
      const lastSuccess = [fromRuns, fromEvents].filter((at) => at !== null).map(String).sort().at(-1) ?? null;
      return {
        id: agent.agent_id,
        name: agent.name ?? agent.agent_id,
        activity: working ? "working" : overdue ? "overdue" : "idle",
        lastSuccessAt: lastSuccess,
        nextRunAt: next === null ? null : String(next),
        unread: this.#unread(agent),
        preview: agent.preview ?? "",
      } satisfies Bot;
    });
  }

  thread(botId: string, limit: number): Message[] {
    const threadId = this.#threadId(botId);
    const rows = this.#db
      .prepare(
        `select message_id, author, ${TEXT} as text, created_at
         from projection_thread_messages
         where thread_id = ? and ${VISIBLE}
         order by created_at desc, ordinal desc, message_id desc
         limit ?`,
      )
      .all(threadId, ...CHAT_ITEM_TYPES, limit) as
      { message_id: string; author: string; text: string; created_at: string }[];
    return rows.reverse().map((row) => ({
      id: row.message_id,
      author: authorOf(row.author),
      text: row.text,
      at: row.created_at,
      delivery: "sent" as const,
    }));
  }

  #threadId(botId: string): string {
    const row = this.#db.prepare("select thread_id from projection_agents where agent_id = ?").get(botId) as
      | { thread_id: string | null }
      | undefined;
    if (row === undefined) throw new Error(`no such bot: ${botId}`);
    if (row.thread_id === null) throw new Error(`bot has no thread: ${botId}`);
    return row.thread_id;
  }

  #byAgent(sql: string): Map<string, string | number> {
    const rows = this.#db.prepare(sql).all() as { agent_id: string; value: string | number | null }[];
    const out = new Map<string, string | number>();
    for (const row of rows) if (row.value !== null) out.set(row.agent_id, row.value);
    return out;
  }

  /** Bot messages past the later of OpenBot's own read mark and the pane's `seen`. */
  #unread(agent: AgentRow): number {
    if (agent.thread_id === null) return 0;
    let cutoff = BEGINNING;
    // A thread can hold a read mark per member. OpenBot's own threads have one, the owner's.
    const read = this.#db
      .prepare(
        `select m.created_at as at, m.ordinal as ordinal
         from projection_thread_reads r
         join projection_thread_messages m
           on m.thread_id = r.thread_id and m.message_id = r.through_message_id
         where r.thread_id = ?
         order by m.created_at desc, m.ordinal desc limit 1`,
      )
      .get(agent.thread_id) as Cutoff | undefined;
    if (read !== undefined) cutoff = later(cutoff, read);
    const seen = this.#seenAt(agent.agent_id);
    // `seen` means every message visible at that moment was read, whatever its ordinal.
    if (seen !== null) cutoff = later(cutoff, { at: seen, ordinal: Number.MAX_SAFE_INTEGER });

    const row = this.#db
      .prepare(
        `select count(*) as n from projection_thread_messages
         where thread_id = ? and author in (${BOT_AUTHORS.map(() => "?").join(", ")})
           and ${VISIBLE}
           and (created_at, ordinal) > (?, ?)`,
      )
      .get(agent.thread_id, ...BOT_AUTHORS, ...CHAT_ITEM_TYPES, cutoff.at, cutoff.ordinal) as { n: number };
    return Number(row.n);
  }
}
