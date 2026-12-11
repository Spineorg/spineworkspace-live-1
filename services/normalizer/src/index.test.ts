import { describe, it, expect } from "vitest";
import app from "./index";

describe("Normalizer Service", () => {
  it("GET /health should return healthy status", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.service).toBe("normalizer");
    expect(body.status).toBe("healthy");
  });

  it("POST /v1/normalize should normalize raw account data", async () => {
    const res = await app.request("/v1/normalize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        raw_data: { name: "Acme Corp", domain: "acme.com" },
        source: "hubspot",
        entity_type: "account",
      }),
    });
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.name).toBe("Acme Corp");
  });

  it("POST /v1/normalize preserves email operational business fields", async () => {
    const res = await app.request("/v1/normalize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        raw_data: {
          id: "msg_999",
          subject: "Contract Agreement Q3",
          sender_name: "Alice Smith",
          sender_email: "alice@acme.com",
          recipient_emails: ["bob@spineworkspace.com"],
          body: "Please find attached the signed contract.",
          has_attachments: true,
        },
        source: "gmail",
        entity_type: "email",
      }),
    });
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.name).toBe("Contract Agreement Q3");
    expect(body.data.attributes.sender_email).toBe("alice@acme.com");
    expect(body.data.attributes.body).toBe("Please find attached the signed contract.");
    expect(body.data.attributes.has_attachments).toBe(true);
  });

  it("POST /v1/normalize preserves deal operational business fields", async () => {
    const res = await app.request("/v1/normalize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        raw_data: {
          deal_name: "Enterprise Multi-Year",
          amount: 150000,
          stage: "Negotiation",
          probability: 80,
          expected_close_date: "2026-10-31",
        },
        source: "salesforce",
        entity_type: "deal",
      }),
    });
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.name).toBe("Enterprise Multi-Year");
    expect(body.data.attributes.amount).toBe(150000);
    expect(body.data.attributes.stage).toBe("Negotiation");
  });
});
