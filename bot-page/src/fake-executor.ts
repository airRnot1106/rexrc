// A stand-in for a real backend. Targets are files holding a state and a revision, and every
// call lands in an append-only journal. Nothing here reaches the network.
//
// The journal records the effect before the target changes, so a crash in between leaves a
// recorded effect that never landed. That is deliberate: one effect per request id at most,
// and `work` closes the gap by probing the target when an owner dies.

import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crashIfAsked } from "./crash.ts";
import type { Executor, Target } from "./types.ts";

export type JournalEntry = {
  at: string;
  key: string;
  phase: "call" | "effect" | "refused" | "already-applied";
  action?: string;
  slug?: string;
  revision?: string;
};

type TargetFile = { state: "open" | "done"; revision: string; fail?: string };

function slugOf(target: Target): string {
  return `${target.repo}#${target.number}`.replace(/[^A-Za-z0-9._#-]/g, "_");
}

function fsyncDir(dir: string): void {
  const fd = openSync(dir, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export class FakeExecutor implements Executor {
  readonly root: string;
  readonly targetsDir: string;
  readonly journalPath: string;

  constructor(stateDir: string) {
    this.root = join(stateDir, "fake");
    this.targetsDir = join(this.root, "targets");
    this.journalPath = join(this.root, "journal.log");
    mkdirSync(this.targetsDir, { recursive: true });
  }

  targetPath(target: Target): string {
    return join(this.targetsDir, `${slugOf(target)}.json`);
  }

  writeTarget(target: Target, file: TargetFile): void {
    const path = this.targetPath(target);
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(file)}\n`);
    renameSync(tmp, path);
    fsyncDir(this.targetsDir);
  }

  readTarget(target: Target): TargetFile {
    try {
      return JSON.parse(readFileSync(this.targetPath(target), "utf8")) as TargetFile;
    } catch {
      return { state: "open", revision: target.revision };
    }
  }

  journal(): JournalEntry[] {
    let text: string;
    try {
      text = readFileSync(this.journalPath, "utf8");
    } catch {
      return [];
    }
    return text
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as JournalEntry);
  }

  effects(key?: string): JournalEntry[] {
    return this.journal().filter((e) => e.phase === "effect" && (key === undefined || e.key === key));
  }

  #append(entry: JournalEntry): void {
    const fd = openSync(this.journalPath, "a");
    try {
      writeFileSync(fd, `${JSON.stringify(entry)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }

  probe(target: Target): { state: "open" | "done"; revision: string } {
    const file = this.readTarget(target);
    return { state: file.state, revision: file.revision };
  }

  run(key: string, action: string, target: Target): { result: "done" | "failed" | "changed"; note: string | null } {
    const at = new Date().toISOString();
    this.#append({ at, key, phase: "call", action, slug: slugOf(target), revision: target.revision });

    if (this.effects(key).length > 0) {
      this.#append({ at: new Date().toISOString(), key, phase: "already-applied" });
      return { result: "done", note: "already applied" };
    }

    const file = this.readTarget(target);
    if (file.revision !== target.revision) {
      this.#append({ at: new Date().toISOString(), key, phase: "refused", revision: file.revision });
      return { result: "changed", note: `target is at ${file.revision}, not ${target.revision}` };
    }
    if (file.fail !== undefined) {
      return { result: "failed", note: file.fail };
    }
    if (file.state === "done") {
      return { result: "done", note: "target was already done" };
    }

    crashIfAsked("before-effect");
    this.#append({ at: new Date().toISOString(), key, phase: "effect", action, slug: slugOf(target), revision: target.revision });
    this.writeTarget(target, { state: "done", revision: target.revision });
    crashIfAsked("after-effect");
    return { result: "done", note: "試験用の実行先のため、実際には何も変更していません" };
  }
}
