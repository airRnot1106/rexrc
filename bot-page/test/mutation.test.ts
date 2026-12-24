// Evidence 4: take the compare-and-set out of the claim and the concurrency check has to fail.
// The mutation lands in a copy of src, so the real source is never edited.

import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { CLI, SRC, workspace } from "./helpers/cli.ts";
import { harness } from "./helpers/harness.ts";
import { describeOutcome, race, violations } from "./helpers/race.ts";
import { makeRequest } from "./helpers/request.ts";

const GUARD = "where id = ? and state = ?";
// Keeps the bound parameter, drops the comparison, so only the compare-and-set is gone.
const WITHOUT_GUARD = "where id = ? and (? is not null)";

function mutantCli(): string {
  const space = workspace();
  const src = join(space.root, "src");
  cpSync(SRC, src, { recursive: true });
  const path = join(src, "store.ts");
  const original = readFileSync(path, "utf8");
  assert.equal(original.split(GUARD).length - 1, 1, `the claim no longer contains "${GUARD}"`);
  writeFileSync(path, original.replace(GUARD, WITHOUT_GUARD));
  return join(src, "cli.ts");
}

describe("the claim's compare-and-set", () => {
  it("is what keeps two processes from claiming the same request", async (t) => {
    const mutated = mutantCli();

    const broken = harness();
    broken.add(makeRequest({ id: "r1" }));
    const withoutGuard = await race(broken, mutated, "r1");
    t.diagnostic(`without the compare-and-set: ${describeOutcome(withoutGuard)}`);

    const whole = harness();
    whole.add(makeRequest({ id: "r1" }));
    const withGuard = await race(whole, CLI, "r1");
    t.diagnostic(`with the compare-and-set: ${describeOutcome(withGuard)}`);

    const found = violations(withoutGuard);
    t.diagnostic(`what breaks without it: ${found.join("; ")}`);
    assert.notDeepEqual(found, [], "the concurrency check passed without the compare-and-set");
    assert.deepEqual(violations(withGuard), []);
  });
});
