import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hostname } from "node:os";
import { describe, it } from "node:test";
import { UNKNOWN_START, alive, self, startTime } from "../src/liveness.ts";

describe("owner liveness", () => {
  it("knows its own process is still running", () => {
    const owner = self();
    assert.equal(owner.pid, process.pid);
    assert.equal(alive(owner), true);
  });

  it("sees no process behind a pid that has exited", () => {
    const finished = spawnSync(process.execPath, ["-e", "process.exit(0)"]);
    assert.equal(finished.status, 0);
    assert.equal(startTime(finished.pid as number), null);
    assert.equal(alive({ pid: finished.pid as number, start: self().start, host: hostname() }), false);
  });

  it("treats a pid the kernel handed to someone else as a different owner", (t) => {
    const owner = self();
    if (owner.start === UNKNOWN_START) {
      t.skip("this machine does not report process start times");
      return;
    }
    assert.equal(alive({ ...owner, start: "Thu Jan  1 00:00:00 1970" }), false);
  });

  it("leaves a request owned by another machine alone", () => {
    assert.equal(alive({ pid: 1, start: "whenever", host: "some-other-machine" }), true);
  });
});
