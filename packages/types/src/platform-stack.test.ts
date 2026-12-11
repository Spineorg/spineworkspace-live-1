import { describe, it, expect } from "vitest";
import { validateSpinePlatformCapabilities } from "./platform-stack";

describe("Cloudflare Native Platform Architecture Stack", () => {
  it("validates a complete holistic Spine environment", () => {
    const completeEnv = {
      DB: {},
      HYPERDRIVE_FORTRESS: { connectionString: "postgres://..." },
      R2_BLOBS: {},
      VECTORIZE_SPINE: {},
      WORKFLOWS: {},
    };

    const status = validateSpinePlatformCapabilities(completeEnv);
    expect(status.hasEdgeStorage).toBe(true);
    expect(status.hasFortressBridge).toBe(true);
    expect(status.hasBlobStorage).toBe(true);
    expect(status.hasVectorSearch).toBe(true);
    expect(status.hasWorkflowOrchestration).toBe(true);
    expect(status.isFullyHolistic).toBe(true);
  });

  it("detects missing Fortress bridge or Blob storage", () => {
    // Only D1 provided — missing Fortress and Blob tiers
    const edgeOnlyEnv = {
      DB: {},
    };

    const status = validateSpinePlatformCapabilities(edgeOnlyEnv);
    expect(status.hasEdgeStorage).toBe(true);
    expect(status.hasFortressBridge).toBe(false);
    expect(status.hasBlobStorage).toBe(false);
    expect(status.isFullyHolistic).toBe(false);
  });

  it("accepts alternative canonical environment variable names", () => {
    const altEnv = {
      SPINE_DB: {},
      DATABASE_URL: "postgres://user:pass@ep-xyz.neon.tech/neondb",
      FILES: {},
      VECTOR_INDEX: {},
      PIPELINE: {},
    };

    const status = validateSpinePlatformCapabilities(altEnv);
    expect(status.hasEdgeStorage).toBe(true);
    expect(status.hasFortressBridge).toBe(true);
    expect(status.hasBlobStorage).toBe(true);
    expect(status.hasVectorSearch).toBe(true);
    expect(status.hasWorkflowOrchestration).toBe(true);
    expect(status.isFullyHolistic).toBe(true);
  });
});
