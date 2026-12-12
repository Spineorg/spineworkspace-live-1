import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetGovernedExecutionPreview } from "../../../packages/database/src/governed-execution";
import { resetOrganizationMemoryPreview } from "../../../packages/database/src/organization-memory";
import { ingestKimiHostObservation, observationPlanHash } from "./services/kimi-observation";
import type { KimiHostObservationInput } from "../../../contracts/ingestion";

const scope = { tenantId: "tenant-development", workspaceId: "workspace-development" };
const baseInput: KimiHostObservationInput = {
  provider: "github",
  providerObjectId: "blob_test_123",
  title: "Kimi host connectivity fixture",
  body: "Synthetic host-to-Workbench evidence. No production or tenant data is represented.",
  sourceRevision: "blob_test_123",
  planHash: "sha256:placeholder",
  readback: "matched",
  evidenceRefs: ["https://github.com/SpineInnovTech/spineworkspace-live-1/blob/main/docs/host-tests/kimi-workbench-fixture.md"],
};

beforeEach(() => {
  resetGovernedExecutionPreview();
  resetOrganizationMemoryPreview();
  process.env.GOVERNED_EXECUTION_PREVIEW = "1";
  process.env.GOVERNED_EXECUTION_PERSISTENCE = "memory";
  process.env.ORGANIZATION_MEMORY_PREVIEW = "1";
  process.env.ORGANIZATION_MEMORY_PERSISTENCE = "memory";
  delete process.env.REPLIT_DEPLOYMENT;
});

afterEach(() => {
  delete process.env.GOVERNED_EXECUTION_PREVIEW;
  delete process.env.GOVERNED_EXECUTION_PERSISTENCE;
  delete process.env.ORGANIZATION_MEMORY_PREVIEW;
  delete process.env.ORGANIZATION_MEMORY_PERSISTENCE;
});

describe("Kimi host observation connector", () => {
  it("admits source evidence into pending review and projects it into Workbench without canonical promotion", async () => {
    const input = { ...baseInput, planHash: observationPlanHash(scope, baseInput) };
    const result = await ingestKimiHostObservation(scope, input);
    expect(result.state).toBe("pending_governed_review");
    expect(result.host).toBe("kimi");
    expect(result.canonicalWrite).toBe("not_permitted");
    expect(result.projection.recentEvents[0].payload).toMatchObject({
      name: baseInput.title,
      body: baseInput.body,
      host: "kimi",
      state: "pending_governed_review",
      readback: "matched",
      dispatched: false,
      sourceRevision: baseInput.sourceRevision,
    });
    expect(result.projection.recentEvents[0].evidence).toBe("observed");
    expect(result.journal.outboundWriteTriggered).toBe(false);
  });

  it("deduplicates the same provider object without adding a second memory event", async () => {
    const input = { ...baseInput, planHash: observationPlanHash(scope, baseInput) };
    const first = await ingestKimiHostObservation(scope, input);
    const second = await ingestKimiHostObservation(scope, input);
    expect(second.state).toBe("deduplicated");
    expect(second.projection.revision).toBe(first.projection.revision);
    expect(second.journal.duplicatePrevented).toBe(true);
  });

  it("rejects a changed observation hash and an unavailable host connection", async () => {
    await expect(ingestKimiHostObservation(scope, baseInput)).rejects.toThrow("observation_plan_mismatch");
    const unavailable = { ...baseInput, provider: "mailchimp" as const, planHash: observationPlanHash(scope, { ...baseInput, provider: "mailchimp" }) };
    await expect(ingestKimiHostObservation(scope, unavailable)).rejects.toThrow("host_connection_unavailable");
  });

  it("serves the observation through the real REST boundary", async () => {
    process.env.NODE_ENV = "test";
    const { default: app } = await import("./boot");
    const input = { ...baseInput, planHash: observationPlanHash(scope, baseInput) };
    const response = await app.request("/api/ingestion/kimi-observation", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    expect(response.status).toBe(201);
    const body = await response.json() as { state: string; canonicalWrite: string; projection: { recentEvents: { payload: { body: string; host: string } }[] } };
    expect(body.state).toBe("pending_governed_review");
    expect(body.canonicalWrite).toBe("not_permitted");
    expect(body.projection.recentEvents[0].payload.body).toBe(baseInput.body);
    expect(body.projection.recentEvents[0].payload.host).toBe("kimi");
  }, 15_000);
});
