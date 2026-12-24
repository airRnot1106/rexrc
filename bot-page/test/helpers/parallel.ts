// Drives several bot-page processes at once. The CLI path is a parameter so the same
// scenario can run against a mutated copy of the source.

import { spawn } from "node:child_process";

export type Finished = { code: number | null; signal: NodeJS.Signals | null; stdout: string };

export function spawnCli(cli: string, args: string[], env: Record<string, string>): Promise<Finished> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args], { env: { ...process.env, ...env } });
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.resume();
    child.on("close", (code, signal) => resolve({ code, signal, stdout }));
  });
}

/** Every process decides the same request, then every process tries to do the work. */
export async function parallelDecideAndWork(
  cli: string,
  env: Record<string, string>,
  id: string,
  count: number,
): Promise<{ decided: Finished[]; worked: Finished[] }> {
  const decided = await Promise.all(
    Array.from({ length: count }, () => spawnCli(cli, ["decide", id, "approve"], env)),
  );
  const worked = await Promise.all(Array.from({ length: count }, () => spawnCli(cli, ["work"], env)));
  return { decided, worked };
}
