// Approves a request and dies the instant the commit returns, which is the one boundary
// BOT_PAGE_CRASH_AT cannot reach. Run as `node decide-then-die.ts STATE_DIR ID`.
// The test runner loads every file under test/, so the work only starts once both arguments are there.

import { Store } from "../../src/store.ts";

const [dir, id] = process.argv.slice(2);

if (dir !== undefined && id !== undefined) {
  const store = new Store(dir);
  const request = store.get(id);
  if (request === null) throw new Error(`no such request: ${id}`);
  const result = store.transition({
    id,
    expected: request.state,
    to: "approved",
    actor: "decide/approve",
    at: new Date().toISOString(),
  });
  if (!result.ok) throw new Error(`could not approve ${id}`);
  process.kill(process.pid, "SIGKILL");
}
