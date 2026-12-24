import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";
import { MergeExecutor } from "../src/merge-executor.ts";
import { HermesSource } from "../src/hermes.ts";
import type { Snapshot, Thread } from "../src/types.ts";
import { workspace } from "./helpers/cli.ts";
import { harness } from "./helpers/harness.ts";
import { makeRequest } from "./helpers/request.ts";

const RUN_AT = Date.parse("2026-12-24T00:10:00Z") / 1000;

function writeHome(home: string, job: object = {}): DatabaseSync {
  const dir = join(home, "profiles", "checker");
  mkdirSync(join(dir, "cron"), { recursive: true });
  writeFileSync(join(dir, ".env"), "API_SERVER_ENABLED=true\nAPI_SERVER_KEY=secret\n");
  const scheduled = { name: "Checker", enabled: true, next_run_at: "2026-12-25T09:10:00+09:00", last_run_at: "2026-12-24T09:10:30+09:00", last_status: "ok" };
  writeFileSync(join(dir, "cron", "jobs.json"), JSON.stringify({ jobs: [{ ...scheduled, ...job }] }));
  const db = new DatabaseSync(join(dir, "state.db"));
  db.exec(`create table sessions (id text primary key, source text, started_at real, ended_at real);
    create table messages (id integer primary key, session_id text, role text, content text, tool_calls text, timestamp real);`);
  session(db, "run", "cron", RUN_AT, [
    ["user", "instructions"],
    ["assistant", "let me look", '[{"id":"call"}]'],
    ["tool", "output"],
    ["assistant", "one PR stopped"],
  ]);
  return db;
}

function session(db: DatabaseSync, id: string, source: string, at: number, messages: [string, string, string?][], end: number | null = at + 9): void {
  db.prepare("insert into sessions values (?, ?, ?, ?)").run(id, source, at, end);
  messages.forEach(([role, text, calls], i) => {
    db.prepare("insert into messages (session_id, role, content, tool_calls, timestamp) values (?, ?, ?, ?, ?)").run(id, role, text, calls ?? null, at + i + 1);
  });
}

function source(job: object = {}, seen: string | null = null): { hermes: HermesSource; db: DatabaseSync } {
  const space = workspace();
  after(space.cleanup);
  const db = writeHome(space.root, job);
  after(() => db.close());
  return { hermes: new HermesSource(space.root, () => seen), db };
}

const said = (hermes: HermesSource) => hermes.thread("hermes:checker", 50).map((m) => [m.author, m.text]);

async function api(status = 200, wait = 0): Promise<{ url: string; calls: [string, unknown][] }> {
  const calls: [string, unknown][] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      assert.equal(req.headers.authorization, "Bearer secret");
      calls.push([req.url ?? "", JSON.parse(body)]);
      setTimeout(() => {
        res.statusCode = status;
        res.end(JSON.stringify(status === 200 ? { session: { id: "forked" } } : { error: { message: "no" } }));
      }, req.url?.endsWith("/chat") ? wait : 0);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  after(() => server.close());
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls };
}

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !done(); i++) await new Promise((next) => setTimeout(next, 50));
  assert.ok(done(), "timed out");
}

describe("the Hermes source", () => {
  it("shows a scheduled run as its report alone", () => {
    assert.deepEqual(said(source().hermes), [["bot", "one PR stopped"]]);
  });

  it("shows a reply once, although a fork copies what came before it", () => {
    const { hermes, db } = source();
    session(db, "fork", "api_server", RUN_AT + 100, [["user", "why?"], ["assistant", "a conflict"]]);
    db.prepare("insert into messages (session_id, role, content, timestamp) values ('fork', 'assistant', 'one PR stopped', ?)").run(RUN_AT + 4);
    assert.deepEqual(said(hermes), [["bot", "one PR stopped"], ["owner", "why?"], ["bot", "a conflict"]]);
  });

  it("leaves out runs with nothing to report", () => {
    const { hermes, db } = source();
    session(db, "quiet", "cron", RUN_AT + 100, [["assistant", "[SILENT]"]]);
    assert.deepEqual(said(hermes), [["bot", "one PR stopped"]]);
  });

  it("tells a run that failed and a job that is paused", () => {
    assert.match(source({ last_status: "error", last_error: "no login" }).hermes.thread("hermes:checker", 50).at(-1)?.text ?? "", /no login/);
    const { hermes } = source({ enabled: false, paused_at: "2026-12-24T10:00:00+09:00", paused_reason: "later" });
    assert.match(hermes.thread("hermes:checker", 50).at(-1)?.text ?? "", /later/);
    assert.equal(hermes.bots(new Date())[0]?.nextRunAt, null);
  });

  it("counts what the bot said since it was last looked at", () => {
    const now = new Date("2026-12-24T01:00:00Z");
    assert.equal(source().hermes.bots(now)[0]?.unread, 1);
    assert.equal(source({}, "2026-12-24T00:30:00.000Z").hermes.bots(now)[0]?.unread, 0);
  });

  it("calls a bot working during a run", () => {
    const { hermes, db } = source();
    session(db, "live", "cron", RUN_AT + 60, [], null);
    assert.equal(hermes.bots(new Date((RUN_AT + 90) * 1000))[0]?.activity, "working");
  });

  it("refuses a bot id that leads out of the profiles", () => {
    assert.throws(() => source().hermes.thread("hermes:../../etc", 50), /no such bot/);
  });
});

