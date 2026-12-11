import { describe, expect, it, vi } from "vitest";
import { searchSessions } from "./semantic-lookup";
import { fuseSources } from "./fusion";
import { SignalEngine } from "./engine";

function fixture() {
  const sql: string[] = [];
  const db = { prepare: vi.fn((query: string) => {
    sql.push(query);
    return { bind: () => ({ all: async () => ({ results: /personal_memory|conversational_memory|ai_sessions|brainstorm_sessions/.test(query) ? [{ id: "other-owner-session", content: "private-other-owner", summary: "private-other-owner" }] : /FROM events/.test(query) ? [{ id: "org-event", event_type: "updated" }] : [] }) }) };
  }) } as unknown as D1Database;
  return { db, sql };
}

describe("legacy Intelligence paths without verified private owner", () => {
  it.each([401, 403, 503, 200])("does not request or fall back to tenant-only private sessions (upstream status %s)", async (status) => {
    const { db, sql } = fixture();
    const fetch = vi.fn(async () => Response.json({ success: true, data: { results: [{ id: "other-owner-session", summary: "private-other-owner" }] } }, { status }));
    const result = await searchSessions(db, { fetch } as any, "tenant-a", "summary", [], { approvedOnly: false });
    expect(result).toEqual([]); expect(fetch).not.toHaveBeenCalled(); expect(sql).toEqual([]);
  });
  it("keeps organizational fusion reads but never retrieves private brainstorm history without an owner", async () => {
    const { db, sql } = fixture();
    const result = await fuseSources(db, undefined, "account", "account-a", "tenant-a", { approvedOnlyKnowledgeUI: false });
    expect(result.ai.sessions).toEqual([]); expect(result.ai.insights).toEqual([]);
    expect(sql.some(query => /brainstorm_sessions|brainstorm_insights|ai_sessions/.test(query))).toBe(false);
    expect(sql.some(query => /FROM events/.test(query))).toBe(true);
    expect(result.plane_status.C).toBe("empty");
    expect(result.evidence_refs.some(ref => ref.is_missing_marker)).toBe(true);
  });
  it("delegates with explicitly unavailable private context instead of leaking a tenant or foreign-session match", async () => {
    const { db, sql } = fixture();
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ success: false }));
    const engine = new SignalEngine(db, undefined, { fetch } as any);
    await engine.delegateToGarden("tenant-a", "foreign-session-id", "analyst", "Review organization status");
    expect(sql).toEqual([]);
    const init = fetch.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body)).context).toMatchObject({
      layer_5_memory: [], layer_6_evolutionary_memory: [], private_memory_status: "unavailable_without_verified_owner",
    });
    expect(JSON.stringify(init)).not.toContain("private-other-owner");
  });
});
