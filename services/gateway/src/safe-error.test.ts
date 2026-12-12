import { afterEach, describe, expect, it, vi } from "vitest";

import { routeAuthRequest } from "./auth";
import gateway from "./index";
import { internalErrorResponse, resolveCorrelationId } from "./lib/safe-error";

const SECRET_DETAIL = "db password=hunter2 at /Users/dev/spine/services/gateway/src/index.ts:42:7";

function leakyError(): Error {
  const error = new Error(SECRET_DETAIL);
  error.stack = `Error: ${SECRET_DETAIL}\n    at handler (/Users/dev/spine/services/gateway/src/index.ts:42:7)\n    at file:///worker/dist/index.js:1:1`;
  return error;
}

/** Env whose every binding access throws — forces an unhandled internal error. */
function explodingEnv(): any {
  return new Proxy(
    {},
    {
      get() {
        throw leakyError();
      },
    }
  );
}

function assertSanitized500(response: Response, raw: string) {
  expect(response.status).toBe(500);
  const body = JSON.parse(raw) as Record<string, unknown>;
  expect(body).not.toHaveProperty("stack");
  expect(body).not.toHaveProperty("message");
  expect(body).not.toHaveProperty("detail");
  expect(raw).not.toMatch(/\bat\s+\S+\s*\(/);
  expect(raw).not.toMatch(/\.(ts|js|mjs|cjs)(:\d+)?/);
  expect(raw).not.toMatch(/\/Users\/|file:\/\/|node_modules|services\/gateway/);
  expect(raw).not.toContain("hunter2");
  expect(typeof body.error).toBe("string");
  expect(typeof body.correlation_id).toBe("string");
  expect((body.correlation_id as string).length).toBeGreaterThan(0);
  expect(body.request_id).toBe(body.correlation_id);
  expect(response.headers.get("x-correlation-id")).toBe(body.correlation_id);
  return body;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("gateway 500 responses do not leak internals", () => {
  it("top-level handler returns a generic error with a correlation id and logs the full error", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    // A request whose header access throws escapes every inner handler and
    // lands in the default export's top-level catch.
    const brokenRequest = {
      url: "https://gateway.test.spineworkspace.com/api/v1/projections/dashboard",
      method: "GET",
      headers: {
        get() {
          throw leakyError();
        },
        has() {
          throw leakyError();
        },
      },
    } as unknown as Request;

    const response = await gateway.fetch(brokenRequest, {} as any, {
      waitUntil() {},
      passThroughOnException() {},
    } as any);
    const raw = await response.text();
    const body = assertSanitized500(response, raw);
    expect(body.error).toBe("Gateway Internal Error");

    // Full detail stays server-side, keyed by the same correlation id.
    const line = logged.mock.calls.find((call) =>
      String(call[0]).includes(`correlation_id=${body.correlation_id}`)
    );
    expect(line).toBeDefined();
    expect((line![1] as Error).stack).toContain("index.ts:42:7");
  });

  it("auth router catch-all does not echo exception message or stack", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    const request = new Request("https://gateway.test.spineworkspace.com/api/v1/auth/me", {
      method: "GET",
      headers: { Authorization: "Bearer x", "x-correlation-id": "corr-auth-1" },
    });
    const response = await routeAuthRequest(request, explodingEnv());
    const raw = await response.text();
    const body = assertSanitized500(response, raw);
    expect(body.correlation_id).toBe("corr-auth-1");
  });

  it("internalErrorResponse reuses safe inbound ids and rejects unsafe ones", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const safe = new Request("https://x.test/", { headers: { "x-correlation-id": "abc-123" } });
    expect(resolveCorrelationId(safe)).toBe("abc-123");
    const unsafe = new Request("https://x.test/", {
      headers: { "x-correlation-id": "<script>alert(1)</script>" },
    });
    expect(resolveCorrelationId(unsafe)).toMatch(/^[0-9a-f-]{36}$/);
    const response = internalErrorResponse("test", leakyError(), safe, {
      headers: { "Access-Control-Allow-Origin": "https://app.spineworkspace.com" },
    });
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://app.spineworkspace.com"
    );
  });
});
