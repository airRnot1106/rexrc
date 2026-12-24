#!/usr/bin/env node
// One JSON document on stdout per run. A failure prints {"error": "..."} and exits nonzero,
// so the caller parses the same way either way.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { FakeExecutor } from "./fake-executor.ts";
import { OpenBotSource } from "./openbot.ts";
import { Store } from "./store.ts";
import { type InboxRequest, type Message, type RequestState, type Snapshot, type Source, type Thread } from "./types.ts";
import { work } from "./work.ts";

const THREAD_LIMIT = 50;

const USAGE = [
  "bot-page snapshot",
  "bot-page thread BOT",
  "bot-page seen BOT",
  "bot-page decide ID approve|reject",
  "bot-page answer ID TEXT",
  "bot-page reply BOT TEXT",
  "bot-page work",
  "bot-page add FILE|-",
].join("\n");

function stateDir(): string {
  return process.env["BOT_PAGE_STATE_DIR"] ?? join(homedir(), ".local", "state", "bot-page");
}

function openbotPath(): string {
  return process.env["OPENBOT_DB"] ?? join(homedir(), "Library", "Application Support", "OpenBot", "openbot.db");
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function need(value: string | undefined, what: string): string {
  if (value === undefined) throw new Error(`${what} is required\n${USAGE}`);
  return value;
}

function snapshot(store: Store, now: Date): Snapshot {
  const sources: Source[] = [];
  let bots: Snapshot["bots"] = [];
  let source: OpenBotSource | null = null;
  try {
    source = new OpenBotSource(openbotPath(), (botId) => store.seenAt(botId));
    bots = source.bots(now);
    sources.push({ id: "openbot", ok: true, error: null });
  } catch (error) {
    sources.push({ id: "openbot", ok: false, error: reason(error) });
  } finally {
    source?.close();
  }
  // The store's own WAL is left out: reading makes and removes it, and what it held then moves inbox.db
  const watch = [openbotPath(), `${openbotPath()}-wal`, join(stateDir(), "inbox.db")];
  return { generatedAt: now.toISOString(), watch, sources, bots, requests: store.forSnapshot() };
}

function thread(store: Store, botId: string): Thread {
  const source = new OpenBotSource(openbotPath(), (id) => store.seenAt(id));
  try {
    const merged = [...source.thread(botId, THREAD_LIMIT), ...store.replies(botId)];
    merged.sort((a, b) => (a.at === b.at ? a.id.localeCompare(b.id) : a.at.localeCompare(b.at)));
    return { botId, messages: merged.slice(-THREAD_LIMIT) };
  } finally {
    source.close();
  }
}

/** Parses what `add` was given. Everything the store needs gets a value here, not later. */
function parseRequest(text: string, now: string): InboxRequest {
  const raw = JSON.parse(text) as Record<string, unknown>;
  if (typeof raw["id"] !== "string" || raw["id"] === "") throw new Error("a request needs an id");
  if (typeof raw["botId"] !== "string" || raw["botId"] === "") throw new Error("a request needs a botId");
  const kind = raw["kind"];
  if (kind !== "review" && kind !== "question") throw new Error('kind must be "review" or "question"');
  // Only the owner moves a request on, so a bot cannot hand in one that is already approved
  if (raw["state"] !== undefined && raw["state"] !== "pending") throw new Error("a new request has to be pending");
  return {
    id: raw["id"],
    botId: raw["botId"],
    kind,
    title: typeof raw["title"] === "string" ? raw["title"] : "",
    fields: (raw["fields"] as InboxRequest["fields"] | undefined) ?? [],
    options: (raw["options"] as string[] | undefined) ?? [],
    action: (raw["action"] as string | null | undefined) ?? null,
    target: (raw["target"] as InboxRequest["target"] | undefined) ?? null,
    state: "pending",
    answer: null,
    note: null,
    replacedBy: null,
    createdAt: typeof raw["createdAt"] === "string" ? raw["createdAt"] : now,
    updatedAt: typeof raw["updatedAt"] === "string" ? raw["updatedAt"] : now,
  };
}

function decide(store: Store, id: string, decision: string, at: string): { request: InboxRequest } {
  if (decision !== "approve" && decision !== "reject") throw new Error('the decision must be "approve" or "reject"');
  const to: RequestState = decision === "approve" ? "approved" : "rejected";
  const request = store.get(id);
  if (request === null) throw new Error(`no such request: ${id}`);
  if (request.kind !== "review") throw new Error(`only a review takes a decision, and ${id} is a ${request.kind}`);
  // The same decision twice is the same outcome, so report where the request stands.
  if (request.state === to) return { request };
  const result = store.transition({ id, expected: request.state, to, actor: `decide/${decision}`, at });
  if (result.ok) return { request: result.request };
  if (result.request !== null && result.request.state === to) return { request: result.request };
  throw new Error(`cannot ${decision} a request that is ${result.request?.state ?? "gone"}`);
}

function answer(store: Store, id: string, text: string, at: string): { request: InboxRequest } {
  const request = store.get(id);
  if (request === null) throw new Error(`no such request: ${id}`);
  if (request.kind !== "question") throw new Error(`only a question takes an answer, and ${id} is a ${request.kind}`);
  if (request.state === "done") return { request };
  const result = store.transition({
    id,
    expected: request.state,
    to: "done",
    actor: "answer",
    at,
    patch: { answer: text },
  });
  if (result.ok) return { request: result.request };
  if (result.request !== null && result.request.state === "done") return { request: result.request };
  throw new Error(`cannot answer a request that is ${result.request?.state ?? "gone"}`);
}

function run(argv: string[]): unknown {
  const [command, ...rest] = argv;
  const now = new Date();
  const at = now.toISOString();
  const store = new Store(stateDir());
  try {
    switch (command) {
      case "snapshot":
        return snapshot(store, now);
      case "thread":
        return thread(store, need(rest[0], "a bot id"));
      case "seen": {
        const botId = need(rest[0], "a bot id");
        store.markSeen(botId, at);
        return { botId, seenAt: at };
      }
      case "decide":
        return decide(store, need(rest[0], "a request id"), need(rest[1], "a decision"), at);
      case "answer":
        return answer(store, need(rest[0], "a request id"), need(rest[1], "the answer text"), at);
      case "reply": {
        const botId = need(rest[0], "a bot id");
        const text = need(rest[1], "the reply text");
        const message: Message = store.addReply(randomUUID(), botId, text, at);
        return { message };
      }
      case "work":
        return work(store, new FakeExecutor(stateDir()), () => new Date());
      case "add": {
        const path = need(rest[0], "a file, or - for stdin");
        const text = path === "-" ? readFileSync(0, "utf8") : readFileSync(path, "utf8");
        const request = parseRequest(text, at);
        const inserted = store.insert(request);
        return { inserted, request: store.get(request.id) };
      }
      default:
        throw new Error(`unknown command: ${command ?? "(none)"}\n${USAGE}`);
    }
  } finally {
    store.close();
  }
}

try {
  process.stdout.write(`${JSON.stringify(run(process.argv.slice(2)))}\n`);
} catch (error) {
  process.stdout.write(`${JSON.stringify({ error: reason(error) })}\n`);
  process.exitCode = 1;
}
