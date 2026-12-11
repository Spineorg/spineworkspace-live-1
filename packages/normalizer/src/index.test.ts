import { describe, it, expect } from "vitest";
import { createNormalizer, DEFAULT_CANONICAL_FIELDS } from "./index";

describe("Normalizer Kernel with Concrete Business Fields", () => {
  it("contains complete default canonical fields registry", () => {
    expect(DEFAULT_CANONICAL_FIELDS.account).toContain("health_score");
    expect(DEFAULT_CANONICAL_FIELDS.email).toContain("sender_email");
    expect(DEFAULT_CANONICAL_FIELDS.email).toContain("recipient_emails");
    expect(DEFAULT_CANONICAL_FIELDS.chat_message).toContain("content");
    expect(DEFAULT_CANONICAL_FIELDS.deal).toContain("amount");
    expect(DEFAULT_CANONICAL_FIELDS.task).toContain("due_date");
    expect(DEFAULT_CANONICAL_FIELDS.invoice).toContain("line_items");
  });

  it("normalizes a contact entity preserving contact fields", async () => {
    const normalizer = createNormalizer({
      tenant_id: "test",
      schema_version: "1.0.0",
    });

    const result = await normalizer.normalize(
      {
        source_id: "hubspot-123",
        name: "John Doe",
        email: "john@example.com",
        phone: "+1234567890",
        random_junk_field: "should be pruned",
      },
      {
        tenant_id: "test",
        entity_type: "contact",
        source: "hubspot",
      }
    );

    expect(result.id).toBeDefined();
    expect(result.canonical_id).toBe("hubspot:contact:hubspot-123");
    expect(result.entity_type).toBe("contact");
    expect(result.source).toBe("hubspot");
    expect(result.name).toBe("John Doe");
    expect(result.attributes.email).toBe("john@example.com");
    expect(result.attributes.phone).toBe("+1234567890");
    expect(result.attributes.random_junk_field).toBeUndefined();
  });

  it("normalizes an email entity preserving sender, recipient, body, and attachments", async () => {
    const normalizer = createNormalizer({
      tenant_id: "ten_alpha",
      schema_version: "2.0.0",
    });

    const emailPayload = {
      source_id: "msg_gmail_9921",
      subject: "Q1 Contract Renewal Discussion",
      sender_name: "Alice Johnson",
      sender_email: "alice@acme.com",
      recipient_emails: ["nirmal@spineworkspace.com"],
      preview: "Looking forward to expanding our license count next quarter...",
      body: "Hi Nirmal, We would like to add 50 more seats to our subscription.",
      folder: "inbox",
      is_read: true,
      has_attachments: true,
      attachments: [
        {
          filename: "expansion_proposal.pdf",
          mime_type: "application/pdf",
          size_bytes: 1048576,
        },
      ],
      account_id: "acc_acme_1",
    };

    const result = await normalizer.normalize(emailPayload, {
      tenant_id: "ten_alpha",
      entity_type: "email",
      source: "gmail",
    });

    expect(result.name).toBe("Q1 Contract Renewal Discussion");
    expect(result.attributes.sender_name).toBe("Alice Johnson");
    expect(result.attributes.sender_email).toBe("alice@acme.com");
    expect(result.attributes.recipient_emails).toEqual(["nirmal@spineworkspace.com"]);
    expect(result.attributes.body).toContain("add 50 more seats");
    expect(result.attributes.attachments).toHaveLength(1);
    expect(result.relationships).toContainEqual(
      expect.objectContaining({
        target_id: "gmail:account:acc_acme_1",
        relation_type: "communicated_with",
      })
    );
  });

  it("normalizes a Slack chat message preserving content, reactions, and thread info", async () => {
    const normalizer = createNormalizer({
      tenant_id: "ten_alpha",
      schema_version: "2.0.0",
    });

    const chatPayload = {
      source_id: "1707398400.000100",
      channel_id: "C01234567",
      channel_name: "customer-success",
      user_id: "U998877",
      user_name: "Sarah Connors",
      user_email: "sarah@acme.com",
      content: "Can someone help investigate the webhook timeout on tenant ten_beta?",
      urgency: "high",
      reactions: [{ emoji: "eyes", count: 2, users: ["U11", "U22"] }],
    };

    const result = await normalizer.normalize(chatPayload, {
      tenant_id: "ten_alpha",
      entity_type: "chat_message",
      source: "slack",
    });

    expect(result.canonical_id).toBe("slack:chat_message:1707398400.000100");
    expect(result.attributes.content).toContain("investigate the webhook timeout");
    expect(result.attributes.user_name).toBe("Sarah Connors");
    expect(result.attributes.urgency).toBe("high");
    expect(result.attributes.reactions).toHaveLength(1);
  });

  it("normalizes a CRM deal preserving amount, currency, stage, and probability", async () => {
    const normalizer = createNormalizer({
      tenant_id: "ten_alpha",
      schema_version: "2.0.0",
    });

    const dealPayload = {
      source_id: "deal_hs_7761",
      deal_name: "Acme Corp Enterprise Expansion",
      amount: 48000,
      currency: "USD",
      stage: "proposal",
      probability: 80,
      expected_close_date: "2026-03-31",
      account_id: "acc_acme_1",
    };

    const result = await normalizer.normalize(dealPayload, {
      tenant_id: "ten_alpha",
      entity_type: "deal",
      source: "hubspot",
    });

    expect(result.name).toBe("Acme Corp Enterprise Expansion");
    expect(result.attributes.amount).toBe(48000);
    expect(result.attributes.stage).toBe("proposal");
    expect(result.attributes.probability).toBe(80);
    expect(result.relationships).toContainEqual(
      expect.objectContaining({
        target_id: "hubspot:account:acc_acme_1",
        relation_type: "opportunity_for",
      })
    );
  });

  it("normalizes an invoice preserving line items, amount, and due dates", async () => {
    const normalizer = createNormalizer({
      tenant_id: "ten_alpha",
      schema_version: "2.0.0",
    });

    const invoicePayload = {
      source_id: "in_stripe_551",
      invoice_number: "INV-2026-0012",
      amount_cents: 400000,
      currency: "usd",
      status: "paid",
      due_at: "2026-02-15T00:00:00Z",
      paid_at: "2026-02-10T14:30:00Z",
      line_items: [
        { description: "Pro Yearly Subscription (50 seats)", amount_cents: 400000, quantity: 1 },
      ],
    };

    const result = await normalizer.normalize(invoicePayload, {
      tenant_id: "ten_alpha",
      entity_type: "invoice",
      source: "stripe",
    });

    expect(result.attributes.invoice_number).toBe("INV-2026-0012");
    expect(result.attributes.amount_cents).toBe(400000);
    expect(result.attributes.status).toBe("paid");
    expect(result.attributes.line_items).toHaveLength(1);
  });
});
