import { describe, expect, it } from "vitest";

import {
  parseContextAssemblyDashboard,
  parseContextAssemblyTrace,
} from "./context-assembly-trace.js";

const trace = {
  fetchRunId: "run-1",
  tenantId: "tenant-a",
  principalId: "principal-a",
  status: "assembled" as const,
  latencyMs: 12,
  exclusions: ["memory"],
  configSha: null,
  configAuthority: "unknown",
  startedAt: "2026-08-09T10:00:00.000Z",
  completedAt: "2026-08-09T10:00:00.012Z",
};

describe("parseContextAssemblyDashboard", () => {
  it("drops traces and invalidations that belong to another tenant", () => {
    const parsed = parseContextAssemblyDashboard(
      {
        tenantId: "tenant-a",
        traces: [trace, { ...trace, fetchRunId: "run-b", tenantId: "tenant-b" }],
        invalidations: [
          { eventId: "ev-a", tenantId: "tenant-a", cause: "source", createdAt: trace.startedAt },
          { eventId: "ev-b", tenantId: "tenant-b", cause: "source", createdAt: trace.startedAt },
        ],
      },
      "tenant-a"
    );
    expect(parsed?.traces.map((item) => item.fetchRunId)).toEqual(["run-1"]);
    expect(parsed?.invalidations.map((item) => item.eventId)).toEqual(["ev-a"]);
  });

  it("rejects a dashboard whose tenant does not match the caller", () => {
    expect(parseContextAssemblyDashboard({ tenantId: "tenant-b", traces: [trace] }, "tenant-a")).toBeNull();
  });

  it("rejects a dashboard that omits traces or invalidations arrays", () => {
    expect(parseContextAssemblyDashboard({ tenantId: "tenant-a" }, "tenant-a")).toBeNull();
    expect(
      parseContextAssemblyDashboard({ tenantId: "tenant-a", traces: [trace] }, "tenant-a")
    ).toBeNull();
  });
});

describe("parseContextAssemblyTrace", () => {
  it("rejects a negative latency or unknown status", () => {
    expect(parseContextAssemblyTrace({ ...trace, latencyMs: -1 })).toBeNull();
    expect(parseContextAssemblyTrace({ ...trace, status: "healthy" })).toBeNull();
    expect(parseContextAssemblyTrace(trace)?.status).toBe("assembled");
  });
});
