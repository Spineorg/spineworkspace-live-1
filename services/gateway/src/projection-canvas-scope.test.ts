import { describe, expect, it } from "vitest";
import {
  applyWorkScope,
  membershipTeamIds,
  mergePendingProposals,
  navigationSummaryFromWorkbench,
  scopeFilter,
} from "./projection-canvas";

describe("membershipTeamIds", () => {
  it("reads team_id and team_ids, deduped", () => {
    expect(membershipTeamIds({ team_id: "t1", team_ids: ["t1", "t2"] })).toEqual(["t1", "t2"]);
  });
  it("returns [] for non-record and missing fields", () => {
    expect(membershipTeamIds(null)).toEqual([]);
    expect(membershipTeamIds({ other: 1 })).toEqual([]);
  });
  it("drops non-string team_ids entries", () => {
    expect(membershipTeamIds({ team_ids: ["t1", 7, null] })).toEqual(["t1"]);
  });
});

describe("scopeFilter", () => {
  const principal = "user-1";
  it("personal: owner_id or assignee match", () => {
    expect(scopeFilter({ metadata: { owner_id: "user-1" } }, { scope: "personal" }, principal)).toBe(true);
    expect(scopeFilter({ assignee: "user-1" }, { scope: "personal" }, principal)).toBe(true);
    expect(scopeFilter({ metadata: { owner_id: "user-2" } }, { scope: "personal" }, principal)).toBe(false);
    expect(scopeFilter({}, { scope: "personal" }, principal)).toBe(false);
  });
  it("personal: private entity only when self-owned", () => {
    expect(
      scopeFilter({ metadata: { visibility: "private", owner_id: "user-1" } }, { scope: "personal" }, principal)
    ).toBe(true);
    expect(
      scopeFilter({ metadata: { visibility: "private", owner_id: "user-2" } }, { scope: "personal" }, principal)
    ).toBe(false);
  });
  it("team: team_id must match the authorized teamId", () => {
    const scope = { scope: "team" as const, teamId: "t9" };
    expect(scopeFilter({ metadata: { team_id: "t9" } }, scope, principal)).toBe(true);
    expect(scopeFilter({ metadata: { team_id: "t8" } }, scope, principal)).toBe(false);
  });
  it("organization: admits everything except others' private records", () => {
    expect(scopeFilter({ metadata: { owner_id: "user-2" } }, { scope: "organization" }, principal)).toBe(true);
    expect(
      scopeFilter({ metadata: { visibility: "private", owner_id: "user-2" } }, { scope: "organization" }, principal)
    ).toBe(false);
    expect(
      scopeFilter({ metadata: { visibility: "private", owner_id: "user-1" } }, { scope: "organization" }, principal)
    ).toBe(true);
  });
});

describe("applyWorkScope", () => {
  const body = {
    workbench: {
      entities: {
        work: [
          { metadata: { owner_id: "user-1" } },
          { metadata: { owner_id: "user-2" } },
        ],
      },
      tasks: [{ assignee: "user-1" }, { assignee: "user-2" }],
      signals: [{ metadata: { owner_id: "user-2" } }],
      twinContext: { entities: [{ assignee: "user-1" }], recent_proposals: [] },
      other: "kept",
    },
  };
  it("personal filters work/tasks/signals to the principal", () => {
    const out = applyWorkScope(body, { scope: "personal" }, "user-1") as typeof body;
    expect(out.workbench.entities.work).toHaveLength(1);
    expect(out.workbench.tasks).toHaveLength(1);
    expect(out.workbench.signals).toHaveLength(0);
    expect(out.workbench.twinContext.entities).toHaveLength(1);
    expect(out.workbench.twinContext.recent_proposals).toEqual([]);
    expect(out.workbench.other).toBe("kept");
  });
  it("returns body untouched when workbench shape is absent", () => {
    expect(applyWorkScope({ nope: 1 }, { scope: "team", teamId: "t" }, "u")).toEqual({ nope: 1 });
  });
});

describe("mergePendingProposals", () => {
  it("replaces recent_proposals inside twinContext, preserving siblings", () => {
    const body = {
      workbench: {
        twinContext: { recent_proposals: [], entities: [{ id: "e1" }] },
        entities: {},
      },
    };
    const proposals = [{ id: "ap-1", status: "pending" }];
    const out = mergePendingProposals(body, proposals) as {
      workbench: { twinContext: { recent_proposals: unknown[]; entities: unknown[] } };
    };
    expect(out.workbench.twinContext.recent_proposals).toEqual(proposals);
    expect(out.workbench.twinContext.entities).toEqual([{ id: "e1" }]);
  });
  it("empty proposals leave body untouched (no fabricated list)", () => {
    const body = { workbench: { twinContext: { recent_proposals: [{ id: "x" }] } } };
    expect(mergePendingProposals(body, [])).toEqual(body);
  });
});

describe("navigationSummaryFromWorkbench", () => {
  it("counts pending proposals, unread signals, non-closed work", () => {
    const wb = {
      twinContext: {
        recent_proposals: [{ status: "pending" }, { status: "approved" }, { status: "pending" }],
      },
      entities: {
        work: [{ status: "open" }, { status: "completed" }, { status: "in_progress" }],
      },
      signals: [{ read: false }, { read: true }, {}],
      composed_at: "2026-10-10T00:00:00Z",
    };
    expect(navigationSummaryFromWorkbench(wb)).toEqual({
      pendingApprovals: 2,
      unreadNotifications: 2,
      openWork: 2,
      asOf: "2026-10-10T00:00:00Z",
    });
  });
  it("null workbench → null summary", () => {
    expect(navigationSummaryFromWorkbench(null)).toBeNull();
  });
});
