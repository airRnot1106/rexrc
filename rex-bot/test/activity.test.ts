import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { reports, sequences } from "../src/activity.ts";
import type { Bot, InboxRequest, Snapshot } from "../src/types.ts";
import { makeRequest } from "./helpers/request.ts";

const AT = "2026-12-24T00:00:00.000Z";
const TITLE_BYTES = 192;
const END = "\u001b\\";

function makeBot(overrides: Partial<Bot> & { id: string }): Bot {
  return { name: "Card Bot", activity: "idle", lastSuccessAt: AT, nextRunAt: null, unread: 0, preview: "", ...overrides };
}

function makeSnapshot(bots: Bot[], requests: InboxRequest[] = []): Snapshot {
  return { generatedAt: AT, watch: [], sources: [{ id: "hermes", ok: true, error: null }], bots, requests };
}

function fields(sequence: string): Record<string, string> {
  const body = sequence.slice("\u001b]7501;".length, -END.length);
  return Object.fromEntries(body.split(":").map((field) => [field.slice(0, field.indexOf("=")), field.slice(field.indexOf("=") + 1)]));
}

const decode = (text: string | undefined) => Buffer.from(text ?? "", "base64").toString("utf8");

describe("what a bot reports to the activity view", () => {
  it("asks for approval while a review waits, even when a report is unread too", () => {
    const snapshot = makeSnapshot([makeBot({ id: "hermes:alpha", unread: 3 })], [makeRequest({ id: "r1", botId: "hermes:alpha", title: "Merge example/app#12?" })]);
    assert.deepEqual(reports(snapshot), [
      { state: "blocked", kind: "permission", id: "hermes.alpha", title: "Card Bot", msg: "Merge example/app#12?" },
    ]);
  });

  it("asks for an answer while a question waits", () => {
    const snapshot = makeSnapshot([makeBot({ id: "hermes:alpha" })], [makeRequest({ id: "q1", botId: "hermes:alpha", kind: "question", title: "which branch?" })]);
    assert.deepEqual(reports(snapshot), [{ state: "blocked", kind: "question", id: "hermes.alpha", title: "Card Bot", msg: "which branch?" }]);
  });

  it("asks about the oldest waiting review, not a later one", () => {
    const snapshot = makeSnapshot(
      [makeBot({ id: "hermes:alpha" })],
      [
        makeRequest({ id: "r2", botId: "hermes:alpha", title: "the newer one", createdAt: "2026-12-24T02:00:00.000Z" }),
        makeRequest({ id: "r1", botId: "hermes:alpha", title: "the older one", createdAt: "2026-12-24T01:00:00.000Z" }),
      ],
    );
    assert.deepEqual(reports(snapshot), [{ state: "blocked", kind: "permission", id: "hermes.alpha", title: "Card Bot", msg: "the older one" }]);
  });

  it("is at work while an approved review runs", () => {
    const snapshot = makeSnapshot([makeBot({ id: "hermes:alpha" })], [makeRequest({ id: "r1", botId: "hermes:alpha", state: "executing" })]);
    assert.deepEqual(reports(snapshot), [{ state: "working", id: "hermes.alpha", title: "Card Bot" }]);
  });

  it("calls for attention when the result of a merge stays unknown", () => {
    const snapshot = makeSnapshot([makeBot({ id: "hermes:alpha" })], [makeRequest({ id: "r1", botId: "hermes:alpha", state: "unknown" })]);
    assert.deepEqual(reports(snapshot), [{ state: "error", id: "hermes.alpha", title: "Card Bot", msg: "結果不明" }]);
  });

  it("calls for attention when a bot has missed its run", () => {
    assert.deepEqual(reports(makeSnapshot([makeBot({ id: "hermes:alpha", activity: "overdue" })])), [
      { state: "error", id: "hermes.alpha", title: "Card Bot", msg: "予定超過" },
    ]);
  });

  it("says a report is waiting to be read", () => {
    assert.deepEqual(reports(makeSnapshot([makeBot({ id: "hermes:alpha", unread: 2 })])), [
      { state: "done", id: "hermes.alpha", title: "Card Bot", msg: "新しい報告" },
    ]);
  });

  it("says nothing about a bot that waits for its next run with nothing unread", () => {
    assert.deepEqual(reports(makeSnapshot([makeBot({ id: "hermes:alpha" })])), []);
  });
});

describe("the sequences sent to the terminal", () => {
  it("name the state, the kind and the bot, and carry text as base64", () => {
    const snapshot = makeSnapshot([makeBot({ id: "hermes:alpha", name: "カードボット" })], [makeRequest({ id: "r1", botId: "hermes:alpha", title: "Merge?" })]);
    const [sequence = ""] = sequences([], reports(snapshot));
    const sent = fields(sequence);
    assert.equal(sent["state"], "blocked");
    assert.equal(sent["kind"], "permission");
    assert.equal(sent["id"], "hermes.alpha");
    assert.equal(sent["app"], "rex-bot");
    assert.equal(decode(sent["title"]), "カードボット");
    assert.equal(decode(sent["msg"]), "Merge?");
    assert.ok(sequence.endsWith(END));
  });

  it("send nothing while every bot stands where it stood", () => {
    const snapshot = makeSnapshot([makeBot({ id: "hermes:alpha", unread: 1 })], [makeRequest({ id: "r1", botId: "hermes:beta" })]);
    assert.deepEqual(sequences(reports(snapshot), reports(snapshot)), []);
  });

  it("take the bot off the list once its review is settled and nothing is unread", () => {
    const bots = [makeBot({ id: "hermes:alpha" })];
    const before = reports(makeSnapshot(bots, [makeRequest({ id: "r1", botId: "hermes:alpha" })]));
    const after = reports(makeSnapshot(bots, [makeRequest({ id: "r1", botId: "hermes:alpha", state: "done" })]));
    assert.deepEqual(after, []);
    assert.deepEqual(sequences(before, after), [`\u001b]7501;state=clear:id=hermes.alpha${END}`]);
  });

  it("hold no character that the protocol keeps for itself", () => {
    const botId = "hermes:a b/c;d";
    const snapshot = makeSnapshot([makeBot({ id: botId, name: "Card\nBot" })], [makeRequest({ id: "r1", botId, title: "merge\u0007 now" })]);
    const sent = fields(sequences([], reports(snapshot))[0] ?? "");
    assert.equal(sent["id"], "hermes.a.b.c.d");
    assert.equal(decode(sent["title"]), "Card Bot");
    assert.equal(decode(sent["msg"]), "merge  now");
  });

  it("cut a long name to whole characters that still fill the record", () => {
    const name = `x${"承".repeat(100)}`;
    const [report] = reports(makeSnapshot([makeBot({ id: "hermes:alpha", name, unread: 1 })]));
    const title = (report as { title: string }).title;
    assert.ok(name.startsWith(title));
    assert.ok(Buffer.byteLength(title, "utf8") <= TITLE_BYTES);
    assert.ok(Buffer.byteLength(name.slice(0, title.length + 1), "utf8") > TITLE_BYTES);
  });
});
