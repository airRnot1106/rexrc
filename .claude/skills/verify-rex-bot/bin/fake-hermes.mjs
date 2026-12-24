// usage: node fake-hermes.mjs HERMES_HOME READY_FILE
// Writes three made-up bots into an empty Hermes home, then answers the chat API for them
// the way Hermes does: a question lands in state.db at once, its answer REPLY_MS later.
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const REPLY_MS = 3000;
const [home, readyFile] = process.argv.slice(2);
const now = Date.now() / 1000;
const iso = (seconds) => new Date(seconds * 1000).toISOString();

const card = (id, title, tone, children) => ({ [id]: { type: "Card", props: { title, tone, badge: "from the log" }, children } });
const text = (value) => ({ type: "Text", props: { text: value } });
const REPORT = {
  root: "report",
  elements: {
    report: { type: "Stack", children: ["stats", "first", "second"] },
    stats: { type: "Stats", props: { items: [{ label: "new", value: 2, tone: "danger" }, { label: "known", value: 5 }] } },
    ...card("first", "FIRST-CARD", "danger", ["why", "error", "links", "next"]),
    why: text("A `build` step **fails** on every pull request."),
    error: { type: "Code", props: { text: "error: something is not permitted" } },
    links: { type: "Links", props: { items: [{ label: "app #12", url: "https://github.com/example/app/pull/12", note: "same failure" }] } },
    next: { type: "Callout", props: { title: "NEXT-STEP", text: "Change the setting, then run it again." } },
    ...card("second", "SECOND-CARD", "warning", ["filler", "last"]),
    filler: { type: "List", props: { items: Array.from({ length: 30 }, (_, i) => `item ${i + 1}`) } },
    last: text("END-OF-REPORT"),
  },
};

const BOTS = {
  alpha: {
    job: { name: "Card Bot" },
    report: `\`\`\`json-render\n${JSON.stringify(REPORT)}\n\`\`\``,
  },
  beta: { job: { name: "Text Bot" }, report: "## HEADING\n\nplain **bold** `code` and [a link](https://example.com/1)\n\n- one\n- two" },
  gamma: { job: { name: "Paused Bot", enabled: false, next_run_at: null, paused_at: iso(now - 60), paused_reason: "PAUSED-FOR-A-TEST" }, report: null },
};

const stores = {};
function say(db, session, role, content, at) {
  db.prepare("insert into messages (session_id, role, content, timestamp) values (?, ?, ?, ?)").run(session, role, content, at);
}

for (const [name, bot] of Object.entries(BOTS)) {
  const dir = join(home, "profiles", name);
  mkdirSync(join(dir, "cron"), { recursive: true });
  writeFileSync(join(dir, ".env"), "API_SERVER_KEY=verify\n");
  const scheduled = { enabled: true, next_run_at: iso(now + 86400), last_run_at: iso(now - 600), last_status: "ok" };
  writeFileSync(join(dir, "cron", "jobs.json"), JSON.stringify({ jobs: [{ ...scheduled, ...bot.job }] }));
  const db = new DatabaseSync(join(dir, "state.db"));
  db.exec(`pragma journal_mode = wal;
    create table sessions (id text primary key, source text, started_at real, ended_at real);
    create table messages (id integer primary key, session_id text, role text, content text, tool_calls text, timestamp real);`);
  if (bot.report !== null) {
    db.prepare("insert into sessions values ('run', 'cron', ?, ?)").run(now - 610, now - 600);
    say(db, "run", "user", "INSTRUCTIONS-NOT-SHOWN", now - 609);
    say(db, "run", "assistant", bot.report, now - 601);
  }
  stores[name] = db;
}

let made = 0;
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    const answer = (status, json) => {
      res.statusCode = status;
      res.end(JSON.stringify(json));
    };
    const [, profile, session, act] = /^\/p\/([^/]+)\/api\/sessions(?:\/([^/]+)\/(fork|chat))?$/.exec(req.url ?? "") ?? [];
    const db = stores[profile];
    if (req.headers.authorization !== "Bearer verify") return answer(401, { error: { message: "unauthorized" } });
    if (db === undefined) return answer(404, { error: { message: "no such profile" } });
    if (act !== "chat") {
      const id = `api_${++made}`;
      db.prepare("insert into sessions values (?, 'api_server', ?, null)").run(id, Date.now() / 1000);
      return answer(200, { session: { id } });
    }
    if (session === "run") return answer(403, { error: { message: "permission_denied" } });
    const { message } = JSON.parse(body);
    if (message.includes("PLEASE-FAIL")) return answer(500, { error: { message: "made to fail" } });
    say(db, session, "user", message, Date.now() / 1000);
    setTimeout(() => {
      say(db, session, "assistant", `ANSWER-TO ${message}`, Date.now() / 1000);
      answer(200, { message: { content: "ok" } });
    }, REPLY_MS);
  });
});
server.listen(0, "127.0.0.1", () => {
  writeFileSync(`${readyFile}.tmp`, String(server.address().port));
  renameSync(`${readyFile}.tmp`, readyFile);
});
