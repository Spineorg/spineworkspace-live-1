import { describe, it, expect, vi, beforeEach } from "vitest";
import cognitiveBrain from "./cognitive-brain";

// The route's job is prompt construction, response parsing, and persistence.
// Provider transport and route admission belong to the gateway, so the gateway
// is stubbed here rather than the provider HTTP call.
const { generateMock } = vi.hoisted(() => ({ generateMock: vi.fn() }));

vi.mock("@spineworkspace/cloudflare-adapters", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@spineworkspace/cloudflare-adapters")>();
  return {
    ...actual,
    createTenantModelGateway: vi.fn(() => ({ generate: generateMock })),
  };
});

// Mock fetch globally
const mockFetch = vi.fn();
beforeEach(() => {
  globalThis.fetch = mockFetch;
  mockFetch.mockReset();
  generateMock.mockReset();
});

describe("Context-to-Truth Endpoint", () => {
  const baseEnv = {
    FORTRESS_DATABASE_URL: "https://test.supabase.co",
    FORTRESS_DATABASE_AUTH_TOKEN: "test-key",
    DB: {
      prepare: vi.fn().mockReturnValue({
        bind: vi.fn().mockReturnThis(),
        run: vi.fn().mockResolvedValue({ success: true }),
        all: vi.fn().mockResolvedValue({ results: [] }),
        first: vi.fn().mockResolvedValue(null),
      }),
    },
    KNOWLEDGE: null,
    GOVERN: null,
    ACT: null,
    ENVIRONMENT: "test",
    OPENROUTER_API_KEY: "test-api-key",
    CONNECTOR: {
      fetch: vi.fn().mockResolvedValue(new Response("{}", { status: 200 })),
    },
  };

  function makeRequest(body: any, headers: Record<string, string> = {}) {
    return new Request("http://localhost/v1/cognitive/context-to-truth", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": "tenant-123",
        ...headers,
      },
      body: JSON.stringify(body),
    });
  }

  it("should require x-tenant-id header", async () => {
    const req = new Request("http://localhost/v1/cognitive/context-to-truth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [] }),
    });

    const res = await cognitiveBrain.fetch(req, baseEnv);
    expect(res.status).toBe(400);
  });

  it("should validate the request body schema", async () => {
    const req = makeRequest({ invalid: true });
    const res = await cognitiveBrain.fetch(req, baseEnv);
    expect(res.status).toBe(400);
  });

  it("should process messages and return extracted data", async () => {
    const connectorFetch = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    const envWithConnector = {
      ...baseEnv,
      CONNECTOR: { fetch: connectorFetch },
    };

    generateMock.mockResolvedValue({
      content: JSON.stringify({
        entities: [
          {
            type: "contact",
            name: "John Doe",
            properties: { email: "john@example.com" },
          },
        ],
        signals: [
          {
            type: "opportunity",
            severity: "medium",
            title: "New lead identified",
            description: "Potential deal",
          },
        ],
        recommendations: [
          { action: "Schedule call", reasoning: "Hot lead", priority: "high" },
        ],
        memories: [
          {
            memory_type: "insight",
            memory_key: "deal.john",
            memory_value: "John is evaluating a $50k expansion.",
            confidence_score: 0.8,
          },
        ],
        summary: "Discussed a potential deal with John Doe.",
      }),
      model: "test-model",
      provider: "test-provider",
      cached: false,
    });

    // Supabase writes
    mockFetch.mockImplementation(async () => new Response("{}", { status: 201 }));

    const req = makeRequest({
      messages: [
        { role: "user", content: "Tell me about the deal with John Doe" },
        {
          role: "assistant",
          content: "John Doe is a contact at Acme Corp with a potential $50k deal",
        },
      ],
      context: { domain: "SALES", entity_type: "deal" },
    });

    const res = await cognitiveBrain.fetch(req, envWithConnector);
    expect(res.status).toBe(200);

    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.extracted.entities).toHaveLength(1);
    expect(body.extracted.signals).toHaveLength(1);
    expect(body.extracted.recommendations).toHaveLength(1);
    expect(body.extracted.summary).toBeTruthy();
    expect(body).toHaveProperty("session_id");
    expect(body).toHaveProperty("correlation_id");

    const invokeBodies = connectorFetch.mock.calls
      .map((call) => {
        const req = call[0] as Request;
        const url = typeof req === "string" ? req : req.url;
        return url.includes("mcp/invoke") ? req : null;
      })
      .filter(Boolean) as Request[];
    expect(invokeBodies.length).toBeGreaterThan(0);
    const payloads = await Promise.all(invokeBodies.map((r) => r.json()));
    expect(payloads.some((p: any) => p.tool?.name === "memory.propose")).toBe(true);
    expect(payloads.some((p: any) => p.tool?.name === "memory.upsert_org")).toBe(false);
  });

  it("should use fallback extraction when AI fails", async () => {
    generateMock.mockRejectedValue(new Error("provider unavailable"));
    mockFetch.mockImplementation(async () => new Response("{}", { status: 201 }));

    const req = makeRequest({
      messages: [
        { role: "user", content: "Hello" },
        { role: "assistant", content: "Hi there!" },
      ],
    });

    const res = await cognitiveBrain.fetch(req, baseEnv);
    expect(res.status).toBe(200);

    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.extracted.signals).toHaveLength(1);
    expect(body.extracted.signals[0].type).toBe("session_insight");
  });

  it("should write audit trail entry", async () => {
    const auditCalls: string[] = [];
    generateMock.mockRejectedValue(new Error("provider unavailable"));
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = typeof url === "string" ? url : (url as any)?.url || "";
      if (urlStr.includes("audit_log")) {
        auditCalls.push("audit");
      }
      return new Response("{}", { status: 201 });
    });

    const req = makeRequest({
      messages: [{ role: "user", content: "Test" }],
    });

    await cognitiveBrain.fetch(req, baseEnv);
    expect(auditCalls.length).toBeGreaterThanOrEqual(1);
  });
});
