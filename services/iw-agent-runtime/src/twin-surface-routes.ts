/**
 * Twin surface projection for the Twin Workbench (`twin-surface/1`).
 *
 * Separated from index.ts on purpose: index.ts has a single editor. This file
 * exports a self-contained Hono sub-app that the index.ts editor mounts with
 *
 *   import { createTwinSurfaceRoutes } from "./twin-surface-routes";
 *   app.route("/", createTwinSurfaceRoutes(getTwin));
 *
 * It adds a read-only projection of the Twin's own durable state. It does not
 * execute, approve, or compose context: those belong to Work, Govern/Hermes and
 * the context composer respectively. Gateway authentication is enforced by the
 * existing `app.use("*")` middleware in index.ts, which sets tenantId/userId.
 */

import { Hono } from "hono";
import type { Env } from "./types";

interface TwinProposalState {
  id?: string;
  title?: string;
  summary?: string;
  confidence?: number;
  status?: string;
  created_at?: string;
  decided_at?: string | null;
}

interface TwinStateLike {
  session_id?: string;
  active_proposals?: TwinProposalState[];
  last_message?: string;
  last_reply?: string;
  context_hits?: number;
  updated_at?: string;
}

interface TwinStub {
  getState(): Promise<TwinStateLike>;
}

export type GetTwin = (env: Env, tenantId: string, userId: string) => Promise<TwinStub>;

export interface TwinSurfaceSession {
  contractVersion: "twin-surface/1";
  sessionId: string | null;
  lastTurn: { message: string; reply: string; contextHits: number } | null;
  /** Twin-local proposals only. They are NOT governed Work or approvals. */
  proposals: Array<{
    id: string;
    title: string;
    summary: string;
    status: "pending" | "approved" | "rejected" | "unknown";
    createdAt: string | null;
  }>;
  updatedAt: string | null;
}

function normalizeStatus(status: string | undefined): TwinSurfaceSession["proposals"][number]["status"] {
  return status === "pending" || status === "approved" || status === "rejected" ? status : "unknown";
}

export function projectTwinSurfaceSession(state: TwinStateLike): TwinSurfaceSession {
  return {
    contractVersion: "twin-surface/1",
    sessionId: state.session_id ?? null,
    lastTurn:
      state.last_message && state.last_reply
        ? {
            message: state.last_message,
            reply: state.last_reply,
            contextHits: state.context_hits ?? 0,
          }
        : null,
    proposals: (state.active_proposals ?? []).flatMap((p) =>
      p.id
        ? [
            {
              id: p.id,
              title: p.title ?? "Untitled proposal",
              summary: p.summary ?? "",
              status: normalizeStatus(p.status),
              createdAt: p.created_at ?? null,
            },
          ]
        : []
    ),
    updatedAt: state.updated_at ?? null,
  };
}

export function createTwinSurfaceRoutes(getTwin: GetTwin) {
  const routes = new Hono<{ Bindings: Env; Variables: { tenantId: string; userId?: string } }>();

  routes.get("/v1/twin/:userId/surface/session", async (c) => {
    const tenantId = c.get("tenantId");
    const userId = c.req.param("userId");
    // The gateway-verified actor is the only authority; the path user must match.
    if (c.get("userId") && c.get("userId") !== userId) {
      return c.json({ error: "Actor mismatch" }, 403);
    }
    const twin = await getTwin(c.env, tenantId, userId);
    return c.json(projectTwinSurfaceSession(await twin.getState()));
  });

  return routes;
}
