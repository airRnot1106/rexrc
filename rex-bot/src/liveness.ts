// Who owns an executing request. A pid alone is not enough: the kernel reuses pids, so a dead
// owner's pid can belong to an unrelated process by the time we look. The start time pins it.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { hostname } from "node:os";

export type Owner = { pid: number; start: string; host: string };

export const UNKNOWN_START = "unknown";

// A sandbox has no ps on PATH, and may refuse the one macOS keeps in /bin.
const PS = existsSync("/bin/ps") ? "/bin/ps" : "ps";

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
    const out = execFileSync(PS, ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      // lstart is written in the reader's locale and time zone, and the two readers may differ in both
      env: { LC_ALL: "C", TZ: "UTC" },
    });
    const start = out.trim();
    return start === "" ? null : start;
  } catch {
    return null;
  }
}

const SELF_START = startTime(process.pid);

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function self(): Owner {
  return { pid: process.pid, start: SELF_START ?? UNKNOWN_START, host: hostname() };
}

export function alive(owner: Owner): boolean {
  if (owner.host !== hostname()) return true;
  if (SELF_START === null || owner.start === UNKNOWN_START) return running(owner.pid);
  const start = startTime(owner.pid);
  return start === null ? running(owner.pid) : start === owner.start;
}
