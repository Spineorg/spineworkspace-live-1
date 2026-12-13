/**
 * Ingest Coordinator Durable Object
 *
 * Singleton (idFromName('global')) that owns the ingest manifest:
 *   - dedupe: which session ids have been ingested (replaces the
 *     s3-ingest-manifest.json file semantics with atomic DO storage)
 *   - batch tracking: in-flight workflow instances per batch
 *   - source watermarks: last-ingested timestamp per source for delta syncs
 */

import { DurableObject } from "cloudflare:workers";
import type { Env } from "../types";

const SEEN_CAP = 50_000; // rolling dedupe window; D1 unique constraint is the backstop

interface CoordinatorState {
  seen: string[]; // recent ingested session ids (FIFO ring)
  seen_set_size: number;
  watermarks: Record<string, string>; // source -> last ingested ISO datetime
  batches: Record<string, { total: number; done: number; started_at: string }>;
}

const EMPTY: CoordinatorState = { seen: [], seen_set_size: 0, watermarks: {}, batches: {} };

export class IngestCoordinatorDO extends DurableObject<Env> {
  private seenSet: Set<string> | null = null;

  private async state(): Promise<CoordinatorState> {
    return (await this.ctx.storage.get<CoordinatorState>("state")) ?? { ...EMPTY };
  }

  private async loadSet(s: CoordinatorState): Promise<Set<string>> {
    if (!this.seenSet) this.seenSet = new Set(s.seen);
    return this.seenSet;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const s = await this.state();
    const set = await this.loadSet(s);

    // POST /check { ids: [...] } -> { unseen: [...] }
    if (url.pathname === "/check" && request.method === "POST") {
      const { ids } = (await request.json()) as { ids: string[] };
      return Response.json({ unseen: ids.filter((id) => !set.has(id)) });
    }

    // POST /mark { id, source, datetime } -> dedupe write
    if (url.pathname === "/mark" && request.method === "POST") {
      const body = (await request.json()) as { id: string; source: string; datetime: string };
      if (!set.has(body.id)) {
        set.add(body.id);
        s.seen.push(body.id);
        if (s.seen.length > SEEN_CAP) {
          const evicted = s.seen.splice(0, s.seen.length - SEEN_CAP);
          for (const id of evicted) set.delete(id);
        }
        s.seen_set_size = set.size;
        const prev = s.watermarks[body.source];
        if (!prev || body.datetime > prev) s.watermarks[body.source] = body.datetime;
        await this.ctx.storage.put("state", s);
      }
      return Response.json({ ok: true });
    }

    // POST /batch/open { batch_id, total } | /batch/done { batch_id }
    if (url.pathname === "/batch/open" && request.method === "POST") {
      const b = (await request.json()) as { batch_id: string; total: number };
      s.batches[b.batch_id] = { total: b.total, done: 0, started_at: new Date().toISOString() };
      await this.ctx.storage.put("state", s);
      return Response.json({ ok: true });
    }
    if (url.pathname === "/batch/done" && request.method === "POST") {
      const b = (await request.json()) as { batch_id: string };
      const batch = s.batches[b.batch_id];
      if (batch) {
        batch.done += 1;
        if (batch.done >= batch.total) delete s.batches[b.batch_id];
        await this.ctx.storage.put("state", s);
      }
      return Response.json({ ok: true });
    }

    if (url.pathname === "/state") {
      return Response.json({
        seen: s.seen_set_size,
        watermarks: s.watermarks,
        in_flight: s.batches,
      });
    }

    return new Response("not found", { status: 404 });
  }
}
