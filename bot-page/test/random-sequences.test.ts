// Evidence 3: seeded sequences of commands, crashes included, checked against the audit log
// rather than against the function that writes it.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { CrashPoint } from "../src/crash.ts";
import type { Target } from "../src/types.ts";
import { type Harness, harness } from "./helpers/harness.ts";
import { auditProblems } from "./helpers/invariants.ts";
import { type Random, seeded } from "./helpers/random.ts";
import { makeRequest } from "./helpers/request.ts";

const SEEDS = [1, 7, 42, 1234];
const STEPS = 16;
const CRASH_POINTS: CrashPoint[] = ["after-claim", "before-effect", "after-effect", "before-commit"];
const REVISIONS = ["rev-one", "rev-two", "rev-three"];

function targetAt(revision: string): Target {
  return { kind: "pull_request", repo: "example/app", number: 12, revision };
}

type Step = { what: string; status: number | null; signal: NodeJS.Signals | null };

function play(space: Harness, random: Random, steps: number): Step[] {
  const log: Step[] = [];
  const ids: string[] = [];
  const note = (what: string, run: { status: number | null; signal: NodeJS.Signals | null }) => {
    log.push({ what, status: run.status, signal: run.signal });
  };
  for (let step = 0; step < steps; step++) {
    const choice = random.below(10);
    const known = ids.length === 0 ? null : random.pick(ids);
    if (choice < 3 || known === null) {
      const id = `r${step}`;
      const kind = random.next() < 0.3 ? "question" : "review";
      const request = makeRequest({
        id,
        kind,
        action: kind === "question" ? null : "merge",
        target: kind === "question" ? null : targetAt(random.pick(REVISIONS)),
      });
      const path = join(space.stateDir, "..", `${id}.json`);
      writeFileSync(path, JSON.stringify(request));
      ids.push(id);
      note(`add ${id} (${kind})`, space.raw(["add", path]));
      continue;
    }
    if (choice < 5) {
      const decision = random.next() < 0.7 ? "approve" : "reject";
      note(`decide ${known} ${decision}`, space.raw(["decide", known, decision]));
      continue;
    }
    if (choice < 6) {
      note(`answer ${known}`, space.raw(["answer", known, "the answer"]));
      continue;
    }
    if (choice < 7) {
      const revision = random.pick(REVISIONS);
      space.executor().writeTarget(targetAt(revision), { state: "open", revision });
      log.push({ what: `target moves to ${revision}`, status: 0, signal: null });
      continue;
    }
    if (choice < 8) {
      const point = random.pick(CRASH_POINTS);
      note(`work, killed at ${point}`, space.raw(["work"], { BOT_PAGE_CRASH_AT: point }));
      continue;
    }
    note("work", space.raw(["work"]));
  }
  // Drain whatever the sequence left behind.
  note("work", space.raw(["work"]));
  note("work", space.raw(["work"]));
  return log;
}

describe("random command sequences", () => {
  for (const seed of SEEDS) {
    it(`never leave the transition table, from seed ${seed}`, (t) => {
      const space = harness();
      const log = play(space, seeded(seed), STEPS);
      const store = space.store();
      const problems = auditProblems(store);
      const states = store.all().map((request) => `${request.id}=${request.state}`);
      t.diagnostic(`seed ${seed}: ${log.length} steps, ${store.audit().length} transitions, ${states.join(" ")}`);
      assert.deepEqual(
        problems,
        [],
        `seed ${seed} broke the table\n${log.map((s) => `  ${s.what} -> ${s.signal ?? s.status}`).join("\n")}`,
      );
      assert.ok(store.audit().length > 0, "the sequence changed nothing at all");
    });
  }
});
