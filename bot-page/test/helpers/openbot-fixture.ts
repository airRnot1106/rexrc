// A synthetic OpenBot database. It holds the columns the source reads, with the same names
// and types as the real projections, so a test never touches the live database.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type FixtureMessage = {
  id: string;
  author: "user" | "assistant" | "agent" | "system";
  itemType: string | null;
  text: string;
  at: string;
  ordinal?: number;
};

export type FixtureRoutine = {
  id: string;
  active?: boolean;
  nextRunAt?: string | null;
  successAt?: string | null;
  /** Where the last success is recorded. "events" stands for a pruned runs table. */
  successVia?: "runs" | "events";
  running?: boolean;
};

export type FixtureBot = {
  id: string;
  name: string;
  preview?: string;
  activeTurn?: boolean;
  routines?: FixtureRoutine[];
  messages?: FixtureMessage[];
  readThrough?: string;
};

const SCHEMA = `
create table projection_agents (
  agent_id text primary key, thread_id text, sort_order integer not null, agent_json text not null
);
create table projection_agent_routines (
  routine_id text primary key, agent_id text not null, active integer not null
);
create table projection_routine_triggers (
  trigger_id text primary key, routine_id text not null, next_run_at text not null
);
create table projection_routine_runs (
  run_id text primary key, routine_id text not null, agent_id text not null,
  status text not null, created_at text not null, updated_at text not null
);
create table projection_threads (
  thread_id text primary key, agent_id text not null, title text not null, active_turn_id text,
  created_at text not null, updated_at text not null
);
create table projection_thread_messages (
  thread_id text not null, message_id text not null, author text not null, status text not null,
  item_type text, created_at text not null, ordinal integer not null, message_json text not null,
  primary key(thread_id, message_id)
);
create table projection_thread_reads (
  thread_id text not null, member_id text not null, through_message_id text, updated_at text not null,
  primary key(thread_id, member_id)
);
create table orchestration_events (
  sequence integer primary key autoincrement, event_id text not null, aggregate_type text not null,
  aggregate_id text not null, event_type text not null, occurred_at text not null, payload_json text not null
);
`;

export function threadIdOf(botId: string): string {
  return `openbot-thread-${botId}`;
}

export function writeOpenBotDb(dir: string, bots: FixtureBot[]): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "openbot.db");
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  let sort = 0;
  let event = 0;
  for (const bot of bots) {
    const threadId = threadIdOf(bot.id);
    const agentJson = JSON.stringify({ id: bot.id, name: bot.name, preview: bot.preview ?? "" });
    db.prepare("insert into projection_agents values (?, ?, ?, ?)").run(bot.id, threadId, sort++, agentJson);
    db.prepare("insert into projection_threads values (?, ?, ?, ?, ?, ?)").run(
      threadId,
      bot.id,
      bot.name,
      bot.activeTurn === true ? "turn-1" : null,
      "2026-12-01T00:00:00.000Z",
      "2026-12-01T00:00:00.000Z",
    );
    for (const routine of bot.routines ?? []) {
      db.prepare("insert into projection_agent_routines values (?, ?, ?)").run(
        routine.id,
        bot.id,
        routine.active === false ? 0 : 1,
      );
      if (routine.nextRunAt != null) {
        db.prepare("insert into projection_routine_triggers values (?, ?, ?)").run(
          `trigger-${routine.id}`,
          routine.id,
          routine.nextRunAt,
        );
      }
      if (routine.successAt != null && (routine.successVia ?? "runs") === "runs") {
        db.prepare("insert into projection_routine_runs values (?, ?, ?, 'succeeded', ?, ?)").run(
          `run-${routine.id}`,
          routine.id,
          bot.id,
          routine.successAt,
          routine.successAt,
        );
      }
      if (routine.successAt != null) {
        db.prepare("insert into orchestration_events (event_id, aggregate_type, aggregate_id, event_type, occurred_at, payload_json) values (?, 'routine-run', ?, 'routine.run-succeeded', ?, ?)").run(
          `event-${event++}`,
          routine.id,
          routine.successAt,
          JSON.stringify({ runId: `run-${routine.id}` }),
        );
      }
      if (routine.running === true) {
        db.prepare("insert into projection_routine_runs values (?, ?, ?, 'running', ?, ?)").run(
          `run-${routine.id}-live`,
          routine.id,
          bot.id,
          "2026-12-24T00:00:00.000Z",
          "2026-12-24T00:00:00.000Z",
        );
      }
    }
    let ordinal = 0;
    for (const message of bot.messages ?? []) {
      db.prepare("insert into projection_thread_messages values (?, ?, ?, 'completed', ?, ?, ?, ?)").run(
        threadId,
        message.id,
        message.author,
        message.itemType,
        message.at,
        message.ordinal ?? ordinal++,
        JSON.stringify({ id: message.id, author: message.author, text: message.text, createdAt: message.at }),
      );
    }
    if (bot.readThrough !== undefined) {
      db.prepare("insert into projection_thread_reads values (?, 'owner', ?, ?)").run(
        threadId,
        bot.readThrough,
        "2026-12-24T00:00:00.000Z",
      );
    }
  }
  db.close();
  return path;
}
