import type { GovernedTransport } from "../transport.js";
import type { CreateWorkInput, WorkItem, WorkListResponse } from "../workbench-types.js";

export interface ListWorkOptions {
  /** `all` is honoured only for roles the Gateway allows; others get `mine`. */
  scope?: "mine" | "all";
  limit?: number;
}

/** Manual Work — the Work record every workbench and Twin anchors on. */
export function createWorkApi(transport: GovernedTransport) {
  return {
    list: (options: ListWorkOptions = {}) =>
      transport.request<WorkListResponse>("/api/v1/work", {
        query: { scope: options.scope, limit: options.limit },
      }),

    create: (input: CreateWorkInput) =>
      transport.request<WorkItem>("/api/v1/work", {
        method: "POST",
        body: {
          title: input.title,
          ...(input.objective ? { objective: input.objective } : {}),
          ...(input.note ? { note: input.note } : {}),
          ...(input.dueDate ? { due_date: input.dueDate } : {}),
          ...(input.ownerId ? { owner_id: input.ownerId } : {}),
        },
      }),
  };
}
