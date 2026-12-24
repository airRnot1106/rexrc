import type { InboxRequest } from "../../src/types.ts";

const AT = "2026-12-24T00:00:00.000Z";

export function makeRequest(overrides: Partial<InboxRequest> & { id: string }): InboxRequest {
  return {
    botId: "bot-1",
    kind: "review",
    title: "merge this pull request?",
    fields: [],
    options: [],
    action: "merge",
    target: { kind: "pull_request", repo: "example/app", number: 12, revision: "rev-one" },
    state: "pending",
    answer: null,
    note: null,
    replacedBy: null,
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}
