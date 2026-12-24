import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { InboxRequest, Message, Snapshot, Thread } from "../src/types.ts";
import { CLI } from "./helpers/cli.ts";
import { harness } from "./helpers/harness.ts";
import type { FixtureBot } from "./helpers/openbot-fixture.ts";
import { makeRequest } from "./helpers/request.ts";

const BOT: FixtureBot = {
  id: "bot-1",
  name: "Dependabot keeper",
  preview: "one pull request is ready",
  messages: [
    { id: "m1", author: "assistant", itemType: "agentMessage", text: "one pull request is ready", at: "2026-12-24T02:00:00.000Z" },
  ],
};

describe("the rex-bot CLI", () => {
  it("reports the source it read and the requests it holds", () => {
    const space = harness([BOT]);
    space.add(makeRequest({ id: "r1" }));
    const snapshot = space.cli("snapshot") as unknown as Snapshot;
    assert.deepEqual(snapshot.sources, [{ id: "openbot", ok: true, error: null }]);
    assert.deepEqual(snapshot.bots.map((bot) => bot.name), ["Dependabot keeper"]);
    assert.deepEqual(snapshot.requests.map((request) => request.id), ["r1"]);
    assert.ok(Date.parse(snapshot.generatedAt) > 0);
  });

  it("still returns stored requests when the source is gone", () => {
    const space = harness([BOT]);
    space.add(makeRequest({ id: "r1" }));
    const run = space.raw(["snapshot"], { OPENBOT_DB: "/nowhere/openbot.db" });
    assert.equal(run.status, 0);
    const snapshot = run.json as unknown as Snapshot;
    assert.equal(snapshot.sources[0]?.ok, false);
    assert.match(snapshot.sources[0]?.error ?? "", /.+/);
    assert.deepEqual(snapshot.bots, []);
    assert.deepEqual(snapshot.requests.map((request) => request.id), ["r1"]);
  });

  it("marks the source down when the schema is not the one it knows", () => {
    const space = harness([BOT]);
    spawnSync("sqlite3", [space.dbPath, "drop table projection_routine_triggers;"]);
    const snapshot = space.cli("snapshot") as unknown as Snapshot;
    assert.equal(snapshot.sources[0]?.ok, false);
    assert.match(snapshot.sources[0]?.error ?? "", /projection_routine_triggers/);
  });

  it("merges queued replies into the thread in time order", () => {
    const space = harness([BOT]);
    const reply = space.cli("reply", "bot-1", "go ahead")["message"] as Message;
    assert.equal(reply.delivery, "queued");
    const thread = space.cli("thread", "bot-1") as unknown as Thread;
    assert.deepEqual(thread.messages.map((message) => [message.author, message.delivery]), [
      ["bot", "sent"],
      ["owner", "queued"],
    ]);
  });

  it("marks a bot read in our store and leaves OpenBot's untouched", () => {
    const space = harness([BOT]);
    const before = readFileSync(space.dbPath);
    const result = space.cli("seen", "bot-1");
    assert.equal(result["botId"], "bot-1");
    assert.equal(space.store().seenAt("bot-1"), result["seenAt"]);
    assert.deepEqual(readFileSync(space.dbPath), before);
  });

  it("reports where a request stands when the same decision arrives twice", () => {
    const space = harness([BOT]);
    space.add(makeRequest({ id: "r1" }));
    const first = space.cli("decide", "r1", "approve")["request"] as InboxRequest;
    const second = space.cli("decide", "r1", "approve")["request"] as InboxRequest;
    assert.equal(first.state, "approved");
    assert.deepEqual(second, first);
  });

  it("names the state that blocks a decision", () => {
    const space = harness([BOT]);
    space.add(makeRequest({ id: "r1" }));
    space.cli("decide", "r1", "reject");
    const run = space.raw(["decide", "r1", "approve"]);
    assert.equal(run.status, 1);
    assert.match(String(run.json["error"]), /rejected/);
  });

  it("finishes a question with the answer the owner wrote", () => {
    const space = harness([BOT]);
    space.add(makeRequest({ id: "q1", kind: "question", action: null, target: null, options: ["yes", "no"] }));
    const request = space.cli("answer", "q1", "yes, go on")["request"] as InboxRequest;
    assert.equal(request.state, "done");
    assert.equal(request.answer, "yes, go on");
    assert.deepEqual(space.cli("answer", "q1", "something else")["request"], request);
  });

  it("refuses to answer a review", () => {
    const space = harness([BOT]);
    space.add(makeRequest({ id: "r1" }));
    const run = space.raw(["answer", "r1", "yes"]);
    assert.equal(run.status, 1);
    assert.match(String(run.json["error"]), /only a question takes an answer/);
  });

  it("reads a request from stdin and ignores a repeat", () => {
    const space = harness([BOT]);
    const request = makeRequest({ id: "r1" });
    const first = spawnSync(process.execPath, [CLI, "add", "-"], {
      encoding: "utf8",
      env: { ...process.env, ...space.env },
      input: JSON.stringify(request),
    });
    assert.equal(first.status, 0);
    assert.equal((JSON.parse(first.stdout) as { inserted: boolean }).inserted, true);
    const second = spawnSync(process.execPath, [CLI, "add", "-"], {
      encoding: "utf8",
      env: { ...process.env, ...space.env },
      input: JSON.stringify({ ...request, title: "a different title" }),
    });
    assert.equal((JSON.parse(second.stdout) as { inserted: boolean }).inserted, false);
    const snapshot = space.cli("snapshot") as unknown as Snapshot;
    assert.equal(snapshot.requests[0]?.title, request.title);
  });

  it("rejects a request with no id", () => {
    const space = harness([BOT]);
    const run = spawnSync(process.execPath, [CLI, "add", "-"], {
      encoding: "utf8",
      env: { ...process.env, ...space.env },
      input: JSON.stringify({ botId: "bot-1", kind: "review" }),
    });
    assert.equal(run.status, 1);
    assert.match(String((JSON.parse(run.stdout) as { error: string }).error), /needs an id/);
  });

  it("executes an approved request once and then has nothing left to do", () => {
    const space = harness([BOT]);
    space.add(makeRequest({ id: "r1" }));
    space.cli("decide", "r1", "approve");
    assert.deepEqual(space.cli("work")["executed"], [{ id: "r1", result: "done", state: "done" }]);
    assert.deepEqual(space.cli("work")["executed"], []);
    assert.equal(space.executor().effects("r1").length, 1);
  });

  it("replaces a request whose target moved with a fresh one at the new revision", () => {
    const space = harness([BOT]);
    space.add(makeRequest({ id: "r1" }));
    space.executor().writeTarget(
      { kind: "pull_request", repo: "example/app", number: 12, revision: "rev-two" },
      { state: "open", revision: "rev-two" },
    );
    space.cli("decide", "r1", "approve");
    assert.deepEqual(space.cli("work")["executed"], [{ id: "r1", result: "changed", state: "invalidated" }]);
    const requests = (space.cli("snapshot") as unknown as Snapshot).requests;
    const replacement = requests.find((request) => request.id !== "r1");
    assert.equal(requests.find((request) => request.id === "r1")?.replacedBy, replacement?.id);
    assert.equal(replacement?.state, "pending");
    assert.equal(replacement?.target?.revision, "rev-two");
    assert.equal(space.executor().effects().length, 0);
  });

  it("explains itself when the command is not one it has", () => {
    const space = harness([BOT]);
    const run = space.raw(["nonsense"]);
    assert.equal(run.status, 1);
    assert.match(String(run.json["error"]), /unknown command: nonsense/);
  });
});

it("fails an approved merge when the merge tool is missing, and never says that it is done", () => {
  const space = harness([BOT]);
  space.add(makeRequest({ id: "r1" }));
  space.cli("decide", "r1", "approve");
  space.raw(["work"], { REX_BOT_EXECUTOR: "", REX_BOT_MERGE_TOOL: "/nowhere/tool" });
  const { requests } = space.cli("snapshot") as unknown as Snapshot;
  assert.notEqual(requests.find((request) => request.id === "r1")?.state ?? "gone", "done");
});
