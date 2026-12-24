import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { FakeExecutor } from "../src/fake-executor.ts";
import type { Target } from "../src/types.ts";
import { workspace } from "./helpers/cli.ts";

const TARGET: Target = { kind: "pull_request", repo: "example/app", number: 12, revision: "rev-one" };

function executor(): FakeExecutor {
  const space = workspace();
  after(space.cleanup);
  return new FakeExecutor(space.stateDir);
}

describe("the fake executor", () => {
  it("treats a target it has never seen as open at the revision asked for", () => {
    assert.deepEqual(executor().probe(TARGET), { state: "open", revision: "rev-one" });
  });

  it("closes the target and journals one effect", () => {
    const fake = executor();
    fake.writeTarget(TARGET, { state: "open", revision: "rev-one" });
    assert.deepEqual(fake.run("r1", "merge", TARGET), { result: "done", note: "試験用の実行先のため、実際には何も変更していません" });
    assert.deepEqual(fake.probe(TARGET), { state: "done", revision: "rev-one" });
    assert.equal(fake.effects("r1").length, 1);
    assert.deepEqual(fake.journal().map((e) => e.phase), ["call", "effect"]);
  });

  it("refuses a revision the target has moved past", () => {
    const fake = executor();
    fake.writeTarget(TARGET, { state: "open", revision: "rev-two" });
    const result = fake.run("r1", "merge", TARGET);
    assert.equal(result.result, "changed");
    assert.match(result.note ?? "", /rev-two/);
    assert.equal(fake.effects("r1").length, 0);
    assert.deepEqual(fake.probe(TARGET), { state: "open", revision: "rev-two" });
  });

  it("adds no second effect for a key it has already run", () => {
    const fake = executor();
    fake.writeTarget(TARGET, { state: "open", revision: "rev-one" });
    fake.run("r1", "merge", TARGET);
    fake.writeTarget(TARGET, { state: "open", revision: "rev-one" });
    assert.deepEqual(fake.run("r1", "merge", TARGET), { result: "done", note: "already applied" });
    assert.equal(fake.effects("r1").length, 1);
    assert.deepEqual(fake.probe(TARGET), { state: "open", revision: "rev-one" });
  });

  it("reports the failure a target was told to produce", () => {
    const fake = executor();
    fake.writeTarget(TARGET, { state: "open", revision: "rev-one", fail: "the merge was blocked" });
    assert.deepEqual(fake.run("r1", "merge", TARGET), { result: "failed", note: "the merge was blocked" });
    assert.equal(fake.effects("r1").length, 0);
  });
});
