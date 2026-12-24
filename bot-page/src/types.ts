// The contract between the Rex block, the CLI it calls, the inbox store and the bot backends.
// The block sees only Snapshot and Thread, so a backend can be replaced without touching it.

export type RequestState =
  | "pending" // waits for the owner, with no time limit
  | "approved" // decided, not started
  | "rejected"
  | "executing" // claimed by one process
  | "done"
  | "failed"
  | "invalidated" // the target changed, or a new request took its place
  | "unknown"; // the process died while executing, so the result has to be looked up

export const transitions: Record<RequestState, readonly RequestState[]> = {
  // done: a question answered in place, which needs no execution
  pending: ["approved", "rejected", "done", "invalidated"],
  approved: ["executing", "invalidated"],
  rejected: [],
  executing: ["done", "failed", "invalidated", "unknown"],
  done: [],
  failed: [],
  invalidated: [],
  // Never back to approved: running it again takes a new request and a new decision
  unknown: ["done", "invalidated"],
};

/** What is approved. `revision` is the commit the owner saw, such as a PR's head SHA. */
export type Target = { kind: "pull_request"; repo: string; number: number; revision: string };

export type InboxRequest = {
  id: string; // also the idempotency key given to the executor
  botId: string;
  kind: "review" | "question"; // review: approve or reject an action. question: pick an option or write
  title: string;
  fields: { label: string; value: string }[];
  options: string[]; // for a question
  action: string | null; // for a review, such as "merge"
  target: Target | null;
  state: RequestState;
  answer: string | null;
  note: string | null; // why it failed or was invalidated
  replacedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Bot = {
  id: string;
  name: string;
  activity: "working" | "idle" | "overdue"; // overdue: its next run is past by over 5 minutes
  lastSuccessAt: string | null;
  nextRunAt: string | null;
  unread: number;
  preview: string;
};

export type Source = { id: string; ok: boolean; error: string | null };

export type Snapshot = {
  generatedAt: string;
  watch: string[]; // files whose modification time moves when a new snapshot may differ
  sources: Source[];
  bots: Bot[];
  requests: InboxRequest[];
};

export type Message = { id: string; author: "owner" | "bot" | "system"; text: string; at: string; delivery: "sent" | "queued" };
export type Thread = { botId: string; messages: Message[] };

/** A bot backend, read only. OpenBot now, Hermes later. */
export interface BotSource {
  id: string;
  bots(now: Date): Bot[];
  thread(botId: string, limit: number): Message[];
}

/** Does what was approved. `run` must refuse when the target is no longer at `target.revision`. */
export interface Executor {
  probe(target: Target): { state: "open" | "done"; revision: string };
  run(key: string, action: string, target: Target): { result: "done" | "failed" | "changed"; note: string | null };
}
