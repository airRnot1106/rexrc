// Evidence 2: twenty processes decide the same request and then all try to do the work.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CLI } from "./helpers/cli.ts";
import { harness } from "./helpers/harness.ts";
import { describeOutcome, race, violations } from "./helpers/race.ts";
import { makeRequest } from "./helpers/request.ts";

describe("twenty processes racing for one request", () => {
  it("lets exactly one of them have the effect", async (t) => {
    const space = harness();
    space.add(makeRequest({ id: "r1" }));
    const outcome = await race(space, CLI, "r1");
    t.diagnostic(describeOutcome(outcome));
    assert.deepEqual(violations(outcome), []);
  });
});
