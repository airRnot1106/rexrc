import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { alive, type Owner } from "./liveness.ts";
import { type InboxRequest, type Message, type RequestState, type Target, transitions } from "./types.ts";

const BUSY_TIMEOUT_MS = 5000;
const SCHEMA_VERSION = 1;

export const ACTIVE_STATES: readonly RequestState[] = ["pending", "approved", "executing", "unknown", "failed"];

const SETTLED_LIMIT = 10;

const SENDING_LIMIT_MS = 60 * 60 * 1000;

export type AuditRow = {
  seq: number;
  requestId: string;
  from: RequestState | null;
  to: RequestState;
  actor: string;
  at: string;
};

export type Patch = {
  answer?: string | null;
  note?: string | null;
  replacedBy?: string | null;
  owner?: Owner | null;
};

export type TransitionResult =
  | { ok: true; request: InboxRequest }
  | { ok: false; reason: "missing"; request: null }
  | { ok: false; reason: "illegal" | "conflict"; request: InboxRequest };

type Row = {
  id: string;
  bot_id: string;
  kind: string;
  title: string;
  fields_json: string;
  options_json: string;
  action: string | null;
  target_json: string | null;
  state: string;
  answer: string | null;
  note: string | null;
  replaced_by: string | null;
  created_at: string;
  updated_at: string;
  owner_pid: number | null;
  owner_start: string | null;
  owner_host: string | null;
};

const SCHEMA = `
create table if not exists requests (
  id text primary key,
  bot_id text not null,
  kind text not null,
  title text not null,
  fields_json text not null,
  options_json text not null,
  action text,
  target_json text,
  state text not null,
  answer text,
  note text,
  replaced_by text,
  created_at text not null,
  updated_at text not null,
  owner_pid integer,
  owner_start text,
  owner_host text
);
create index if not exists requests_state on requests(state, updated_at desc, id);
create table if not exists audit (
  seq integer primary key autoincrement,
  request_id text not null,
  from_state text,
  to_state text not null,
  actor text not null,
  at text not null
);
create index if not exists audit_request on audit(request_id, seq);
create table if not exists seen (
  bot_id text primary key,
  at text not null
);
create table if not exists replies (
  id text primary key,
  bot_id text not null,
  text text not null,
  at text not null,
  delivery text not null
);
create index if not exists replies_bot on replies(bot_id, at, id);
`;

function stuckDeliveryCutoff(now: Date): string {
  return new Date(now.getTime() - SENDING_LIMIT_MS).toISOString();
}

