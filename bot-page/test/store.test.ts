import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { Store } from "../src/store.ts";
import { transitions } from "../src/types.ts";
import { workspace } from "./helpers/cli.ts";
import { makeRequest } from "./helpers/request.ts";

const AT = "2026-12-24T01:00:00.000Z";

function store(): Store {
  const space = workspace();
  after(space.cleanup);
  return new Store(space.stateDir);
}

describe("the store", () => {
  it("treats the request id as the idempotency key", () => {
    const db = store();
    assert.equal(db.insert(makeRequest({ id: "r1" })), true);
    assert.equal(db.insert(makeRequest({ id: "r1", title: "a different title" })), false);
    assert.equal(db.get("r1")?.title, "merge this pull request?");
    assert.equal(db.audit("r1").length, 1);
  });

  it("refuses a transition the table does not list", () => {
    const db = store();
    db.insert(makeRequest({ id: "r1" }));
    const result = db.transition({ id: "r1", expected: "pending", to: "executing", actor: "test", at: AT });
    assert.equal(result.ok, false);
    assert.equal(result.ok === false ? result.reason : "", "illegal");
    assert.equal(db.get("r1")?.state, "pending");
    assert.equal(db.audit("r1").length, 1);
  });

  it("refuses a transition whose expected state is stale", () => {
    const db = store();
    db.insert(makeRequest({ id: "r1" }));
    db.transition({ id: "r1", expected: "pending", to: "approved", actor: "test", at: AT });
    const result = db.transition({ id: "r1", expected: "pending", to: "rejected", actor: "test", at: AT });
    assert.equal(result.ok, false);
    assert.equal(result.ok === false ? result.reason : "", "conflict");
    assert.equal(result.request?.state, "approved");
  });

  it("reports a missing request instead of inventing one", () => {
    const db = store();
    const result = db.transition({ id: "nope", expected: "pending", to: "approved", actor: "test", at: AT });
    assert.equal(result.ok, false);
    assert.equal(result.ok === false ? result.reason : "", "missing");
  });

  it("lands an invalidation and its replacement in one step", () => {
    const db = store();
    db.insert(makeRequest({ id: "r1" }));
    const next = makeRequest({ id: "r1~at-rev-two", target: { kind: "pull_request", repo: "example/app", number: 12, revision: "rev-two" } });
    const result = db.transition({
      id: "r1",
      expected: "pending",
      to: "invalidated",
      actor: "test",
      at: AT,
      patch: { note: "the target changed", replacedBy: next.id },
      alsoInsert: next,
    });
    assert.equal(result.ok, true);
    assert.equal(db.get("r1")?.replacedBy, "r1~at-rev-two");
    assert.equal(db.get("r1~at-rev-two")?.state, "pending");
  });

  it("records every state change in the audit log", () => {
    const db = store();
    db.insert(makeRequest({ id: "r1" }));
    db.transition({ id: "r1", expected: "pending", to: "approved", actor: "decide/approve", at: AT });
    db.transition({ id: "r1", expected: "approved", to: "executing", actor: "work/claim", at: AT });
    const log = db.audit("r1");
    assert.deepEqual(
      log.map((row) => [row.from, row.to]),
      [[null, "pending"], ["pending", "approved"], ["approved", "executing"]],
    );
    for (const row of log) {
      if (row.from !== null) assert.ok(transitions[row.from].includes(row.to), `${row.from} -> ${row.to}`);
    }
  });

  it("shows every live request and only a tail of the settled ones", () => {
    const db = store();
    for (let n = 0; n < 15; n++) {
      const id = `settled-${String(n).padStart(2, "0")}`;
      db.insert(makeRequest({ id }));
      db.transition({ id, expected: "pending", to: "rejected", actor: "test", at: `2026-12-24T02:00:${String(n).padStart(2, "0")}.000Z` });
    }
    db.insert(makeRequest({ id: "live-1" }));
    db.insert(makeRequest({ id: "live-2" }));
    db.transition({ id: "live-2", expected: "pending", to: "approved", actor: "test", at: AT });
    const shown = db.forSnapshot();
    assert.deepEqual(shown.filter((r) => r.state === "pending" || r.state === "approved").map((r) => r.id), ["live-1", "live-2"]);
    const settled = shown.filter((r) => r.state === "rejected");
    assert.equal(settled.length, 10);
    assert.equal(settled[0]?.id, "settled-05");
  });

  it("keeps a read mark per bot and queues replies for delivery later", () => {
    const db = store();
    assert.equal(db.seenAt("bot-1"), null);
    db.markSeen("bot-1", AT);
    db.markSeen("bot-1", "2026-12-24T03:00:00.000Z");
    assert.equal(db.seenAt("bot-1"), "2026-12-24T03:00:00.000Z");
    db.addReply("m1", "bot-1", "go ahead", AT);
    assert.deepEqual(db.replies("bot-1"), [{ id: "m1", author: "owner", text: "go ahead", at: AT, delivery: "queued" }]);
    assert.deepEqual(db.replies("bot-2"), []);
  });
});
