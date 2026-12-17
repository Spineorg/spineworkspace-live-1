import { NextResponse } from "next/server";
import { fetchGatewayJson, verifyAgenticActor } from "@/lib/gateway-proxy";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Authoritative Context Bundle endpoint for Agentic Home.
 * Delegates strictly to Gateway POST /api/v1/projections/context-bundle
 * (`2026-11-28.context-bundle.v1`); never trusts caller-supplied tenant/workspace IDs.
 */
export async function POST(request: Request) {
  const verified = await verifyAgenticActor(request);
  if (!verified.ok) return verified.response;

  const body = (await request.json().catch(() => ({}))) as {
    domain?: unknown;
    workId?: unknown;
    sourceVersion?: unknown;
    freshnessSlaSeconds?: unknown;
    dependencies?: unknown;
  };

  const upstream = await fetchGatewayJson(
    `${verified.session.base}/api/v1/projections/context-bundle`,
    {
      ...verified.session.authHeaders,
      "content-type": "application/json",
    },
    {
      method: "POST",
      body: JSON.stringify({
        domain: typeof body.domain === "string" ? body.domain : undefined,
        workId: typeof body.workId === "string" ? body.workId : undefined,
        sourceVersion: typeof body.sourceVersion === "string" ? body.sourceVersion : undefined,
        freshnessSlaSeconds:
          typeof body.freshnessSlaSeconds === "number" ? body.freshnessSlaSeconds : undefined,
        dependencies: Array.isArray(body.dependencies) ? body.dependencies : undefined,
      }),
    }
  );

  if (!upstream.ok) {
    return NextResponse.json(
      {
        error: upstream.status === 403 ? "domain_not_permitted" : "context_bundle_unavailable",
        upstreamStatus: upstream.status,
        detail: upstream.data,
      },
      { status: upstream.status >= 400 ? upstream.status : 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(upstream.data, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
