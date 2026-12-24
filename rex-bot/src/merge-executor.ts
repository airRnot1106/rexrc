import { spawnSync } from "node:child_process";
import type { Executor, Target } from "./types.ts";

type Result = { merged?: boolean; refused?: string[]; errors?: string[]; state?: string; head?: string };

const CHANGED = "PR changed after the approval";

/**
 * The tool that merges is not in this repository. It prints JSON:
 *   TOOL probe OWNER/REPO NUMBER        { state, head }
 *   TOOL merge OWNER/REPO NUMBER HEAD   { merged, refused?, errors? }
 */
export class MergeExecutor implements Executor {
  #tool: string;

  constructor(tool: string) {
    this.#tool = tool;
  }

  #call(...args: string[]): Result {
    const run = spawnSync(this.#tool, args, { encoding: "utf8" });
    try {
      return JSON.parse(run.stdout) as Result;
    } catch {
      throw new Error(`${args[0]} failed: ${run.error?.message ?? run.stderr}`);
    }
  }

  probe(target: Target): { state: "open" | "done"; revision: string } {
    const { state, head, errors } = this.#call("probe", target.repo, String(target.number));
    if (head === undefined) throw new Error(errors?.join(", ") ?? "the PR could not be read");
    return { state: state === "MERGED" ? "done" : "open", revision: head };
  }

  run(_key: string, action: string, target: Target): { result: "done" | "failed" | "changed"; note: string | null } {
    if (action !== "merge") return { result: "failed", note: `unknown action: ${action}` };
    const out = this.#call("merge", target.repo, String(target.number), target.revision);
    if (out.merged) return { result: "done", note: "mergeしました" };
    if (out.refused?.includes(CHANGED)) return { result: "changed", note: CHANGED };
    return { result: "failed", note: (out.refused ?? out.errors ?? ["unknown error"]).join(", ") };
  }
}
