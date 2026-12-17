import { describe, expect, it } from "vitest";
import worker from "./index";
import { buildContextBundle, CONTEXT_BUNDLE_CONTRACT_VERSION } from "./context-bundle";

describe("services/projection Context Bundle API", () => {
  it("builds a deterministic authorized Context Bundle shared across Platform, Agentic Home, MCP, and Workbench", () => {
    const fixedNow = new Date("2026-11-28T12:00:00.000Z");
    const bundle = buildContextBundle(
      {
        tenantId: "tenant-demo",
        workspaceId: "workspace-demo",
        domain: "platform",
        actorId: "user-demo-verification",
        workId: "work-101",
        freshnessSlaSeconds: 600,
        entities: [
          {
            id: "ent-1",
            entityType: "account",
            label: "Acme Corp",
            version: 3,
            updatedAt: "2026-11-28T11:55:00.000Z",
          },
        ],
      },
      fixedNow
    );

    expect(bundle.contractVersion).toBe(CONTEXT_BUNDLE_CONTRACT_VERSION);
    expect(bundle.bundleId).toMatch(/^ctxb_[0-9a-f]{8}$/);
    expect(bundle.surfaces).toEqual(["platform", "agentic-home", "mcp", "workbench"]);
    expect(bundle.expiresAt).toBe("2026-11-28T12:10:00.000Z");
    expect(bundle.provenance).toMatchObject({
      owner: "services/projection",
      authoritative: true,
      entityCount: 1,
    });
  });

  it("serves POST /context-bundle and rejects missing tenant/workspace scope with 400", async () => {
    const badRes = await worker.fetch(
      new Request("https://projection.internal/context-bundle", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ domain: "platform" }),
      }),
      {}
    );
    expect(badRes.status).toBe(400);

    const okRes = await worker.fetch(
      new Request("https://projection.internal/context-bundle", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tenantId: "tenant-demo",
          workspaceId: "workspace-demo",
          domain: "platform",
          workId: "work-42",
        }),
      }),
      {}
    );
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as { ok: boolean; bundle: { bundleId: string; workId: string } };
    expect(body.ok).toBe(true);
    expect(body.bundle.workId).toBe("work-42");
    expect(body.bundle.bundleId).toMatch(/^ctxb_[0-9a-f]{8}$/);
  });
});
