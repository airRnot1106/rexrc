// Who owns an executing request. A pid alone is not enough: the kernel reuses pids,
// so a dead owner's pid can belong to an unrelated process by the time we look.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";

export type Owner = { pid: number; start: string; host: string };

/** The start time of a running process, or null when no such process exists. */
export function startTime(pid: number): string | null {
  if (process.platform === "linux") {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      // The comm field may hold spaces and parentheses, so read the fields after the last ")".
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return fields[19] ?? null;
    } catch {
      return null;
    }
  }
  try {
    const out = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8" });
    const start = out.trim();
    return start === "" ? null : start;
  } catch {
    return null;
  }
}

export function self(): Owner {
  const start = startTime(process.pid);
  if (start === null) throw new Error(`cannot read the start time of pid ${process.pid}`);
  return { pid: process.pid, start, host: hostname() };
}

/** True while the owner process is still the one that claimed the request. */
export function alive(owner: Owner): boolean {
  if (owner.host !== hostname()) return true; // another machine, so we cannot tell: leave it alone
  return startTime(owner.pid) === owner.start;
}
