// Evidence 4: take the compare-and-set out of the claim and watch the guarantees go with it.
// The mutation lands in a copy of src, so the real source is never edited.
//
// Two processes reaching the claim within the same few microseconds is a matter of timing, so
// the assertion here is a two-connection race that is arranged, not hoped for: both connections
// look for work before either claims it, which is exactly what the compare-and-set is for.
// The twenty-process run is reported alongside it, because how much it overlaps is the machine's
// business, not the store's.

import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { Store } from "../src/store.ts";
import type { InboxRequest } from "../src/types.ts";
import { CLI, SRC, workspace } from "./helpers/cli.ts";
import { harness } from "./helpers/harness.ts";
import { auditProblems } from "./helpers/invariants.ts";
import { describeOutcome, race, violations } from "./helpers/race.ts";
import { makeRequest } from "./helpers/request.ts";

const AT = "2026-12-24T00:00:00.000Z";
const GUARD = "where id = ? and state = ?";
// Keeps the bound parameter, drops the comparison, so only the compare-and-set is gone.
const WITHOUT_GUARD = "where id = ? and (? is not null)";

type StoreLike = {
  insert: (request: InboxRequest) => boolean;
  nextApproved: () => string | null;
  transition: (args: { id: string; expected: string; to: string; actor: string; at: string }) => { ok: boolean };
  close: () => void;
};

type StoreModule = { Store: new (dir: string) => StoreLike };

/** A copy of src with the claim's compare-and-set taken out. */
function mutate(): { cli: string; store: string } {
  const space = workspace();
  const src = join(space.root, "src");
  cpSync(SRC, src, { recursive: true });
  const path = join(src, "store.ts");
  const original = readFileSync(path, "utf8");
  assert.equal(original.split(GUARD).length - 1, 1, `the claim no longer contains "${GUARD}"`);
  writeFileSync(path, original.replace(GUARD, WITHOUT_GUARD));
  return { cli: join(src, "cli.ts"), store: path };
}

type ClaimRace = { first: boolean; second: boolean; claims: number; problems: number };

/** Both connections see the same approved request, then both try to take it. */
function claimTwice(module: StoreModule, dir: string): ClaimRace {
  const one = new module.Store(dir);
  const two = new module.Store(dir);
  one.insert(makeRequest({ id: "r1" }));
  one.transition({ id: "r1", expected: "pending", to: "approved", actor: "decide/approve", at: AT });
  const seenByOne = one.nextApproved();
  const seenByTwo = two.nextApproved();
  assert.equal(seenByOne, "r1");
  assert.equal(seenByTwo, "r1", "both connections should have found the same work");
  const first = one.transition({ id: "r1", expected: "approved", to: "executing", actor: "work/claim", at: AT });
  const second = two.transition({ id: "r1", expected: "approved", to: "executing", actor: "work/claim", at: AT });
  one.close();
  two.close();

  const reader = new Store(dir);
  const race = {
    first: first.ok,
    second: second.ok,
    claims: reader.audit("r1").filter((row) => row.to === "executing").length,
    problems: auditProblems(reader).length,
  };
  reader.close();
  return race;
}

describe("the claim's compare-and-set", () => {
  it("is what keeps a second process from claiming the same request", async (t) => {
    const mutant = mutate();
    const mutantModule = (await import(pathToFileURL(mutant.store).href)) as StoreModule;
    const wholeModule = { Store } as StoreModule;

    const broken = workspace();
    const sound = workspace();
    try {
      const withoutGuard = claimTwice(mutantModule, join(broken.root, "state"));
      const withGuard = claimTwice(wholeModule, join(sound.root, "state"));
      t.diagnostic(
        `without it: both claims landed ${withoutGuard.first && withoutGuard.second}, ${withoutGuard.claims} claims, ${withoutGuard.problems} audit problems`,
      );
      t.diagnostic(
        `with it: both claims landed ${withGuard.first && withGuard.second}, ${withGuard.claims} claims, ${withGuard.problems} audit problems`,
      );

      assert.deepEqual(withoutGuard, { first: true, second: true, claims: 2, problems: 1 });
      assert.deepEqual(withGuard, { first: true, second: false, claims: 1, problems: 0 });
    } finally {
      broken.cleanup();
      sound.cleanup();
    }
  });

  it("holds through the twenty-process run, which the mutation may or may not disturb", async (t) => {
    const mutant = mutate();

    const broken = harness();
    broken.add(makeRequest({ id: "r1" }));
    const withoutGuard = await race(broken, mutant.cli, "r1");
    t.diagnostic(`without the compare-and-set: ${describeOutcome(withoutGuard)}`);
    t.diagnostic(`what broke: ${violations(withoutGuard).join("; ") || "nothing, the processes did not overlap"}`);

    const whole = harness();
    whole.add(makeRequest({ id: "r1" }));
    const withGuard = await race(whole, CLI, "r1");
    t.diagnostic(`with the compare-and-set: ${describeOutcome(withGuard)}`);
    assert.deepEqual(violations(withGuard), []);
  });
});
