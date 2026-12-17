import { describe, it, expect } from "vitest";
import app from "./index";

describe("HuggingFace Inference Service", () => {
  it("GET /health should return healthy status", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.service).toBe("huggingface-inference");
    expect(body.status).toBe("healthy");
  });

  it("POST /v1/models/predict should return predictions", async () => {
    const res = await app.request("/v1/models/predict", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ inputs: "Summarize this deal" }),
    });
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.success).toBe(true);
  });
});
