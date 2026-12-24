export type RequestState =
  | "pending"
  | "approved"
  | "rejected"
  | "executing"
  | "done"
  | "failed"
  | "invalidated"
  | "unknown";

export const transitions: Record<RequestState, readonly RequestState[]> = {
  pending: ["approved", "rejected", "done", "invalidated"],
  approved: ["executing", "invalidated"],
  rejected: [],
  executing: ["done", "failed", "invalidated", "unknown"],
  done: [],
  failed: [],
  invalidated: [],
  unknown: ["done", "invalidated"],
};

export type Target = { kind: "pull_request"; repo: string; number: number; revision: string };

export type InboxRequest = {
  id: string;
  botId: string;
  kind: "review" | "question";
  title: string;
  fields: { label: string; value: string }[];
  options: string[];
  action: string | null;
  target: Target | null;
  state: RequestState;
  answer: string | null;
  note: string | null;
  replacedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Bot = {
  id: string;
  name: string;
  activity: "working" | "idle" | "overdue";
  lastSuccessAt: string | null;
  nextRunAt: string | null;
  unread: number;
  preview: string;
};

export type Source = { id: string; ok: boolean; error: string | null };

export type Snapshot = {
  generatedAt: string;
  watch: string[];
  sources: Source[];
  bots: Bot[];
  requests: InboxRequest[];
};

export type Message = { id: string; author: "owner" | "bot" | "system"; text: string; at: string; delivery: "sent" | "queued" | "sending" | "failed" };
export type Thread = { botId: string; messages: Message[] };

export interface BotSource {
  id: string;
  bots(now: Date): Bot[];
  thread(botId: string, limit: number): Message[];
}

export interface Executor {
  probe(target: Target): { state: "open" | "done"; revision: string };
  run(key: string, action: string, target: Target): { result: "done" | "failed" | "changed"; note: string | null };
}
