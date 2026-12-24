import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { InboxRequest } from "../src/types.ts";

const CLI = join(import.meta.dirname, "..", "src", "cli.ts");

function inbox() {
  const env = { ...process.env, REX_BOT_STATE_DIR: mkdtempSync(join(tmpdir(), "reask-")), OPENBOT_DB: "/nonexistent", REX_BOT_HERMES_HOME: "/nonexistent", REX_BOT_EXECUTOR: "fake" };
  const run = (args: string[], extra: Record<string, string> = {}, input = "") =>
    spawnSync(process.execPath, [CLI, ...args], { env: { ...env, ...extra }, input, encoding: "utf8" });
  const requests = (): InboxRequest[] =>
    JSON.parse(execFileSync(process.execPath, [CLI, "snapshot"], { env, encoding: "utf8" })).requests;
  return { run, requests };
}

const REVIEW = {
  id: "r1",
  botId: "b1",
  kind: "review",
  title: "merge?",
  action: "merge",
  target: { kind: "pull_request", repo: "example/app", number: 1, revision: "a".repeat(40) },
};

test("a request interrupted again and again keeps asking the owner", () => {
  const { run, requests } = inbox();
  run(["add", "-"], {}, JSON.stringify(REVIEW));
  for (let round = 1; round <= 3; round++) {
    const pending = requests().filter((r) => r.state === "pending");
    assert.equal(pending.length, 1, `round ${round}`);
    run(["decide", pending[0]!.id, "approve"]);
    run(["work"], { REX_BOT_CRASH_AT: "after-claim" });
    run(["work"]);
  }
  assert.equal(requests().filter((r) => r.state === "pending").length, 1);
});

test("a bot cannot add a request that is already approved", () => {
  const { run, requests } = inbox();
  assert.notEqual(run(["add", "-"], {}, JSON.stringify({ ...REVIEW, state: "approved" })).status, 0);
  assert.deepEqual(requests(), []);
});

test("a question cannot be approved", () => {
  const { run, requests } = inbox();
  run(["add", "-"], {}, JSON.stringify({ id: "q1", botId: "b1", kind: "question", title: "which?" }));
  assert.notEqual(run(["decide", "q1", "approve"]).status, 0);
  assert.equal(requests()[0]?.state, "pending");
});
