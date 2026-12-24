// A scheduled run is a session of its own, and a reply to it goes into a fork, since Hermes keeps
// the run itself read-only.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Bot, BotSource, Message } from "./types.ts";

const PREFIX = "hermes:";
const OVERDUE_MS = 5 * 60 * 1000;
const UNFINISHED_RUN_DEAD_AFTER_S = 60 * 60;

type Job = {
  name?: string;
  enabled?: boolean;
  next_run_at?: string | null;
  last_run_at?: string | null;
  last_status?: string | null;
  last_error?: string | null;
  paused_at?: string | null;
  paused_reason?: string | null;
};

type Row = { id: number; session_id: string; role: string; content: string; timestamp: number };

// A fork copies its parent's messages, which are older than the fork. Of a scheduled run only
// the report counts, not its instructions. "[SILENT]" is how a run says that it has nothing to report.
const VISIBLE = `
  from messages m join sessions s on s.id = m.session_id
  where s.source in ('cron', 'api_server')
    and m.role in ('user', 'assistant') and trim(coalesce(m.content, '')) not in ('', '[SILENT]')
    and coalesce(m.tool_calls, '') in ('', '[]', 'null')
    and m.timestamp >= s.started_at
    and (s.source <> 'cron' or m.role = 'assistant')`;

export function hermesHome(): string {
  return process.env["REX_BOT_HERMES_HOME"] ?? join(homedir(), ".hermes");
}

export function isHermes(botId: string): boolean {
  return botId.startsWith(PREFIX);
}

function iso(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

function utc(at: string | null | undefined): string | null {
  return at == null ? null : new Date(at).toISOString();
}

export class HermesSource implements BotSource {
  readonly id = "hermes";
  #profiles: string;
  #seenAt: (botId: string) => string | null;

  constructor(home: string, seenAt: (botId: string) => string | null) {
    this.#profiles = join(home, "profiles");
    this.#seenAt = seenAt;
  }

  #dir(botId: string): string {
    const name = botId.slice(PREFIX.length);
    if (!isHermes(botId) || !this.#profilesWithJobs().includes(name)) throw new Error(`no such bot: ${botId}`);
    return join(this.#profiles, name);
  }

  #profilesWithJobs(): string[] {
    return readdirSync(this.#profiles)
      .filter((name) => existsSync(join(this.#profiles, name, "cron", "jobs.json")))
      .sort();
  }

  #job(dir: string): Job {
    const { jobs } = JSON.parse(readFileSync(join(dir, "cron", "jobs.json"), "utf8")) as { jobs: Job[] };
    return jobs[0] ?? {};
  }

  #read<T>(dir: string, read: (db: DatabaseSync) => T, none: T): T {
    const path = join(dir, "state.db");
    if (!existsSync(path)) return none;
    const db = new DatabaseSync(path, { readOnly: true, timeout: 2000 });
    try {
      return read(db);
    } finally {
      db.close();
    }
  }

  watch(): string[] {
    return this.#profilesWithJobs().flatMap((name) =>
      ["state.db", "state.db-wal", "cron/jobs.json"].map((file) => join(this.#profiles, name, file)),
    );
  }

  bots(now: Date): Bot[] {
    return this.#profilesWithJobs().map((name) => {
      const id = PREFIX + name;
      const dir = join(this.#profiles, name);
      const job = this.#job(dir);
      const next = job.enabled === false ? null : utc(job.next_run_at);
      const messages = this.thread(id, 200);
      const running = this.#read(
        dir,
        (db) =>
          db
            .prepare("select 1 from sessions where source = 'cron' and ended_at is null and started_at > ?")
            .get(now.getTime() / 1000 - UNFINISHED_RUN_DEAD_AFTER_S) !== undefined,
        false,
      );
      const seen = this.#seenAt(id) ?? "";
      return {
        id,
        name: job.name ?? name,
        activity: running
          ? "working"
          : next !== null && Date.parse(next) < now.getTime() - OVERDUE_MS
            ? "overdue"
            : "idle",
        lastSuccessAt: job.last_status === "ok" ? utc(job.last_run_at) : null,
        nextRunAt: next,
        unread: messages.filter((m) => m.author === "bot" && m.at > seen).length,
        preview: messages.at(-1)?.text ?? "",
      };
    });
  }

  thread(botId: string, limit: number): Message[] {
    const dir = this.#dir(botId);
    const rows = this.#read(
      dir,
      (db) =>
        db
          .prepare(`select m.id, m.session_id, m.role, m.content, m.timestamp ${VISIBLE} order by m.timestamp desc, m.id desc limit ?`)
          .all(limit) as Row[],
      [],
    );
    const messages: Message[] = rows.reverse().map((row) => ({
      id: `${botId}:${row.id}`,
      author: row.role === "user" ? "owner" : "bot",
      text: row.content,
      at: iso(row.timestamp),
      delivery: "sent",
    }));
    const job = this.#job(dir);
    const failedAt = job.last_error ? utc(job.last_run_at) : null;
    if (failedAt !== null) {
      messages.push({ id: `${botId}:error`, author: "system", text: `定期実行に失敗しました: ${job.last_error}`, at: failedAt, delivery: "sent" });
    }
    const pausedAt = job.enabled === false ? utc(job.paused_at) : null;
    if (pausedAt !== null) {
      messages.push({ id: `${botId}:paused`, author: "system", text: `定期実行は停止中です: ${job.paused_reason ?? ""}`, at: pausedAt, delivery: "sent" });
    }
    return messages.sort((a, b) => a.at.localeCompare(b.at));
  }

  async send(botId: string, text: string, key: string): Promise<void> {
    const dir = this.#dir(botId);
    const secret = /^API_SERVER_KEY=(.+)$/m.exec(readFileSync(join(dir, ".env"), "utf8"))?.[1];
    if (secret === undefined) throw new Error(`no API_SERVER_KEY for ${botId}`);
    const call = (path: string, body: object) =>
      post(`${apiUrl()}/p/${encodeURIComponent(botId.slice(PREFIX.length))}${path}`, secret, key, body);

    const latest = this.#read(
      dir,
      (db) =>
        db.prepare(`select s.id, s.source ${VISIBLE} order by m.timestamp desc, m.id desc limit 1`).get() as
          | { id: string; source: string }
          | undefined,
      undefined,
    );
    let session = latest?.id;
    if (latest === undefined) session = sessionId(await call("/api/sessions", {}));
    else if (latest.source === "cron") session = sessionId(await call(`/api/sessions/${latest.id}/fork`, {}));
    await call(`/api/sessions/${session}/chat`, { message: text });
  }
}

function apiUrl(): string {
  return process.env["REX_BOT_HERMES_API"] ?? "http://127.0.0.1:8642";
}

function sessionId(response: unknown): string {
  const id = (response as { session?: { id?: unknown } }).session?.id;
  if (typeof id !== "string") throw new Error("Hermes named no session");
  return id;
}

// Not fetch, which gives up on an answer after five minutes: a bot may work for longer than that.
function post(url: string, secret: string, key: string, body: object): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json", "Idempotency-Key": key },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (text += chunk));
        res.on("error", reject);
        res.on("end", () => {
          let json: { error?: { message?: string } } = {};
          try {
            json = JSON.parse(text) as typeof json;
          } catch {
          }
          const status = res.statusCode ?? 0;
          if (status >= 200 && status < 300 && !json.error) resolve(json);
          else reject(new Error(json.error?.message ?? `Hermes answered ${status}`));
        });
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}
