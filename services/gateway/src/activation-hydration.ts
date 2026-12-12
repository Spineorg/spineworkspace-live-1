import { z } from "zod";
import type { ActivationRunDeps, HydrationCoverageReport } from "./activation-run";

const coverageResponse = z.object({
  tenantId: z.string(),
  workspaceId: z.string(),
  bindingId: z.string(),
  domain: z.literal("account"),
  freshnessWindowSeconds: z.number().int().positive(),
  evidence: z.object({
    freshnessAt: z.string().datetime(),
    contextHash: z.string().regex(/^[a-f0-9]{64}$/),
    expiresAt: z.string().datetime(),
  }).nullable(),
});

export async function readActivationHydrationCoverage(
  fetcher: Fetcher | undefined,
  secret: string,
  { tenantId, workspaceId, sourceId, connection }: Parameters<ActivationRunDeps["readHydrationCoverage"]>[0],
): Promise<HydrationCoverageReport> {
  const binding = connection?.hydrationBinding;
  if (!fetcher || !secret || connection?.id !== sourceId || !binding ||
      binding.id !== `nango:hubspot:${tenantId}`) {
    throw new Error("hydration_coverage_source_unavailable");
  }

  const url = new URL("https://pipeline/internal/activation/hydration-coverage");
  url.search = new URLSearchParams({
    tenantId, workspaceId, bindingId: binding.id, notBefore: binding.confirmedAt,
  }).toString();
  const response = await fetcher.fetch(new Request(url, {
    headers: { "x-service-secret": secret },
  }));
  if (!response.ok) throw new Error("hydration_coverage_source_unavailable");

  const report = coverageResponse.parse(await response.json());
  if (report.tenantId !== tenantId || report.workspaceId !== workspaceId || report.bindingId !== binding.id) {
    throw new Error("hydration_coverage_scope_mismatch");
  }
  return {
    freshnessWindowSeconds: report.freshnessWindowSeconds,
    domains: [{
      domain: report.domain,
      requirement: "required",
      sourceIds: [sourceId],
      freshnessAt: report.evidence?.freshnessAt ?? null,
      contextHash: report.evidence?.contextHash ?? null,
      expiresAt: report.evidence?.expiresAt ?? null,
      confidence: null,
    }],
  };
}
