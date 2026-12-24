import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { OpenBotSource } from "../src/openbot.ts";
import type { Bot } from "../src/types.ts";
import { workspace } from "./helpers/cli.ts";
import { type FixtureBot, writeOpenBotDb } from "./helpers/openbot-fixture.ts";

const NOW = new Date("2026-12-24T06:00:00.000Z");

function source(bots: FixtureBot[], seen: Record<string, string> = {}): OpenBotSource {
  const space = workspace();
  after(space.cleanup);
  const path = writeOpenBotDb(space.openbotDir, bots);
  const opened = new OpenBotSource(path, (botId) => seen[botId] ?? null);
  after(() => opened.close());
  return opened;
}

function byId(bots: Bot[]): Map<string, Bot> {
  return new Map(bots.map((bot) => [bot.id, bot]));
}

const CHATTY: FixtureBot = {
  id: "chatty",
  name: "Chatty",
  preview: "second answer",
  readThrough: "m2",
  messages: [
    { id: "m1", author: "user", itemType: null, text: "hello", at: "2026-12-24T01:00:00.000Z" },
    { id: "m2", author: "assistant", itemType: "agentMessage", text: "first answer", at: "2026-12-24T02:00:00.000Z" },
    { id: "m3", author: "system", itemType: "memory-changes", text: "remembered a thing", at: "2026-12-24T03:00:00.000Z" },
    { id: "m4", author: "assistant", itemType: "agentMessage", text: "", at: "2026-12-24T04:00:00.000Z" },
    { id: "m5", author: "assistant", itemType: "agentMessage", text: "second answer", at: "2026-12-24T05:00:00.000Z" },
    { id: "m6", author: "system", itemType: "routine-run-event:succeeded:r:1", text: "run succeeded", at: "2026-12-24T05:30:00.000Z" },
  ],
};

describe("the OpenBot source", () => {
  it("does not call a bot overdue while its routine is paused", () => {
    const bots = byId(
      source([
        { id: "paused", name: "Paused", routines: [{ id: "r-paused", active: false, nextRunAt: "2026-12-20T00:00:00.000Z" }] },
      ]).bots(NOW),
    );
    assert.equal(bots.get("paused")?.activity, "idle");
    assert.equal(bots.get("paused")?.nextRunAt, null);
  });

  it("calls a bot overdue only once its next run is more than five minutes past", () => {
    const bots = byId(
      source([
        { id: "late", name: "Late", routines: [{ id: "r-late", nextRunAt: "2026-12-24T05:50:00.000Z" }] },
        { id: "soon", name: "Soon", routines: [{ id: "r-soon", nextRunAt: "2026-12-24T05:57:00.000Z" }] },
      ]).bots(NOW),
    );
    assert.equal(bots.get("late")?.activity, "overdue");
    assert.equal(bots.get("soon")?.activity, "idle");
  });

  it("calls a bot working while a turn or a run is live", () => {
    const bots = byId(
      source([
        { id: "turning", name: "Turning", activeTurn: true, routines: [{ id: "r-turning", nextRunAt: "2026-12-20T00:00:00.000Z" }] },
        { id: "running", name: "Running", routines: [{ id: "r-running", nextRunAt: "2026-12-25T00:00:00.000Z", running: true }] },
      ]).bots(NOW),
    );
    assert.equal(bots.get("turning")?.activity, "working");
    assert.equal(bots.get("running")?.activity, "working");
  });

  it("reads the last success from the event log when the runs table is pruned", () => {
    const bots = byId(
      source([
        { id: "pruned", name: "Pruned", routines: [{ id: "r-pruned", successAt: "2026-12-24T05:40:00.000Z", successVia: "events" }] },
        { id: "kept", name: "Kept", routines: [{ id: "r-kept", successAt: "2026-12-24T05:41:00.000Z", successVia: "runs" }] },
      ]).bots(NOW),
    );
    assert.equal(bots.get("pruned")?.lastSuccessAt, "2026-12-24T05:40:00.000Z");
    assert.equal(bots.get("kept")?.lastSuccessAt, "2026-12-24T05:41:00.000Z");
  });

  it("takes the earliest next run across a bot's active routines", () => {
    const bots = byId(
      source([
        {
          id: "many",
          name: "Many",
          routines: [
            { id: "r-a", nextRunAt: "2026-12-26T00:00:00.000Z" },
            { id: "r-b", nextRunAt: "2026-12-25T00:00:00.000Z" },
            { id: "r-c", active: false, nextRunAt: "2026-12-24T00:00:00.000Z" },
          ],
        },
      ]).bots(NOW),
    );
    assert.equal(bots.get("many")?.nextRunAt, "2026-12-25T00:00:00.000Z");
  });

  it("shows only what OpenBot shows as chat", () => {
    const messages = source([CHATTY]).thread("chatty", 50);
    assert.deepEqual(messages.map((m) => m.id), ["m1", "m2", "m5"]);
    assert.deepEqual(messages.map((m) => m.author), ["owner", "bot", "bot"]);
    assert.equal(messages.every((m) => m.delivery === "sent"), true);
  });

  it("returns the newest messages, oldest first", () => {
    const messages = source([CHATTY]).thread("chatty", 2);
    assert.deepEqual(messages.map((m) => m.id), ["m2", "m5"]);
  });

  it("counts bot messages past OpenBot's own read mark", () => {
    const bots = byId(source([CHATTY]).bots(NOW));
    assert.equal(bots.get("chatty")?.unread, 1);
  });

  it("counts nothing once our own seen mark is the later of the two", () => {
    const after = byId(source([CHATTY], { chatty: "2026-12-24T05:30:00.000Z" }).bots(NOW));
    assert.equal(after.get("chatty")?.unread, 0);
    const between = byId(source([CHATTY], { chatty: "2026-12-24T03:00:00.000Z" }).bots(NOW));
    assert.equal(between.get("chatty")?.unread, 1);
  });

  it("counts every bot message when nothing has been read", () => {
    const unmarked: FixtureBot = { ...CHATTY, readThrough: undefined };
    const bots = byId(source([unmarked]).bots(NOW));
    assert.equal(bots.get("chatty")?.unread, 2);
  });

  it("names the bot it cannot find", () => {
    assert.throws(() => source([CHATTY]).thread("ghost", 50), /no such bot: ghost/);
  });
});
