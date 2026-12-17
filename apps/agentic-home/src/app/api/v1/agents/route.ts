import { NextResponse } from "next/server";
import { fetchGatewayJson, verifyAgenticActor } from "@/lib/gateway-proxy";
import { PLATFORM_RUNTIME_CONTRACT_VERSION, SPINE_MARKETPLACE_REPO_URL } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Authoritative Agents, Capabilities & Assets view for Agentic Home.
 * Joins Gateway /api/v1/agents, /api/v1/capabilities, and /api/v1/capabilities/assets
 * with explicit per-source provenance (never fabricates agent or capability records).
 */
export async function GET(request: Request) {
  const verified = await verifyAgenticActor(request);
  if (!verified.ok) return verified.response;

  const { base, authHeaders, actor } = verified.session;
  const [agentsRes, capabilitiesRes, assetsRes] = await Promise.all([
    fetchGatewayJson(`${base}/api/v1/agents`, authHeaders),
    fetchGatewayJson(`${base}/api/v1/capabilities`, authHeaders),
    fetchGatewayJson(`${base}/api/v1/capabilities/assets`, authHeaders),
  ]);

  const agents = Array.isArray(agentsRes.data?.agents) ? agentsRes.data.agents : [];
  const capabilities = Array.isArray(capabilitiesRes.data?.capabilities)
    ? capabilitiesRes.data.capabilities
    : [];
  const activatedBindings = Array.isArray(assetsRes.data?.activatedBindings)
    ? assetsRes.data.activatedBindings
    : [];

  return NextResponse.json(
    {
      contractVersion: PLATFORM_RUNTIME_CONTRACT_VERSION,
      generatedAt: new Date().toISOString(),
      identity: actor,
      provenance: {
        agents: agentsRes.ok ? "gateway-live" : "degraded",
        capabilities: capabilitiesRes.ok ? "gateway-live" : "degraded",
        assets: assetsRes.ok ? "gateway-live" : "degraded",
        marketplaceCatalog: SPINE_MARKETPLACE_REPO_URL,
      },
      agents,
      capabilities,
      activatedBindings,
      catalogSummary: assetsRes.data?.catalogSummary ?? null,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
