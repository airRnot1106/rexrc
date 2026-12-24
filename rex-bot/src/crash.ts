export type CrashPoint = "after-claim" | "before-effect" | "after-effect" | "before-commit";

export function crashIfAsked(point: CrashPoint): void {
  if (process.env["REX_BOT_CRASH_AT"] !== point) return;
  process.kill(process.pid, "SIGKILL");
}
