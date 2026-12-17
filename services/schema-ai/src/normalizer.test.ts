import { describe, expect, it } from "vitest";
import { normalizeSchema, resolveSemanticFieldAlignment } from "./normalizer.js";

describe("Schema AI Normalizer — Universal Semantic & BridgeKey Alignment", () => {
  it("maps provider-agnostic aliases (acv_cents, CompanyName, DealId, CustomerId) to canonical fields and BridgeKeys", () => {
    const acv = resolveSemanticFieldAlignment("acv_cents", "integer");
    expect(acv.semanticCanonical).toBe("arr");
    expect(acv.role).toBe("monetary");
    expect(acv.lossyWarning).toContain("cents");

    const custId = resolveSemanticFieldAlignment("CustomerId", "string");
    expect(custId.semanticCanonical).toBe("account_id");
    expect(custId.bridgeKeyTarget).toBe("account_id");

    const dealId = resolveSemanticFieldAlignment("opportunity_id", "string");
    expect(dealId.semanticCanonical).toBe("linked_deal_id");
    expect(dealId.bridgeKeyTarget).toBe("linked_deal_id");
  });

  it("redacts secrets before normalization and stamps entities with governanceState='staging'", () => {
    const raw = {
      connectorId: "custom-erp",
      schemaType: "openapi" as const,
      schema: {
        components: {
          schemas: {
            Deal: {
              type: "object",
              properties: {
                id: { type: "string" },
                CustomerId: { type: "string", description: "Parent organization ID" },
                acv_cents: { type: "integer" },
                StageName: { type: "string" },
                webhook_secret: {
                  type: "string",
                  description: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.sig",
                },
              },
            },
          },
        },
      },
    };

    const result = normalizeSchema("custom-erp", raw);
    expect(result.entities).toHaveLength(1);
    const entity = result.entities[0];
    expect(entity.name).toBe("Opportunity");
    expect(entity.governanceState).toBe("staging");
    expect(entity.bridgeKeyMappings).toEqual({ CustomerId: "account_id" });
    expect(entity.redactionsApplied).toBeGreaterThanOrEqual(1);
    expect(entity.lossyWarnings?.some((w) => w.includes("cents"))).toBe(true);

    const secretField = entity.fields.find((f) => f.sources.includes("webhook_secret"));
    expect(secretField?.description).toBe("[REDACTED_CREDENTIAL_FIELD]");
  });
});
