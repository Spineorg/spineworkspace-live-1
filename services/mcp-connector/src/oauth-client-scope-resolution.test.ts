import { describe, expect, it } from "vitest";
import { resolveScopes, type OAuthClient } from "./lib/oauth-clients";

function client(allowed_scopes: string[]): OAuthClient {
  return { allowed_scopes } as unknown as OAuthClient;
}

describe("resolveScopes fails closed", () => {
  it("grants nothing to a client with no registered scopes", () => {
    expect(resolveScopes(client([]), "tenant:write memory:write")).toBe("");
  });

  it("returns only the requested scopes the client is allowed", () => {
    expect(resolveScopes(client(["tenant:read", "memory:read"]), "tenant:read tenant:write")).toBe(
      "tenant:read"
    );
  });

  it("does not widen to all allowed scopes when nothing matches", () => {
    expect(resolveScopes(client(["tenant:read", "memory:write"]), "mcp:tools")).toBe("");
  });

  it("returns the full allowed set when that is exactly what was requested", () => {
    expect(resolveScopes(client(["tenant:read", "memory:read"]), "tenant:read memory:read")).toBe(
      "tenant:read memory:read"
    );
  });
});
