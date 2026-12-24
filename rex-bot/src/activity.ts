// Rex's activity view collects what programs report with OSC 7501. One record stands for one bot,
// and the record's state is the one line the Bots pane would show for it.

import type { Bot, InboxRequest, RequestState, Snapshot } from "./types.ts";

const APP = "rex-bot";
const TITLE_BYTES = 192;
const MSG_BYTES = 2048;
const START = "\u001b]7501;";
const END = "\u001b\\";

const UNSETTLED: readonly RequestState[] = ["pending", "approved", "executing", "unknown"];

export const CLEAR_ALL = `${START}state=clear${END}`;

export type Report =
  | { state: "working"; id: string; title: string }
  | { state: "done"; id: string; title: string; msg: string }
  | { state: "error"; id: string; title: string; msg: string }
  | { state: "blocked"; kind: "permission" | "question"; id: string; title: string; msg: string };

// Rex drops a whole report whose text holds a control character
function clean(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim();
}

function clip(text: string, limit: number): string {
  let bytes = 0;
  let kept = "";
  for (const character of text) {
    bytes += Buffer.byteLength(character, "utf8");
    if (bytes > limit) break;
    kept += character;
  }
  return kept;
}

// A record id takes only [A-Za-z0-9_.,+/=-], and a slash would nest the record under another one
function recordId(botId: string): string {
  return botId.replace(/[^A-Za-z0-9_.,+=-]/g, ".");
}

function requestOf(snapshot: Snapshot, botId: string): InboxRequest | null {
  const mine = snapshot.requests.filter((request) => request.botId === botId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return mine.find((request) => request.state === "pending") ?? mine.find((request) => UNSETTLED.includes(request.state)) ?? null;
}

// The order is the order of the Bots pane's list, in lua/rex-bot/view.lua
function reportFor(bot: Bot, request: InboxRequest | null): Report | null {
  const id = recordId(bot.id);
  const title = clip(clean(bot.name), TITLE_BYTES);
  if (request?.state === "pending") {
    const kind = request.kind === "question" ? "question" : "permission";
    return { state: "blocked", kind, id, title, msg: clip(clean(request.title), MSG_BYTES) };
  }
  if (request?.state === "unknown") return { state: "error", id, title, msg: "結果不明" };
  if (request !== null) return { state: "working", id, title };
  if (bot.activity === "overdue") return { state: "error", id, title, msg: "予定超過" };
  if (bot.activity === "working") return { state: "working", id, title };
  if (bot.unread > 0) return { state: "done", id, title, msg: "新しい報告" };
  return null;
}

export function reports(snapshot: Snapshot): Report[] {
  return snapshot.bots.flatMap((bot) => reportFor(bot, requestOf(snapshot, bot.id)) ?? []);
}

function encode(report: Report): string {
  const fields = [`state=${report.state}`];
  if (report.state === "blocked") fields.push(`kind=${report.kind}`);
  fields.push(`id=${report.id}`, `app=${APP}`);
  const msg = report.state === "working" ? "" : report.msg;
  for (const [key, text] of [["title", report.title], ["msg", msg]] as const) {
    if (text !== "") fields.push(`${key}=${Buffer.from(text, "utf8").toString("base64")}`);
  }
  return `${START}${fields.join(":")}${END}`;
}

export function sequences(before: readonly Report[], after: readonly Report[]): string[] {
  const shown = new Map(before.map((report) => [report.id, encode(report)]));
  const next = new Map(after.map((report) => [report.id, encode(report)]));
  const out: string[] = [];
  for (const id of shown.keys()) {
    if (!next.has(id)) out.push(`${START}state=clear:id=${id}${END}`);
  }
  for (const [id, sequence] of next) {
    if (sequence !== shown.get(id)) out.push(sequence);
  }
  return out;
}
