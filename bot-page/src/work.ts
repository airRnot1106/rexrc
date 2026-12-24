// Claims approved requests one at a time, executes them, and cleans up after a dead owner.
// An interrupted request is never re-run on its own: the owner gets a fresh request to decide.

import { crashIfAsked } from "./crash.ts";
import { self } from "./liveness.ts";
import type { Store } from "./store.ts";
import type { Executor, InboxRequest, RequestState } from "./types.ts";

export type WorkReport = {
  reconciled: { id: string; to: RequestState; note: string }[];
  executed: { id: string; result: string; state: RequestState }[];
};

/**
 * The id of the request that replaces an invalidated one. It counts up rather than naming the
 * revision, as a request can be replaced at the same revision more than once.
 */
export function replacementId(id: string): string {
  const [, base = id, count = "1"] = /^(.*)~(\d+)$/s.exec(id) ?? [];
  return `${base}~${Number(count) + 1}`;
}

function replacement(request: InboxRequest, revision: string, at: string): InboxRequest | undefined {
  if (request.target === null) return undefined;
  return {
    ...request,
    id: replacementId(request.id),
    target: { ...request.target, revision },
    state: "pending",
    answer: null,
    note: null,
    replacedBy: null,
    createdAt: at,
    updatedAt: at,
  };
}

export function work(store: Store, executor: Executor, now: () => Date): WorkReport {
  const report: WorkReport = { reconciled: [], executed: [] };

  const invalidate = (request: InboxRequest, expected: RequestState, revision: string, note: string) => {
    const at = now().toISOString();
    const next = replacement(request, revision, at);
    const result = store.transition({
      id: request.id,
      expected,
      to: "invalidated",
      actor: "work/invalidate",
      at,
      patch: { note, replacedBy: next?.id ?? null },
      alsoInsert: next,
    });
    return result;
  };

  for (const request of store.abandoned()) {
    const at = now().toISOString();
    const note = "the owner process is gone, so the result has to be looked up";
    const result = store.transition({
      id: request.id,
      expected: "executing",
      to: "unknown",
      actor: "work/reconcile",
      at,
      patch: { note },
    });
    if (result.ok) report.reconciled.push({ id: request.id, to: "unknown", note });
  }

  for (const request of store.inState("unknown")) {
    if (request.target === null) {
      const at = now().toISOString();
      const note = "no target to look up";
      if (store.transition({ id: request.id, expected: "unknown", to: "invalidated", actor: "work/invalidate", at, patch: { note } }).ok) {
        report.reconciled.push({ id: request.id, to: "invalidated", note });
      }
      continue;
    }
    const probed = executor.probe(request.target);
    if (probed.state === "done") {
      const at = now().toISOString();
      const note = "the target is done, so the interrupted run had landed";
      if (store.transition({ id: request.id, expected: "unknown", to: "done", actor: "work/reconcile", at, patch: { note } }).ok) {
        report.reconciled.push({ id: request.id, to: "done", note });
      }
      continue;
    }
    const note = "the interrupted run did not land, so a fresh request takes its place";
    if (invalidate(request, "unknown", probed.revision, note).ok) {
      report.reconciled.push({ id: request.id, to: "invalidated", note });
    }
  }

  const attempted = new Set<string>();
  for (;;) {
    const id = store.nextApproved();
    if (id === null || attempted.has(id)) break;
    attempted.add(id);
    const claim = store.transition({
      id,
      expected: "approved",
      to: "executing",
      actor: "work/claim",
      at: now().toISOString(),
      patch: { owner: self() },
    });
    if (!claim.ok) continue;
    crashIfAsked("after-claim");
    const request = claim.request;

    if (request.target === null || request.action === null) {
      const at = now().toISOString();
      const note = "nothing to execute: the request has no action on a target";
      store.transition({ id, expected: "executing", to: "failed", actor: "work/execute", at, patch: { note } });
      report.executed.push({ id, result: "failed", state: "failed" });
      continue;
    }

    const outcome = executor.run(request.id, request.action, request.target);
    crashIfAsked("before-commit");
    const at = now().toISOString();
    if (outcome.result === "changed") {
      const revision = executor.probe(request.target).revision;
      const note = outcome.note ?? "the target changed";
      const result = invalidate(request, "executing", revision, note);
      report.executed.push({ id, result: "changed", state: result.ok ? "invalidated" : request.state });
      continue;
    }
    const to = outcome.result === "done" ? "done" : "failed";
    const result = store.transition({
      id,
      expected: "executing",
      to,
      actor: "work/execute",
      at,
      patch: { note: outcome.note },
    });
    report.executed.push({ id, result: outcome.result, state: result.ok ? to : request.state });
  }

  return report;
}
