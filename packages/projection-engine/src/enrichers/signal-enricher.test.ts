import { describe, expect, it } from "vitest";

import { SignalEnricher } from "./signal-enricher";

const REQUEST = { tenant_id: "tenant-acme", user_id: "u1" } as any;
const ENTITIES = [{ id: "acct-1" }];

const CANONICAL_ROW = {
  signal_id: "tenant-acme:account:acct-1:acct.escalation_exposure:1.0.0",
  entity_id: "acct-1",
  entity_type: "account",
  kpi_id: "acct.escalation_exposure",
  condition: "threshold_breach",
  severity: "critical",
  lifecycle: "active",
  observed_value: 2,
  explanation: "2 open case(s) meet the escalation threshold.",
  confidence: 0.9,
  coverage: "met",
  quality: "current",
  source_freshness: { support: "2026-09-15T08:00:00Z" },
  valid_until: "2026-09-16T12:00:00Z",
  evidence: ["ticket_1"],
  first_seen_at: "2026-09-15T09:00:00Z",
  last_seen_at: "2026-09-15T11:00:00Z",
  work: {
    work_id: "signal-work:tenant-acme:sig:assign_escalation_owner",
    chain_state: "work_created",
    title: "Assign escalation owner — Acme",
    status: "active",
    priority: "critical",
    owner_id: "priya",
    next_action: "Assign owner",
    verification_state: "pending",
    reconciliation_state: "pending",
  },
};

function fakeSpine(rows: unknown[], ok = true) {
  return {
    fetch: async (_url: string, init?: RequestInit) => {
      if (!ok) return new Response("err", { status: 500 });
      const body = JSON.parse(String(init?.body ?? "{}"));
      expect(body.entity_ids).toEqual(["acct-1"]);
      return new Response(JSON.stringify({ signals: rows }), { status: 200 });
    },
  };
}

describe("SignalEnricher.enrichCanonical", () => {
  it("maps canonical signal rows to Signal with full chain metadata", async () => {
    const e = new SignalEnricher({ SPINE: fakeSpine([CANONICAL_ROW]) });
    const { signals, work } = await e.enrichCanonical(ENTITIES, REQUEST);

    expect(signals).toHaveLength(1);
    const s = signals[0];
    expect(s.id).toBe(CANONICAL_ROW.signal_id);
    expect(s.severity).toBe("critical");
    expect(s.category).toBe("kpi_condition");
    expect(s.metadata?.lifecycle).toBe("active");
    expect(s.metadata?.coverage).toBe("met");
    expect(s.metadata?.quality).toBe("current");
    expect(s.metadata?.kpi_id).toBe("acct.escalation_exposure");
    expect(s.metadata?.work_id).toBe(CANONICAL_ROW.work.work_id);

    expect(work).toHaveLength(1);
    expect(work[0].entity_type).toBe("work");
    expect(work[0].name).toBe("Assign escalation owner — Acme");
    expect(work[0].metadata?.signal_id).toBe(CANONICAL_ROW.signal_id);
    expect(work[0].metadata?.verification_state).toBe("pending");
  });

  it("returns empty when SPINE is not bound — degrades, never fails compose", async () => {
    const e = new SignalEnricher({});
    expect(await e.enrichCanonical(ENTITIES, REQUEST)).toEqual({ signals: [], work: [] });
  });

  it("returns empty on a failed canonical read", async () => {
    const e = new SignalEnricher({ SPINE: fakeSpine([], false) });
    expect(await e.enrichCanonical(ENTITIES, REQUEST)).toEqual({ signals: [], work: [] });
  });

  it("omits work entities for signals without linked work", async () => {
    const e = new SignalEnricher({ SPINE: fakeSpine([{ ...CANONICAL_ROW, work: null }]) });
    const { signals, work } = await e.enrichCanonical(ENTITIES, REQUEST);
    expect(signals).toHaveLength(1);
    expect(work).toHaveLength(0);
  });
});
