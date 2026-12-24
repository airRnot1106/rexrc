#!/usr/bin/env node

import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { CLEAR_ALL, type Report, reports, sequences } from "./activity.ts";
import { MergeExecutor } from "./merge-executor.ts";
import { FakeExecutor } from "./fake-executor.ts";
import { HermesSource, hermesHome, isHermes } from "./hermes.ts";
import { OpenBotSource } from "./openbot.ts";
import { toParts } from "./spec.ts";
import { Store } from "./store.ts";
import { type Executor, type InboxRequest, type Message, type RequestState, type Snapshot, type Source, type Thread } from "./types.ts";
import { work } from "./work.ts";

const THREAD_LIMIT = 50;
const POLL_MS = 1000;
const REREAD_MS = 30000;
const STATUS_LINE = "ボットの状態を Rex のアクティビティに送っています";
const TROUBLE_CHARS = 40;

const USAGE = [
  "rex-bot snapshot",
  "rex-bot thread BOT",
  "rex-bot seen BOT",
  "rex-bot decide ID approve|reject",
  "rex-bot answer ID TEXT",
  "rex-bot reply BOT TEXT",
  "rex-bot deliver BOT",
  "rex-bot work",
  "rex-bot add FILE|-",
  "rex-bot offer BOT FILE|-",
  "rex-bot activity",
].join("\n");

function stateDir(): string {
  return process.env["REX_BOT_STATE_DIR"] ?? join(homedir(), ".local", "state", "rex-bot");
}

function openbotPath(): string | null {
  return process.env["OPENBOT_DB"] ?? null;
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
  const openbot = openbotPath();
  if (openbot !== null) {
    let source: OpenBotSource | null = null;
    try {
      source = new OpenBotSource(openbot, (botId) => store.seenAt(botId));
      bots = source.bots(now);
      sources.push({ id: "openbot", ok: true, error: null });
    } catch (error) {
      sources.push({ id: "openbot", ok: false, error: reason(error) });
    } finally {
      source?.close();
    }
  }
  let hermes: HermesSource | null = null;
  const hermesWatch: string[] = [];
  if (existsSync(join(hermesHome(), "profiles"))) {
    try {
      hermes = new HermesSource(hermesHome(), (botId) => store.seenAt(botId));
      const sending = store.sendingBots(now);
      const own = hermes.bots(now).map((bot) => (sending.includes(bot.id) ? { ...bot, activity: "working" as const } : bot));
      bots = [...own, ...bots];
      hermesWatch.push(...hermes.watch());
      sources.push({ id: "hermes", ok: true, error: null });
    } catch (error) {
      sources.push({ id: "hermes", ok: false, error: reason(error) });
    }
  }
  // The store's own WAL is left out: reading makes and removes it, and what it held then moves inbox.db
  const openbotWatch = openbot === null ? [] : [openbot, `${openbot}-wal`];
  const watch = [...openbotWatch, join(stateDir(), "inbox.db"), ...hermesWatch];
  return { generatedAt: now.toISOString(), watch, sources, bots, requests: store.forSnapshot() };
}

function hermesThread(store: Store, botId: string): Thread {
  const said = new HermesSource(hermesHome(), (id) => store.seenAt(id)).thread(botId, THREAD_LIMIT);
  // Hermes writes a message down once it is delivered, which is before the answer is there
  const waiting = store
    .replies(botId)
    .filter((reply) => reply.delivery !== "sent" && !said.some((m) => m.author === "owner" && m.text === reply.text && m.at >= reply.at));
  const messages = [...said, ...waiting].sort((a, b) => a.at.localeCompare(b.at));
  return { botId, messages: messages.slice(-THREAD_LIMIT) };
}

function thread(store: Store, botId: string): Thread {
  if (isHermes(botId)) return hermesThread(store, botId);
  const openbot = openbotPath();
  if (openbot === null) throw new Error(`no such bot: ${botId}`);
  const source = new OpenBotSource(openbot, (id) => store.seenAt(id));
  try {
    const merged = [...source.thread(botId, THREAD_LIMIT), ...store.replies(botId)];
    merged.sort((a, b) => (a.at === b.at ? a.id.localeCompare(b.id) : a.at.localeCompare(b.at)));
    return { botId, messages: merged.slice(-THREAD_LIMIT) };
  } finally {
    source.close();
  }
}

