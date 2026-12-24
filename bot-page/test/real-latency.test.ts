// Evidence 6: how long a snapshot of the live database takes, and which part of it that is.
// Three series are timed so the answer is attributed, not guessed: the whole command, the
// queries alone, and an empty Node process.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { OpenBotSource } from "../src/openbot.ts";
import { CLI, workspace } from "./helpers/cli.ts";
import { REAL_DB, skipWithoutRealDb } from "./helpers/real-db.ts";

const RUNS = 30;

function quantile(values: number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1);
  return sorted[Math.max(0, index)] as number;
}

function report(name: string, values: number[]): string {
  return `${name}: median ${quantile(values, 0.5).toFixed(1)} ms, p95 ${quantile(values, 0.95).toFixed(1)} ms`;
}

function time(runs: number, once: () => void): number[] {
  const values: number[] = [];
  for (let run = 0; run < runs; run++) {
    const started = performance.now();
    once();
    values.push(performance.now() - started);
  }
  return values;
}

describe("snapshot latency on the live database", { skip: skipWithoutRealDb() }, () => {
  it("spends most of its time starting Node, not querying", (t) => {
    const space = workspace();
    const env = { ...process.env, BOT_PAGE_STATE_DIR: space.stateDir, OPENBOT_DB: REAL_DB };
    try {
      const whole = time(RUNS, () => {
        const run = spawnSync(process.execPath, [CLI, "snapshot"], { encoding: "utf8", env });
        if (run.status !== 0) throw new Error(`snapshot failed: ${run.stdout}${run.stderr}`);
      });
      const queries = time(RUNS, () => {
        const source = new OpenBotSource(REAL_DB, () => null);
        source.bots(new Date());
        source.close();
      });
      const startup = time(RUNS, () => {
        spawnSync(process.execPath, ["-e", ""], { env });
      });

      t.diagnostic(report("whole command", whole));
      t.diagnostic(report("queries only", queries));
      t.diagnostic(report("empty node process", startup));
      const total = quantile(whole, 0.5);
      const share = (part: number) => `${((part / total) * 100).toFixed(0)}%`;
      const rest = total - quantile(startup, 0.5) - quantile(queries, 0.5);
      t.diagnostic(
        `of the median command: Node startup ${share(quantile(startup, 0.5))}, the queries ${share(quantile(queries, 0.5))}, loading and stripping this package's modules and opening the store ${share(rest)}`,
      );

      assert.ok(quantile(queries, 0.5) < quantile(startup, 0.5), "the queries outweigh process startup");
      assert.ok(quantile(whole, 0.95) < 2000, "a snapshot took over two seconds");
    } finally {
      space.cleanup();
    }
  });
});
