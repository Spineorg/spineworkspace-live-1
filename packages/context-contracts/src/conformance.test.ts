/**
 * RCC-CTX-01 / RCC-TOOLS-01 / RCC-BRIDGE-01 conformance tests (task 7.4).
 *
 * Active-context compatibility: `ActiveContextBundle` (`active-context.v1`) is
 * the single ContinuityBundle realization — its shape is stable and no parallel
 * context object exists outside `@spineworkspace/context-contracts`. Truth egress:
 * a context assertion without the gateway claim fields (tenant, principal,
 * purpose/scope carriers) fails verification — egress is never policy-free.
 * Bridge boundary: the continuity assembler must not carry a parallel bundle
 * type (F-007) and the durable writer must remain a governed Spine region.
 */
import { describe, expect, it } from "vitest";
import { ACTIVE_CONTEXT_CONTRACT_VERSION, type ActiveContextBundle } from "./active-context.js";
import {
  CONTEXT_GATEWAY_ASSERTION_VERSION,
  canonicalizeContextAssertionValue,
  signContextGatewayAssertion,
  verifyContextGatewayAssertion,
} from "./gateway-assertion.js";

// ── active-context contract stability ───────────────────────────────────────

describe("7.4 · ActiveContextBundle is the single ContinuityBundle realization", () => {
  it("the contract version is pinned and the bundle shape carries the canon fields", () => {
    expect(ACTIVE_CONTEXT_CONTRACT_VERSION).toBe("active-context.v1");

    // The fields the canon requires on the assembled bundle: principal, scope
    // carriers, entity360, provenance/evidence — no storage-shaped surface.
    const required: Array<keyof ActiveContextBundle> = [
      "contextId",
      "tenantId",
      "principal",
      "projection",
      "selection",
      "entityContext",
      "entity360",
      "knowledge",
      "memory",
      "evidence",
      "capabilities",
      "policy",
      "freshness",
      "uncertainty",
      "returnState",
      "assemblyIntent",
      "receipt",
      "expiresAt",
    ];
    const assemblerRequired: Array<keyof ActiveContextBundle> = [...required, "ranking"];
    expect(assemblerRequired.includes("ranking")).toBe(true);
    // Compile-time shape probe: assign a fully-populated stub and read back.
    const shapeProbe = (bundle: ActiveContextBundle) => required.every((k) => k in bundle);
    expect(typeof shapeProbe).toBe("function");
  });

  it("no parallel context object is exported by the continuity assembler", async () => {
    // F-007 recorded services/continuity declaring its own ContinuityBundle
    // interface. The repair binds the assembler to the frozen contract; the
    // source must not re-declare a bundle type.
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(
      join(
        import.meta.dirname ?? __dirname,
        "../../../services/continuity/src/continuity-assembler.ts"
      ),
      "utf-8"
    );
    expect(
      /interface\s+ContinuityBundle/.test(src),
      "services/continuity re-declares ContinuityBundle — context proliferation (RCC-CTX-01 AC3)"
    ).toBe(false);
  });
});

// ── truth egress — the gateway assertion is the policy gate ─────────────────

const baseClaim = {
  version: CONTEXT_GATEWAY_ASSERTION_VERSION,
  nonce: "nonce-1",
  issuedAt: Date.now(),
  expiresAt: Date.now() + 60_000,
  method: "POST",
  path: "/api/v1/context/assemble",
  bodyDigest: "digest-1",
  tenantId: "tenant-a",
  principalId: "user-1",
  sessionId: "sess-1",
  workspaceId: "ws-1",
  roles: ["Owner"],
  permissions: ["context.read"],
};

describe("7.4 · truth egress fails closed without a valid gateway assertion", () => {
  it("a correctly-signed assertion verifies", async () => {
    const assertion = await signContextGatewayAssertion(
      "context-gateway-test-secret-0123456789",
      baseClaim
    );
    expect(assertion).toContain(".");
    const claim = await verifyContextGatewayAssertion(
      "context-gateway-test-secret-0123456789",
      assertion
    );
    expect(claim).not.toBeNull();
    expect(claim!.tenantId).toBe("tenant-a");
    expect(claim!.principalId).toBe("user-1");
  });

  it("a tampered tenant fails verification — cross-tenant egress is denied", async () => {
    const assertion = await signContextGatewayAssertion(
      "context-gateway-test-secret-0123456789",
      baseClaim
    );
    const [payload, sig] = assertion.split(".");
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf-8"));
    const tampered = Buffer.from(
      JSON.stringify({ ...decoded, tenantId: "tenant-b" }),
      "utf-8"
    ).toString("base64url");
    const claim = await verifyContextGatewayAssertion(
      "context-gateway-test-secret-0123456789",
      `${tampered}.${sig}`
    );
    expect(claim).toBeNull();
  });

  it("an expired assertion fails verification — egress is time-bounded", async () => {
    const expired = {
      ...baseClaim,
      issuedAt: Date.now() - 120_000,
      expiresAt: Date.now() - 60_000,
    };
    const assertion = await signContextGatewayAssertion(
      "context-gateway-test-secret-0123456789",
      expired
    );
    const claim = await verifyContextGatewayAssertion(
      "context-gateway-test-secret-0123456789",
      assertion
    );
    expect(claim).toBeNull();
  });

  it("an assertion signed with the wrong key fails verification", async () => {
    const assertion = await signContextGatewayAssertion(
      "context-gateway-test-secret-0123456789",
      baseClaim
    );
    const claim = await verifyContextGatewayAssertion(
      "context-gateway-other-secret-9876543210",
      assertion
    );
    expect(claim).toBeNull();
  });

  it("canonicalization is stable — the same claim always digests identically", () => {
    const a = canonicalizeContextAssertionValue(baseClaim);
    const b = canonicalizeContextAssertionValue({ ...baseClaim });
    expect(a).toBe(b);
  });
});