function toRequest(row: Row): InboxRequest {
  return {
    id: row.id,
    botId: row.bot_id,
    kind: row.kind as InboxRequest["kind"],
    title: row.title,
    fields: JSON.parse(row.fields_json) as InboxRequest["fields"],
    options: JSON.parse(row.options_json) as string[],
    action: row.action,
    target: row.target_json === null ? null : (JSON.parse(row.target_json) as Target),
    state: row.state as RequestState,
    answer: row.answer,
    note: row.note,
    replacedBy: row.replaced_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowOwner(row: Row): Owner | null {
  if (row.owner_pid === null || row.owner_start === null || row.owner_host === null) return null;
  return { pid: row.owner_pid, start: row.owner_start, host: row.owner_host };
}

export class Store {
  readonly dir: string;
  #db: DatabaseSync;

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true });
    this.dir = dir;
    this.#db = new DatabaseSync(join(dir, "inbox.db"), { timeout: BUSY_TIMEOUT_MS });
    this.#db.exec("pragma synchronous = full");
    this.#db.exec(`pragma busy_timeout = ${BUSY_TIMEOUT_MS}`);
    if (this.#pragma("journal_mode") !== "wal") this.#db.exec("pragma journal_mode = wal");
    if (this.#pragma("user_version") !== SCHEMA_VERSION) {
      this.#db.exec("begin immediate");
      try {
        this.#db.exec(SCHEMA);
        this.#db.exec(`pragma user_version = ${SCHEMA_VERSION}`);
        this.#db.exec("commit");
      } catch (error) {
        this.#db.exec("rollback");
        throw error;
      }
    }
  }

  #pragma(name: string): unknown {
    const row = this.#db.prepare(`pragma ${name}`).get() as Record<string, unknown>;
    return row[name];
  }

  close(): void {
    this.#db.close();
  }

  get(id: string): InboxRequest | null {
    const row = this.#db.prepare("select * from requests where id = ?").get(id) as Row | undefined;
    return row === undefined ? null : toRequest(row);
  }

  owner(id: string): Owner | null {
    const row = this.#db.prepare("select * from requests where id = ?").get(id) as Row | undefined;
    return row === undefined ? null : rowOwner(row);
  }

  all(): InboxRequest[] {
    const rows = this.#db.prepare("select * from requests order by created_at, id").all() as Row[];
    return rows.map(toRequest);
  }

  inState(state: RequestState): InboxRequest[] {
    const rows = this.#db
      .prepare("select * from requests where state = ? order by created_at, id")
      .all(state) as Row[];
    return rows.map(toRequest);
  }

  forSnapshot(): InboxRequest[] {
    const marks = ACTIVE_STATES.map(() => "?").join(", ");
    const rows = this.#db
      .prepare(
        `select * from requests where state in (${marks})
         union all
         select * from (
           select * from requests where state not in (${marks})
           order by updated_at desc, id desc limit ${SETTLED_LIMIT}
         )
         order by created_at, id`,
      )
      .all(...ACTIVE_STATES, ...ACTIVE_STATES) as Row[];
    return rows.map(toRequest);
  }

  nextApproved(): string | null {
    const row = this.#db
      .prepare("select id from requests where state = 'approved' order by created_at, id limit 1")
      .get() as { id: string } | undefined;
    return row === undefined ? null : row.id;
  }

  abandoned(): InboxRequest[] {
    const rows = this.#db.prepare("select * from requests where state = 'executing'").all() as Row[];
    return rows.filter((row) => {
      const owner = rowOwner(row);
      return owner === null || !alive(owner);
    }).map(toRequest);
  }

  insert(request: InboxRequest): boolean {
    this.#db.exec("begin immediate");
    try {
      const inserted = this.#insert(request);
      this.#db.exec("commit");
      return inserted;
    } catch (error) {
      this.#db.exec("rollback");
      throw error;
    }
  }

  #insert(request: InboxRequest): boolean {
    const result = this.#db
      .prepare(
        `insert or ignore into requests
         (id, bot_id, kind, title, fields_json, options_json, action, target_json, state,
          answer, note, replaced_by, created_at, updated_at)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        request.id,
        request.botId,
        request.kind,
        request.title,
        JSON.stringify(request.fields),
        JSON.stringify(request.options),
        request.action,
        request.target === null ? null : JSON.stringify(request.target),
        request.state,
        request.answer,
        request.note,
        request.replacedBy,
        request.createdAt,
        request.updatedAt,
      );
    if (Number(result.changes) === 0) return false;
    this.#audit(request.id, null, request.state, "insert", request.updatedAt);
    return true;
  }

  #audit(requestId: string, from: RequestState | null, to: RequestState, actor: string, at: string): void {
    this.#db
      .prepare("insert into audit (request_id, from_state, to_state, actor, at) values (?, ?, ?, ?, ?)")
      .run(requestId, from, to, actor, at);
  }

  transition(args: {
    id: string;
    expected: RequestState;
    to: RequestState;
    actor: string;
    at: string;
    patch?: Patch;
    alsoInsert?: InboxRequest;
  }): TransitionResult {
    const { id, expected, to, actor, at, patch = {} } = args;
    this.#db.exec("begin immediate");
    try {
      const current = this.#db.prepare("select * from requests where id = ?").get(id) as Row | undefined;
      if (current === undefined) {
        this.#db.exec("rollback");
        return { ok: false, reason: "missing", request: null };
      }
      if (!transitions[expected].includes(to)) {
        this.#db.exec("rollback");
        return { ok: false, reason: "illegal", request: toRequest(current) };
      }
      const owner = patch.owner;
      const result = this.#db
        .prepare(
          `update requests set
             state = ?,
             answer = coalesce(?, answer),
             note = ?,
             replaced_by = coalesce(?, replaced_by),
             owner_pid = ?, owner_start = ?, owner_host = ?,
             updated_at = ?
           where id = ? and state = ?`,
        )
        .run(
          to,
          patch.answer ?? null,
          patch.note ?? null,
          patch.replacedBy ?? null,
          owner == null ? null : owner.pid,
          owner == null ? null : owner.start,
          owner == null ? null : owner.host,
          at,
          id,
          expected,
        );
      if (Number(result.changes) === 0) {
        const actual = this.#db.prepare("select * from requests where id = ?").get(id) as Row;
        this.#db.exec("rollback");
        return { ok: false, reason: "conflict", request: toRequest(actual) };
      }
      this.#audit(id, expected, to, actor, at);
      if (args.alsoInsert !== undefined) this.#insert(args.alsoInsert);
      this.#db.exec("commit");
      return { ok: true, request: this.get(id) as InboxRequest };
    } catch (error) {
      this.#db.exec("rollback");
      throw error;
    }
  }

  audit(requestId?: string): AuditRow[] {
    const rows = (
      requestId === undefined
        ? this.#db.prepare("select * from audit order by seq").all()
        : this.#db.prepare("select * from audit where request_id = ? order by seq").all(requestId)
    ) as { seq: number; request_id: string; from_state: string | null; to_state: string; actor: string; at: string }[];
    return rows.map((row) => ({
      seq: Number(row.seq),
      requestId: row.request_id,
      from: row.from_state as RequestState | null,
      to: row.to_state as RequestState,
      actor: row.actor,
      at: row.at,
    }));
  }

  markSeen(botId: string, at: string): void {
    this.#db
      .prepare("insert into seen (bot_id, at) values (?, ?) on conflict(bot_id) do update set at = excluded.at")
      .run(botId, at);
  }

  seenAt(botId: string): string | null {
    const row = this.#db.prepare("select at from seen where bot_id = ?").get(botId) as { at: string } | undefined;
    return row === undefined ? null : row.at;
  }

  addReply(id: string, botId: string, text: string, at: string): Message {
    this.#db
      .prepare("insert or ignore into replies (id, bot_id, text, at, delivery) values (?, ?, ?, ?, 'queued')")
      .run(id, botId, text, at);
    return { id, author: "owner", text, at, delivery: "queued" };
  }

  claimReply(botId: string, now: Date): { id: string; text: string } | null {
    this.#db.exec("begin immediate");
    try {
      const { busy } = this.#db
        .prepare("select count(*) as busy from replies where bot_id = ? and delivery = 'sending' and at > ?")
        .get(botId, stuckDeliveryCutoff(now)) as { busy: number };
      const next = this.#db
        .prepare("select id, text from replies where bot_id = ? and delivery = 'queued' order by at, id limit 1")
        .get(botId) as { id: string; text: string } | undefined;
      const claimed = busy === 0 && next !== undefined ? next : null;
      if (claimed !== null) {
        this.#db.prepare("update replies set delivery = 'sending', at = ? where id = ?").run(now.toISOString(), claimed.id);
      }
      this.#db.exec("commit");
      return claimed;
    } catch (error) {
      this.#db.exec("rollback");
      throw error;
    }
  }

  settleReply(id: string, delivery: "sent" | "failed"): void {
    this.#db.prepare("update replies set delivery = ? where id = ?").run(delivery, id);
  }

  waitingBots(): string[] {
    const rows = this.#db.prepare("select distinct bot_id from replies where delivery = 'queued'").all();
    return (rows as { bot_id: string }[]).map((row) => row.bot_id);
  }

  sendingBots(now: Date): string[] {
    const rows = this.#db
      .prepare("select distinct bot_id from replies where delivery = 'sending' and at > ?")
      .all(stuckDeliveryCutoff(now));
    return (rows as { bot_id: string }[]).map((row) => row.bot_id);
  }

  offer(botId: string, requests: InboxRequest[], at: string): { added: string[]; withdrawn: string[] } {
    const ids = new Set(requests.map((request) => request.id));
    const added = requests.filter((request) => this.insert(request)).map((request) => request.id);
    const withdrawn = this.inState("pending")
      .filter((request) => request.botId === botId && !ids.has(request.id))
      .filter(({ id }) => {
        const patch = { note: "対象から外れました" };
        return this.transition({ id, expected: "pending", to: "invalidated", actor: "offer", at, patch }).ok;
      })
      .map((request) => request.id);
    return { added, withdrawn };
  }

  replies(botId: string): Message[] {
    const rows = this.#db
      .prepare("select id, text, at, delivery from replies where bot_id = ? order by at, id")
      .all(botId) as { id: string; text: string; at: string; delivery: string }[];
    return rows.map((row) => ({
      id: row.id,
      author: "owner" as const,
      text: row.text,
      at: row.at,
      delivery: row.delivery as Message["delivery"],
    }));
  }
}