function parseRequest(text: string, now: string): InboxRequest {
  const raw = JSON.parse(text) as Record<string, unknown>;
  if (typeof raw["id"] !== "string" || raw["id"] === "") throw new Error("a request needs an id");
  if (typeof raw["botId"] !== "string" || raw["botId"] === "") throw new Error("a request needs a botId");
  const kind = raw["kind"];
  if (kind !== "review" && kind !== "question") throw new Error('kind must be "review" or "question"');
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

function executor(): Executor {
  if (process.env["REX_BOT_EXECUTOR"] === "fake") return new FakeExecutor(stateDir());
  return new MergeExecutor(process.env["REX_BOT_MERGE_TOOL"] ?? join(hermesHome(), "rex-bot-merge"));
}

function deliverLater(botId: string): void {
  spawn(process.execPath, [process.argv[1] as string, "deliver", botId], { detached: true, stdio: "ignore" }).unref();
}

async function deliver(store: Store, botId: string): Promise<{ sent: string[]; failed: string[] }> {
  const hermes = new HermesSource(hermesHome(), (id) => store.seenAt(id));
  const out = { sent: [] as string[], failed: [] as string[] };
  for (;;) {
    const reply = store.claimReply(botId, new Date());
    if (reply === null) return out;
    try {
      await hermes.send(botId, reply.text, reply.id);
      store.settleReply(reply.id, "sent");
      out.sent.push(reply.id);
    } catch {
      store.settleReply(reply.id, "failed");
      out.failed.push(reply.id);
    }
  }
}

function readInput(path: string): string {
  return path === "-" ? readFileSync(0, "utf8") : readFileSync(path, "utf8");
}

function stamps(watch: readonly string[]): string {
  return watch.map((path) => String(statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? "")).join(":");
}

// Another writer waits for the store, so the loop holds it only while it reads
function take(now: Date): Snapshot {
  const store = new Store(stateDir());
  try {
    return snapshot(store, now);
  } finally {
    store.close();
  }
}

// The pane holds one row, so a long message is cut instead of wrapped
function short(text: string): string {
  return text.length > TROUBLE_CHARS ? `${text.slice(0, TROUBLE_CHARS)}…` : text;
}

function sourceError(taken: Snapshot): string | null {
  const broken = taken.sources.find((source) => !source.ok);
  return broken === undefined ? null : `${broken.id}: ${broken.error ?? "読めません"}`;
}

function focusInbox(): void {
  const rex = join(process.env["REX_BIN_DIR"] ?? "", "rex");
  const listed = spawnSync(rex, ["block", "ls", "--json"], { encoding: "utf8" });
  if (listed.status !== 0) return;
  const { blocks } = JSON.parse(listed.stdout) as { blocks?: { block_id: string; flavor: string }[] };
  const inbox = (blocks ?? []).find((block) => block.flavor === "dev.rex-bot.inbox");
  if (inbox !== undefined) spawnSync(rex, ["block", "focus", inbox.block_id]);
}

function quit(): never {
  process.stdout.write(`${CLEAR_ALL}\u001b[?1004l\u001b[?25h\n`);
  if (process.stdin.isTTY) process.stdin.setRawMode(false);
  process.exit(0);
}

function listen(): void {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, quit);
  const input = process.stdin;
  if (!input.isTTY) return;
  input.setRawMode(true);
  input.setEncoding("utf8");
  input.resume();
  input.on("data", (data: string) => {
    // Raw mode hands ctrl+C over as a byte instead of a signal
    if (data.includes("\u0003")) quit();
    if (data.includes("\u001b[I")) {
      try {
        focusInbox();
      } catch {
      }
    }
  });
}

async function activity(): Promise<never> {
  process.stdout.write(`\u001b[?25l\u001b[?1004h${CLEAR_ALL}`);
  listen();
  let live: Report[] = [];
  let watch: readonly string[] = [];
  let stamp = "";
  let read = 0;
  let failure: string | null = null;
  let trouble: string | null = null;
  let line = "";
  for (;;) {
    const fresh = stamps(watch);
    if (watch.length === 0 || failure !== null || fresh !== stamp || Date.now() - read >= REREAD_MS) {
      read = Date.now();
      stamp = fresh;
      try {
        const taken = take(new Date());
        watch = taken.watch;
        failure = null;
        trouble = sourceError(taken);
        // A bot whose source cannot be read is not a bot that waits for nothing, so its record stays
        if (trouble === null) {
          const next = reports(taken);
          const sent = sequences(live, next);
          if (sent.length > 0) process.stdout.write(sent.join(""));
          live = next;
        }
      } catch (error) {
        failure = reason(error);
        trouble = failure;
      }
      const text = trouble === null ? `\u001b[2m${STATUS_LINE}` : `\u001b[31m取得できません ${short(trouble)}`;
      if (text !== line) {
        process.stdout.write(`\r\u001b[2K${text}\u001b[0m`);
        line = text;
      }
    }
    await sleep(POLL_MS);
  }
}

async function run(argv: string[]): Promise<unknown> {
  const [command, ...rest] = argv;
  const now = new Date();
  const at = now.toISOString();
  const store = new Store(stateDir());
  try {
    switch (command) {
      case "snapshot":
        return snapshot(store, now);
      case "thread":
        {
        const { botId, messages } = thread(store, need(rest[0], "a bot id"));
        return { botId, messages: messages.map((message) => ({ ...message, parts: toParts(message.text) })) };
      }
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
        if (isHermes(botId)) deliverLater(botId);
        return { message };
      }
      case "deliver":
        return await deliver(store, need(rest[0], "a bot id"));
      case "work":
        store.waitingBots().filter(isHermes).forEach(deliverLater);
        return work(store, executor(), () => new Date());
      case "offer": {
        const botId = need(rest[0], "a bot id");
        const given = JSON.parse(readInput(need(rest[1], "a file, or - for stdin"))) as object[];
        const requests = given.map((request) => parseRequest(JSON.stringify({ ...request, botId }), at));
        return store.offer(botId, requests, at);
      }
      case "add": {
        const request = parseRequest(readInput(need(rest[0], "a file, or - for stdin")), at);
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

const argv = process.argv.slice(2);
try {
  if (argv[0] === "activity") await activity();
  else process.stdout.write(`${JSON.stringify(await run(argv))}\n`);
} catch (error) {
  process.stdout.write(`${JSON.stringify({ error: reason(error) })}\n`);
  process.exitCode = 1;
}
