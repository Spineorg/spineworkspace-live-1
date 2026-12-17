import { describe, it, expect } from "vitest";
import app from "./index";

describe("AI Provider MCP Service", () => {
  it("GET /health should return healthy status", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.service).toBe("ai-provider-mcp");
    expect(body.status).toBe("healthy");
  });

  it("POST /v1/generate should generate AI responses and mark activation_required when unbound", async () => {
    const res = await app.request("/v1/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "anthropic",
        routing_tier: "deep_reasoning",
        prompt: "Analyze account health with token Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
      }),
    });
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.provider).toBe("anthropic");
    expect(body.data.model).toBe("claude-3-7-sonnet");
    expect(body.data.routing_tier).toBe("deep_reasoning");
    expect(body.data.resolution_status).toBe("activation_required");
    expect(body.data.confidence_state).toBe("low_confidence");
    expect(body.data.review_required).toBe(true);
    expect(body.data.redactions_applied).toBeGreaterThanOrEqual(1);
    expect(body.data.content).not.toContain("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9");
  });

  it("POST /v1/generate routes to bound Workers AI with pre-inference redaction", async () => {
    let capturedPrompt = "";
    let capturedModel = "";
    const env = {
      AI: {
        async run(model: string, input: Record<string, unknown>) {
          capturedModel = model;
          capturedPrompt = String(input.prompt ?? "");
          return { response: "Structured domain synthesis complete." };
        },
      },
    };

    const res = await app.request(
      "/v1/generate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "workers-ai",
          routing_tier: "fast",
          prompt: "Summarize ticket tkt-101 with key sk-proj-1234567890abcdefghij",
        }),
      },
      env
    );

    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.data.resolution_status).toBe("confirmed_binding");
    expect(body.data.confidence_state).toBe("high_confidence");
    expect(body.data.redactions_applied).toBe(1);
    expect(capturedModel).toBe("@cf/meta/llama-3.1-8b-instruct");
    expect(capturedPrompt).toContain("[REDACTED_CREDENTIAL]");
    expect(capturedPrompt).not.toContain("sk-proj-1234567890abcdefghij");
  });
});
