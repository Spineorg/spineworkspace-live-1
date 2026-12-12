import { describe, expect, it } from "vitest";

import {
  createChildSpan,
  createTraceparent,
  formatTraceLog,
  formatTraceLogPrefix,
  generateSpanId,
  generateTraceId,
  injectTraceContextToHeaders,
  isValidSpanId,
  isValidTraceId,
  normalizeToTraceId,
  parseBaggage,
  parseTraceparent,
  resolveMultiTenantTraceContext,
  serializeBaggage,
  toStructuredTraceLog,
  type MultiTenantTraceContext,
} from "./multi-tenant-tracing";

describe("Multi-Tenant Distributed Tracing & W3C Baggage", () => {
  describe("Cryptographic ID Generation & Validation", () => {
    it("generates valid 32-hex trace IDs and 16-hex span IDs", () => {
      const traceId = generateTraceId();
      expect(traceId).toHaveLength(32);
      expect(isValidTraceId(traceId)).toBe(true);

      const spanId = generateSpanId();
      expect(spanId).toHaveLength(16);
      expect(isValidSpanId(spanId)).toBe(true);
    });

    it("rejects invalid trace IDs (all zeros, wrong length, non-hex)", () => {
      expect(isValidTraceId("00000000000000000000000000000000")).toBe(false);
      expect(isValidTraceId("4bf92f3577b34da6a3ce929d0e0e473")).toBe(false); // 31 chars
      expect(isValidTraceId("4bf92f3577b34da6a3ce929d0e0e4736a")).toBe(false); // 33 chars
      expect(isValidTraceId("4bf92f3577b34da6a3ce929d0e0e473z")).toBe(false); // non-hex
      expect(isValidTraceId(null)).toBe(false);
      expect(isValidTraceId("")).toBe(false);
    });

    it("rejects invalid span IDs (all zeros, wrong length, non-hex)", () => {
      expect(isValidSpanId("0000000000000000")).toBe(false);
      expect(isValidSpanId("00f067aa0ba902b")).toBe(false); // 15 chars
      expect(isValidSpanId("00f067aa0ba902b70")).toBe(false); // 17 chars
      expect(isValidSpanId("00f067aa0ba902bg")).toBe(false); // non-hex
      expect(isValidSpanId(undefined)).toBe(false);
    });

    it("normalizes UUID strings to 32-hex trace IDs", () => {
      const uuid = "4bf92f35-77b3-4da6-a3ce-929d0e0e4736";
      const normalized = normalizeToTraceId(uuid);
      expect(normalized).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
      expect(isValidTraceId(normalized)).toBe(true);
    });
  });

  describe("W3C Traceparent Header Parsing & Creation", () => {
    it("parses valid W3C traceparent header", () => {
      const header = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
      const parsed = parseTraceparent(header);
      expect(parsed).not.toBeNull();
      expect(parsed?.version).toBe("00");
      expect(parsed?.traceId).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
      expect(parsed?.spanId).toBe("00f067aa0ba902b7");
      expect(parsed?.sampled).toBe(true);
    });

    it("parses unsampled flag 00 correctly", () => {
      const header = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00";
      const parsed = parseTraceparent(header);
      expect(parsed?.sampled).toBe(false);
    });

    it("rejects invalid traceparents per W3C specification", () => {
      // All zeros trace ID
      expect(
        parseTraceparent("00-00000000000000000000000000000000-00f067aa0ba902b7-01")
      ).toBeNull();
      // All zeros span ID
      expect(
        parseTraceparent("00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01")
      ).toBeNull();
      // Invalid version ff
      expect(
        parseTraceparent("ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01")
      ).toBeNull();
      // Malformed format
      expect(parseTraceparent("invalid-header")).toBeNull();
      expect(parseTraceparent(null)).toBeNull();
    });

    it("creates standard W3C traceparent strings", () => {
      const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
      const spanId = "00f067aa0ba902b7";
      const tp = createTraceparent(traceId, spanId, true);
      expect(tp).toBe("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01");
    });
  });

  describe("W3C Baggage Header Parsing & Serialization", () => {
    it("parses baggage key-value pairs with URL decoding and properties", () => {
      const baggage = "tenant.id=tenant-123,workspace.id=ws-456,user.id=user%2042;prop=foo";
      const parsed = parseBaggage(baggage);
      expect(parsed["tenant.id"]).toBe("tenant-123");
      expect(parsed["workspace.id"]).toBe("ws-456");
      expect(parsed["user.id"]).toBe("user 42");
    });

    it("serializes baggage key-value pairs with URL encoding", () => {
      const serialized = serializeBaggage({
        "tenant.id": "tenant-123",
        "workspace.id": "ws-456",
        "user.id": "user 42",
      });
      expect(serialized).toContain("tenant.id=tenant-123");
      expect(serialized).toContain("workspace.id=ws-456");
      expect(serialized).toContain("user.id=user%2042");
    });
  });

  describe("Multi-Tenant Correlation Hierarchy & Context Resolution", () => {
    it("resolves context from baggage and traceparent headers", () => {
      const headers = new Headers();
      headers.set("traceparent", "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01");
      headers.set(
        "baggage",
        "tenant.id=tenant-acme,workspace.id=ws-prod,user.id=user-42,connector.id=hubspot,account.id=CRMA12345"
      );

      const ctx = resolveMultiTenantTraceContext({ headers });
      expect(ctx.traceId).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
      expect(ctx.parentId).toBe("00f067aa0ba902b7");
      expect(ctx.tenantId).toBe("tenant-acme");
      expect(ctx.workspaceId).toBe("ws-prod");
      expect(ctx.principalId).toBe("user-42");
      expect(ctx.connectorId).toBe("hubspot");
      expect(ctx.accountId).toBe("CRMA12345");
    });

    it("falls back to trust headers if baggage is missing", () => {
      const headers = new Headers();
      headers.set("x-correlation-id", "4bf92f35-77b3-4da6-a3ce-929d0e0e4736");
      headers.set("x-tenant-id", "tenant-legacy");
      headers.set("x-workspace-id", "ws-legacy");
      headers.set("x-user-id", "user-legacy");

      const ctx = resolveMultiTenantTraceContext({ headers });
      expect(ctx.traceId).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
      expect(ctx.tenantId).toBe("tenant-legacy");
      expect(ctx.workspaceId).toBe("ws-legacy");
      expect(ctx.principalId).toBe("user-legacy");
    });

    it("explicit input values take precedence over baggage and headers", () => {
      const headers = new Headers({
        "x-tenant-id": "header-tenant",
        baggage: "tenant.id=baggage-tenant,user.id=baggage-user",
      });

      const ctx = resolveMultiTenantTraceContext({
        headers,
        tenantId: "explicit-tenant",
        principalId: "explicit-user",
      });

      expect(ctx.tenantId).toBe("explicit-tenant");
      expect(ctx.principalId).toBe("explicit-user");
    });
  });

  describe("Child Span Generation & Header Injection", () => {
    it("creates child span preserving traceId and setting parentId", () => {
      const parentCtx: MultiTenantTraceContext = {
        traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
        spanId: "1111222233334444",
        tenantId: "tenant-acme",
        workspaceId: "ws-prod",
        principalId: "user-42",
      };

      const child = createChildSpan(parentCtx);
      expect(child.traceId).toBe(parentCtx.traceId);
      expect(child.parentId).toBe("1111222233334444");
      expect(child.spanId).not.toBe(parentCtx.spanId);
      expect(child.tenantId).toBe(parentCtx.tenantId);
      expect(child.workspaceId).toBe(parentCtx.workspaceId);
      expect(child.principalId).toBe(parentCtx.principalId);
    });

    it("injects traceparent, baggage, and trust headers into outgoing request", () => {
      const ctx: MultiTenantTraceContext = {
        traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
        spanId: "00f067aa0ba902b7",
        tenantId: "tenant-acme",
        workspaceId: "ws-prod",
        principalId: "user-42",
        connectorId: "hubspot",
        accountId: "CRMA12345",
      };

      const headers = new Headers();
      injectTraceContextToHeaders(headers, ctx);

      expect(headers.get("traceparent")).toBe(
        "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
      );
      expect(headers.get("x-correlation-id")).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
      expect(headers.get("x-tenant-id")).toBe("tenant-acme");
      expect(headers.get("x-workspace-id")).toBe("ws-prod");
      expect(headers.get("x-user-id")).toBe("user-42");

      const baggage = parseBaggage(headers.get("baggage"));
      expect(baggage["tenant.id"]).toBe("tenant-acme");
      expect(baggage["workspace.id"]).toBe("ws-prod");
      expect(baggage["user.id"]).toBe("user-42");
      expect(baggage["principal.id"]).toBe("user-42");
      expect(baggage["connector.id"]).toBe("hubspot");
      expect(baggage["account.id"]).toBe("CRMA12345");
    });
  });

  describe("Log Formatting Mandate", () => {
    it("formats the exact canonical 5-tier correlation log prefix", () => {
      const ctx: MultiTenantTraceContext = {
        traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
        spanId: "00f067aa0ba902b7",
        tenantId: "abc123",
        workspaceId: "xyz789",
        principalId: "user42",
        connectorId: "hubspot",
        accountId: "CRMA12345",
      };

      const prefix = formatTraceLogPrefix(ctx);
      expect(prefix).toBe(
        "trace_id=4bf92f3577b34da6a3ce929d0e0e4736 tenant.id=abc123 workspace.id=xyz789 user.id=user42 connector.id=hubspot account.id=CRMA12345"
      );

      const logLine = formatTraceLog(ctx, "Dispatching sync operation");
      expect(logLine).toBe(
        "trace_id=4bf92f3577b34da6a3ce929d0e0e4736 tenant.id=abc123 workspace.id=xyz789 user.id=user42 connector.id=hubspot account.id=CRMA12345 Dispatching sync operation"
      );
    });

    it("omits missing optional identifiers while preserving order", () => {
      const ctx: MultiTenantTraceContext = {
        traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
        spanId: "00f067aa0ba902b7",
        tenantId: "abc123",
        principalId: "user42",
      };

      const prefix = formatTraceLogPrefix(ctx);
      expect(prefix).toBe(
        "trace_id=4bf92f3577b34da6a3ce929d0e0e4736 tenant.id=abc123 user.id=user42"
      );
    });

    it("emits structured JSON telemetry with both flat and nested attributes", () => {
      const ctx: MultiTenantTraceContext = {
        traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
        spanId: "00f067aa0ba902b7",
        tenantId: "abc123",
        workspaceId: "xyz789",
        principalId: "user42",
        connectorId: "hubspot",
        accountId: "CRMA12345",
      };

      const structured = toStructuredTraceLog(ctx, "Operation completed", { durationMs: 142 });
      expect(structured.trace_id).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
      expect(structured.tenant_id).toBe("abc123");
      expect(structured["tenant.id"]).toBe("abc123");
      expect(structured["workspace.id"]).toBe("xyz789");
      expect(structured["user.id"]).toBe("user42");
      expect(structured["connector.id"]).toBe("hubspot");
      expect(structured["account.id"]).toBe("CRMA12345");
      expect(structured.message).toBe("Operation completed");
      expect(structured.durationMs).toBe(142);
    });
  });
});
