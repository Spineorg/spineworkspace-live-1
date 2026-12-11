import { expect, it } from "vitest";
import { parseContinuityConsoleEvidence } from "@spineworkspace/contracts";
import { handleContinuityConsole } from "./continuity-console";
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "actor-a" };
it("requires exact private authority and refuses missing current owner storage", async () => {
  const request = (headers: Record<string, string> = {}) => new Request("https://pipeline/internal/console/continuity", { headers: { "x-service-secret": "fixture", "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId, "x-actor-id": scope.principalId, "x-actor-role": "member", ...headers } });
  expect((await handleContinuityConsole(request({ "x-service-secret": "", "cf-worker": "fake" }), { SERVICE_SECRET: "fixture" })).status).toBe(403);
  expect((await handleContinuityConsole(request({ "x-actor-role": "guest" }), { SERVICE_SECRET: "fixture" })).status).toBe(403);
  expect((await handleContinuityConsole(request(), { SERVICE_SECRET: "fixture" })).status).toBe(503);
});
it("accepts only an explicit scoped empty owner result", () => {
  const evidence = { version: "continuity-console.v1", scope, observedAt: "2026-11-10T12:00:00Z", runs: [], truncated: false };
  expect(parseContinuityConsoleEvidence(evidence, scope)).toEqual(evidence);
  expect(parseContinuityConsoleEvidence(evidence, { ...scope, principalId: "other" })).toBeNull(); expect(parseContinuityConsoleEvidence({}, scope)).toBeNull();
});
