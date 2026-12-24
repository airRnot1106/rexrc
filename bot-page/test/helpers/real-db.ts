// The live OpenBot database, when this machine has one. Tests that need it skip elsewhere.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const REAL_DB =
  process.env["OPENBOT_DB"] ?? join(homedir(), "Library", "Application Support", "OpenBot", "openbot.db");

export function skipWithoutRealDb(): string | false {
  if (!existsSync(REAL_DB)) return "no OpenBot database on this machine";
  if (spawnSync("sqlite3", ["-version"]).status !== 0) return "no sqlite3 on this machine";
  return false;
}
