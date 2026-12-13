/**
 * Session Memory Durable Object
 *
 * One instance per SessionSource ('vibe' | 'zcode' | 'codex' | 'devin' | ...).
 * Stateful rolling memory for each agent source:
 *   - recent session pointers (id, title, datetime)
 *   - running totals for stats endpoints
 *   - alarm-driven consolidation: periodically rolls the in-memory window
 *     into a compacted state blob (D1/KV stay the authority; this is the
 *     hot recall layer agents hit first)
 *
 * This is SESSION memory — queryable recall. Canonical organizational memory
 * promotion goes through services/pipeline/memory-promoter, never from here.
 */

import { DurableObject } from "cloudflare:workers";
import type { Env } from "../types";

const WINDOW_LIMIT = 200;
const CONSOLIDATE_AFTER_MS = 60 * 60 * 1000; // hourly

interface SessionPointer {
  id: string;
  title: string;
  datetime: string;
  message_count: number;
  embedded: boolean;
}

interface MemoryState {
  source: string;
  total_sessions: number;
  total_messages: number;
  last_session_at: string | null;
  window: SessionPointer[];
  consolidated_at: string | null;
}

const EMPTY = (source: string): MemoryState => ({
  source,
  total_sessions: 0,
  total_messages: 0,
  last_session_at: null,
  window: [],
  consolidated_at: null,
});

export class SessionMemoryDO extends DurableObject<Env> {
  private async state(): Promise<MemoryState> {
    const s = await this.ctx.storage.get<MemoryState>("state");
    if (s) return s;
    const fresh = EMPTY(this.ctx.id.name ?? "unknown");
    await this.ctx.storage.put("state", fresh);
    return fresh;
  }

  private async save(s: MemoryState): Promise<void> {
    await this.ctx.storage.put("state", s);
    await this.ctx.storage.setAlarm(Date.now() + CONSOLIDATE_AFTER_MS);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/update" && request.method === "POST") {
      const body = (await request.json()) as SessionPointer & { source: string };
      const s = await this.state();
      if (!s.window.some((p) => p.id === body.id)) {
        s.window.unshift({
          id: body.id,
          title: body.title,
          datetime: body.datetime,
          message_count: body.message_count,
          embedded: body.embedded,
        });
        s.window = s.window.slice(0, WINDOW_LIMIT);
        s.total_sessions += 1;
        s.total_messages += body.message_count;
        s.last_session_at = body.datetime;
        await this.save(s);
      }
      return Response.json({ ok: true, total: s.total_sessions });
    }

    if (url.pathname === "/state") {
      return Response.json(await this.state());
    }

    if (url.pathname === "/recent") {
      const s = await this.state();
      const limit = Number(url.searchParams.get("limit") ?? 20);
      return Response.json({ sessions: s.window.slice(0, limit) });
    }

    return new Response("not found", { status: 404 });
  }

  async alarm(): Promise<void> {
    // Consolidation tick: compact the window (drop fully-superseded entries),
    // stamp consolidated_at, reschedule. D1/KV hold the durable records; this
    // only trims the hot window.
    const s = await this.state();
    s.window = s.window.slice(0, Math.floor(WINDOW_LIMIT / 2));
    s.consolidated_at = new Date().toISOString();
    await this.save(s);
  }
}
