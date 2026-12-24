// Evidence 1: kill -9 at every boundary, and right after a decision commits.
// The approval survives, and the journal never holds two effects for one request id.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { CrashPoint } from "../src/crash.ts";
import type { InboxRequest } from "../src/types.ts";
import { harness } from "./helpers/harness.ts";
import { auditProblems } from "./helpers/invariants.ts";
import { makeRequest } from "./helpers/request.ts";

const DECIDE_THEN_DIE = fileURLToPath(new URL("./helpers/decide-then-die.ts", import.meta.url));

const POINTS: CrashPoint[] = ["after-claim", "before-effect", "after-effect", "before-commit"];

/** Where each crash leaves the request once `work` has run again. */
const SETTLES_AS: Record<CrashPoint, { state: InboxRequest["state"]; effects: number }> = {
  // The effect never ran, so the owner is asked again at the revision the target is at now.
  "after-claim": { state: "invalidated", effects: 0 },
  "before-effect": { state: "invalidated", effects: 0 },
  // The effect landed, so probing the target shows the work is done.
  "after-effect": { state: "done", effects: 1 },
  "before-commit": { state: "done", effects: 1 },
};

describe("a process killed mid-flight", () => {
  for (const point of POINTS) {
    it(`loses nothing when it dies at ${point}`, (t) => {
      const space = harness();
      space.add(makeRequest({ id: "r1" }));
      space.cli("decide", "r1", "approve");

      const killed = space.raw(["work"], { BOT_PAGE_CRASH_AT: point });
      assert.equal(killed.signal, "SIGKILL", `work should have been killed at ${point}`);

      const store = space.store();
      const afterCrash = store.get("r1");
      assert.notEqual(afterCrash?.state, "pending", "the approval was lost");
      assert.ok(["approved", "executing"].includes(afterCrash?.state ?? ""), `left in ${afterCrash?.state}`);

      for (let round = 0; round < 3; round++) space.cli("work");

      const settled = store.get("r1");
      const expected = SETTLES_AS[point];
      assert.equal(settled?.state, expected.state);
      assert.equal(space.executor().effects("r1").length, expected.effects);
      assert.ok(space.executor().effects().length <= 1, "more than one effect reached the journal");
      assert.deepEqual(auditProblems(store), []);

      if (expected.state === "invalidated") {
        const replacement = store.get(settled?.replacedBy ?? "");
        assert.equal(replacement?.state, "pending", "the owner was not asked again");
      }
      t.diagnostic(
        `${point}: ${settled?.state}, effects ${space.executor().effects("r1").length}, journal ${space.executor().journal().length} entries`,
      );
    });
  }

  it("keeps an approval that committed one instant before the kill", (t) => {
    const space = harness();
    space.add(makeRequest({ id: "r1" }));

    const died = spawnSync(process.execPath, [DECIDE_THEN_DIE, space.stateDir, "r1"], {
      encoding: "utf8",
      env: { ...process.env, ...space.env },
    });
    assert.equal(died.signal, "SIGKILL");

    const store = space.store();
    assert.equal(store.get("r1")?.state, "approved");

    space.cli("work");
    space.cli("work");
    assert.equal(store.get("r1")?.state, "done");
    assert.equal(space.executor().effects("r1").length, 1);
    assert.deepEqual(auditProblems(store), []);
    t.diagnostic(`decide committed, process killed, state ${store.get("r1")?.state}, effects 1`);
  });
});
