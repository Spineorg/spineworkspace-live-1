import { NextResponse } from "next/server";
import { fetchGatewayJson, verifyAgenticActor } from "@/lib/gateway-proxy";
import { PLATFORM_RUNTIME_CONTRACT_VERSION } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Strict 3-plane Memory API for Agentic Home:
 * - organization: governed knowledge & promoted organizational truth
 * - personal: actor-private continuity
 * - agentic: working episode/session memory
 *
 * Planes are NEVER merged into one flat list and each carries honest provenance.
 */
export async function GET(request: Request) {
  const verified = await verifyAgenticActor(request);
  if (!verified.ok) return verified.response;

  const { base, authHeaders, actor } = verified.session;
  const [orgRes, personalRes, agenticRes] = await Promise.all([
    fetchGatewayJson(`${base}/api/v1/knowledge`, authHeaders),
    fetchGatewayJson(`${base}/api/v1/continuity-console`, authHeaders),
    fetchGatewayJson(`${base}/api/v1/cognitive/memories`, authHeaders),
  ]);

  return NextResponse.json(
    {
      contractVersion: PLATFORM_RUNTIME_CONTRACT_VERSION,
      generatedAt: new Date().toISOString(),
      identity: actor,
      planes: {
        organization: {
          state: orgRes.ok ? "ok" : "unavailable",
          governanceRule: "Organizational memory writes are confined to governed promotion.",
          items: Array.isArray(orgRes.data?.items)
            ? orgRes.data.items
            : Array.isArray(orgRes.data?.documents)
              ? orgRes.data.documents
              : [],
        },
        personal: {
          state: personalRes.ok ? "ok" : "unavailable",
          governanceRule: "Actor-private continuity plane scoped strictly to the verified principal.",
          data: personalRes.data ?? null,
        },
        agentic: {
          state: agenticRes.ok ? "ok" : "unavailable",
          governanceRule: "Working session/episode memory with TTL and provenance; never authoritative truth.",
          items: Array.isArray(agenticRes.data?.memories)
            ? agenticRes.data.memories
            : Array.isArray(agenticRes.data?.items)
              ? agenticRes.data.items
              : [],
        },
      },
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