describe("a reply to a Hermes bot", () => {
  function world(url: string) {
    const space = harness([]);
    const home = space.env["REX_BOT_HERMES_HOME"] as string;
    after(() => db.close());
    const db = writeHome(home);
    space.env["REX_BOT_HERMES_API"] = url;
    const cli = (...args: string[]) => space.raw(args, { REX_BOT_HERMES_API: url }).json;
    const replies = () => (cli("thread", "hermes:checker") as unknown as Thread).messages.filter((m) => m.author === "owner").map((m) => m.delivery);
    return { space, db, cli, replies };
  }

  it("goes into a fork of the last run, without holding up the pane", async () => {
    const hermes = await api(200, 1500);
    const { cli, replies } = world(hermes.url);
    cli("reply", "hermes:checker", "why?");
    await until(() => hermes.calls.length === 2);
    assert.deepEqual(replies(), ["sending"]);
    const bots = (cli("snapshot") as unknown as Snapshot).bots;
    assert.equal(bots[0]?.activity, "working");
    await new Promise((next) => setTimeout(next, 2500));
    assert.deepEqual(replies(), []);
    assert.deepEqual(hermes.calls, [
      ["/p/checker/api/sessions/run/fork", {}],
      ["/p/checker/api/sessions/forked/chat", { message: "why?" }],
    ]);
  });

  it("goes on in a conversation that was already forked", async () => {
    const hermes = await api();
    const { cli, db } = world(hermes.url);
    session(db, "fork", "api_server", RUN_AT + 100, [["user", "why?"], ["assistant", "a conflict"]]);
    cli("reply", "hermes:checker", "thanks");
    await until(() => hermes.calls.length === 1);
    assert.equal(hermes.calls[0]?.[0], "/p/checker/api/sessions/fork/chat");
  });

  it("is marked as failed and not sent again when Hermes refuses it", async () => {
    const hermes = await api(500);
    const { cli, replies } = world(hermes.url);
    cli("reply", "hermes:checker", "why?");
    await until(() => hermes.calls.length === 1);
    await new Promise((next) => setTimeout(next, 500));
    assert.deepEqual(replies(), ["failed"]);
    cli("work");
    await new Promise((next) => setTimeout(next, 500));
    assert.equal(hermes.calls.length, 1);
  });

  it("is taken by one sender at a time, in order", () => {
    const store = harness([]).store();
    const now = new Date();
    store.addReply("a", "hermes:checker", "first", now.toISOString());
    store.addReply("b", "hermes:checker", "second", new Date(now.getTime() + 1).toISOString());
    assert.equal(store.claimReply("hermes:checker", now)?.id, "a");
    assert.equal(store.claimReply("hermes:checker", now), null);
    store.settleReply("a", "sent");
    assert.equal(store.claimReply("hermes:checker", now)?.id, "b");
  });
});

describe("what a bot offers for approval", () => {
  it("adds new requests, withdraws stale ones, and does not ask again about a rejected one", () => {
    const store = harness([]).store();
    const at = "2026-12-24T00:00:00.000Z";
    const [a, b, c] = ["a", "b", "c"].map((id) => makeRequest({ id, botId: "keeper" })) as [ReturnType<typeof makeRequest>, ReturnType<typeof makeRequest>, ReturnType<typeof makeRequest>];
    store.insert(makeRequest({ id: "other", botId: "someone else" }));
    assert.deepEqual(store.offer("keeper", [a, b], at), { added: ["a", "b"], withdrawn: [] });
    store.transition({ id: "b", expected: "pending", to: "rejected", actor: "test", at });
    assert.deepEqual(store.offer("keeper", [b, c], at), { added: ["c"], withdrawn: ["a"] });
    assert.deepEqual(store.all().map((r) => [r.id, r.state]).sort(), [["a", "invalidated"], ["b", "rejected"], ["c", "pending"], ["other", "pending"]]);
  });
});

describe("the merge executor", () => {
  function executor(printed: object): MergeExecutor {
    const space = workspace();
    after(space.cleanup);
    mkdirSync(space.root, { recursive: true });
    const tool = join(space.root, "tool");
    writeFileSync(tool, `#!/bin/sh\ncat <<'X'\n${JSON.stringify(printed)}\nX\n`);
    chmodSync(tool, 0o755);
    return new MergeExecutor(tool);
  }
  const target = { kind: "pull_request" as const, repo: "o/r", number: 1, revision: "abc" };

  it("reports a merge, a PR that moved, and a refusal", () => {
    assert.equal(executor({ merged: true }).run("k", "merge", target).result, "done");
    assert.equal(executor({ merged: false, refused: ["PR changed after the approval"] }).run("k", "merge", target).result, "changed");
    assert.deepEqual(executor({ merged: false, refused: ["conflict"] }).run("k", "merge", target), { result: "failed", note: "conflict" });
  });

  it("does nothing but merge", () => {
    assert.equal(executor({ merged: true }).run("k", "close", target).result, "failed");
  });

  it("reads where a PR stands", () => {
    assert.deepEqual(executor({ state: "MERGED", head: "abc" }).probe(target), { state: "done", revision: "abc" });
    assert.throws(() => executor({ errors: ["offline"] }).probe(target), /offline/);
  });
});
