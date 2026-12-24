// A whole bot-page world in a temp directory: a synthetic OpenBot database, an empty state
// directory, and the CLI pointed at both.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after } from "node:test";
import { FakeExecutor } from "../../src/fake-executor.ts";
import { Store } from "../../src/store.ts";
import type { InboxRequest } from "../../src/types.ts";
import { CLI, type Run, expectOk, runCli, workspace } from "./cli.ts";
import { type FixtureBot, writeOpenBotDb } from "./openbot-fixture.ts";

export type Harness = {
  root: string;
  stateDir: string;
  dbPath: string;
  env: Record<string, string>;
  cli: (...args: string[]) => Record<string, unknown>;
  raw: (args: string[], extraEnv?: Record<string, string>, cli?: string) => Run;
  store: () => Store;
  executor: () => FakeExecutor;
  add: (request: InboxRequest) => void;
};

export function harness(bots: FixtureBot[] = []): Harness {
  const space = workspace();
  after(space.cleanup);
  const dbPath = writeOpenBotDb(space.openbotDir, bots);
  const env = { BOT_PAGE_STATE_DIR: space.stateDir, OPENBOT_DB: dbPath };
  const raw = (args: string[], extraEnv: Record<string, string> = {}, cli = CLI) =>
    runCli(args, { ...env, ...extraEnv }, cli);
  return {
    root: space.root,
    stateDir: space.stateDir,
    dbPath,
    env,
    raw,
    cli: (...args: string[]) => expectOk(raw(args)),
    store: () => {
      const store = new Store(space.stateDir);
      after(() => store.close());
      return store;
    },
    executor: () => new FakeExecutor(space.stateDir),
    add: (request: InboxRequest) => {
      const path = join(space.root, `${request.id}.json`);
      writeFileSync(path, JSON.stringify(request));
      expectOk(raw(["add", path]));
    },
  };
}
