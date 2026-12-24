// Crash points, so a test can kill the process at a chosen boundary and then check
// that a later run converges on the same end state.

export type CrashPoint = "after-claim" | "before-effect" | "after-effect" | "before-commit";

export function crashIfAsked(point: CrashPoint): void {
  if (process.env["BOT_PAGE_CRASH_AT"] !== point) return;
  process.kill(process.pid, "SIGKILL");
}
