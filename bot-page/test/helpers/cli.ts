// Runs the CLI the way the pane does: a fresh process per command, one JSON document back.

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const CLI = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));
export const SRC = fileURLToPath(new URL("../../src/", import.meta.url));

export type Run = {
  status: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  json: Record<string, unknown>;
};

export function workspace(): { root: string; stateDir: string; openbotDir: string; cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), "bot-page-test-"));
  return {
    root,
    stateDir: join(root, "state"),
    openbotDir: join(root, "openbot"),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

export function runCli(args: string[], env: Record<string, string>, cli = CLI): Run {
  const result = spawnSync(process.execPath, [cli, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(result.stdout) as Record<string, unknown>;
  } catch {
    json = {};
  }
  return {
    status: result.status,
    signal: result.signal,
    stdout: result.stdout,
    stderr: result.stderr,
    json,
  };
}

/** The CLI run, with a readable message when it failed. */
export function expectOk(run: Run): Record<string, unknown> {
  if (run.status !== 0) throw new Error(`bot-page failed (${run.status}): ${run.stdout}${run.stderr}`);
  return run.json;
}
