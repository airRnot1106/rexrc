// The one scenario both the concurrency check and the mutation check run: many processes
// decide the same request, then all of them try to do the work.

import type { Harness } from "./harness.ts";
import { type AuditProblem, auditProblems } from "./invariants.ts";
import { parallelDecideAndWork } from "./parallel.ts";

export const RACERS = 20;

export type RaceOutcome = {
  effects: number;
  claims: number;
  state: string | null;
  problems: AuditProblem[];
  failedRuns: string[];
};

export async function race(space: Harness, cli: string, id: string, racers = RACERS): Promise<RaceOutcome> {
  const { decided, worked } = await parallelDecideAndWork(cli, space.env, id, racers);
  const store = space.store();
  return {
    effects: space.executor().effects(id).length,
    claims: store.audit(id).filter((row) => row.to === "executing").length,
    state: store.get(id)?.state ?? null,
    problems: auditProblems(store),
    failedRuns: [...decided, ...worked].filter((run) => run.code !== 0).map((run) => run.stdout.trim()),
  };
}

/** What the outcome has to look like. The list it returns is empty while the store holds. */
export function violations(outcome: RaceOutcome): string[] {
  const found: string[] = [];
  if (outcome.effects !== 1) found.push(`${outcome.effects} effects, expected 1`);
  if (outcome.claims !== 1) found.push(`${outcome.claims} claims, expected 1`);
  if (outcome.state !== "done") found.push(`final state ${outcome.state}, expected done`);
  for (const problem of outcome.problems) found.push(`${problem.requestId}: ${problem.problem}`);
  for (const failed of outcome.failedRuns) found.push(`a process failed: ${failed}`);
  return found;
}

export function describeOutcome(outcome: RaceOutcome): string {
  return `effects ${outcome.effects}, claims ${outcome.claims}, state ${outcome.state}, audit problems ${outcome.problems.length}`;
}
