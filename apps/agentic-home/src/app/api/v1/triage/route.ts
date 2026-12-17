import { NextResponse } from "next/server";
import { fetchGatewayJson, verifyAgenticActor } from "@/lib/gateway-proxy";
import { PLATFORM_RUNTIME_CONTRACT_VERSION } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Authoritative Triage, Proposals, Executions & Traces endpoint for Agentic Home.
 * Preserves Twin Law: Proposed != Approved != Dispatched != Verified Readback.
 */
export async function GET(request: Request) {
  const verified = await verifyAgenticActor(request);
  if (!verified.ok) return verified.response;

  const { base, authHeaders, actor } = verified.session;
  const [approvalsRes, pipelineRes] = await Promise.all([
    fetchGatewayJson(`${base}/api/v1/govern/approvals`, authHeaders),
    fetchGatewayJson(`${base}/api/v1/pipeline-console`, authHeaders),
  ]);

  const proposals = Array.isArray(approvalsRes.data?.proposals) ? approvalsRes.data.proposals : [];
  const runs = Array.isArray(pipelineRes.data?.runs) ? pipelineRes.data.runs : [];

  return NextResponse.json(
    {
      contractVersion: PLATFORM_RUNTIME_CONTRACT_VERSION,
      generatedAt: new Date().toISOString(),
      identity: actor,
      provenance: {
        approvals: approvalsRes.ok ? "gateway-live" : "degraded",
        executions: pipelineRes.ok ? "gateway-live" : "degraded",
        verificationRule: "Provider acknowledgement is never recorded as verified completion.",
      },
      pendingProposals: proposals,
      recentRuns: runs,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
