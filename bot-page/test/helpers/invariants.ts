// Checks the audit log rather than the function that writes it, so a transition that slipped
// past the guard still shows up here.

import type { AuditRow, Store } from "../../src/store.ts";
import { transitions } from "../../src/types.ts";

export type AuditProblem = { requestId: string; problem: string };

export function auditProblems(store: Store): AuditProblem[] {
  const problems: AuditProblem[] = [];
  const byRequest = new Map<string, AuditRow[]>();
  for (const row of store.audit()) {
    const rows = byRequest.get(row.requestId) ?? [];
    rows.push(row);
    byRequest.set(row.requestId, rows);
  }
  for (const [requestId, rows] of byRequest) {
    const first = rows[0];
    if (first === undefined) continue;
    if (first.from !== null) problems.push({ requestId, problem: `the log starts at ${first.from}, not at an insert` });
    let previous = first.to;
    for (const row of rows.slice(1)) {
      if (row.from === null) {
        problems.push({ requestId, problem: `a second insert at seq ${row.seq}` });
      } else {
        if (row.from !== previous) {
          problems.push({ requestId, problem: `seq ${row.seq} leaves ${row.from} after ${previous}` });
        }
        if (!transitions[row.from].includes(row.to)) {
          problems.push({ requestId, problem: `${row.from} -> ${row.to} is not in the table` });
        }
      }
      previous = row.to;
    }
    const current = store.get(requestId);
    if (current === null) {
      problems.push({ requestId, problem: "the log mentions a request the store does not hold" });
    } else if (current.state !== previous) {
      problems.push({ requestId, problem: `the store says ${current.state}, the log says ${previous}` });
    }
  }
  return problems;
}
