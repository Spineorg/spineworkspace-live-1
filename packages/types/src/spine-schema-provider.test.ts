import { describe, it, expect } from "vitest";
import {
  getSpineSchema,
  getCapabilities,
  getBusinessObjects,
  getMergeFields,
  validateRecordAgainstSchema,
} from "./spine-schema-provider";

describe("Spine Schema Provider", () => {
  describe("Formula: Category + Connector ⇒ Capabilities ⇒ Business Objects ⇒ Merge Fields", () => {
    it("(sales, freshsales) derives qualify-lead capability", () => {
      const capabilities = getCapabilities("sales", "freshsales");
      const qualifyLead = capabilities.find((c) => c.id === "qualify-lead");

      expect(qualifyLead).toBeDefined();
      expect(qualifyLead?.required_business_objects).toContain("lead");
      expect(qualifyLead?.required_merge_fields).toContain("fit_score");
      expect(qualifyLead?.required_merge_fields).toContain("engagement_score");
    });

    it("(sales, freshsales) requires lead and opportunity business objects", () => {
      const businessObjects = getBusinessObjects("sales", "freshsales");
      const entities = businessObjects.map((b) => b.entity_type);

      expect(entities).toContain("lead");
      expect(entities).toContain("opportunity");
      expect(entities).toContain("contact");
    });

    it("lead business object requires fit_score, engagement_score, seniority merge fields", () => {
      const schema = getSpineSchema("sales", "freshsales");
      const leadBO = schema.business_objects.find((b) => b.entity_type === "lead");

      expect(leadBO?.required_merge_fields).toContain("fit_score");
      expect(leadBO?.required_merge_fields).toContain("engagement_score");
      expect(leadBO?.required_merge_fields).toContain("seniority");
    });

    it("merge fields collapse multiple connector sources to canonical field", () => {
      const mergeFields = getMergeFields("sales", "freshsales");
      const fitScore = mergeFields.find((mf) => mf.canonical === "fit_score");

      expect(fitScore?.sources).toContain("apollo.fit_score");
      expect(fitScore?.role).toBe("score");
    });
  });

  describe("getSpineSchema resolves complete schema", () => {
    it("includes all components: capabilities, objects, fields, entity_types", () => {
      const schema = getSpineSchema("sales", "freshsales");

      expect(schema.category).toBe("sales");
      expect(schema.connector).toBe("freshsales");
      expect(schema.capabilities.length).toBeGreaterThan(0);
      expect(schema.business_objects.length).toBeGreaterThan(0);
      expect(schema.merge_fields.length).toBeGreaterThan(0);
      expect(schema.entity_types.length).toBeGreaterThan(0);
    });

    it("entity_type_fields maps each entity to required merge fields", () => {
      const schema = getSpineSchema("sales", "freshsales");

      expect(schema.entity_type_fields.lead).toBeDefined();
      expect(schema.entity_type_fields.opportunity).toBeDefined();
      expect(Array.isArray(schema.entity_type_fields.lead)).toBe(true);
    });
  });

  describe("getMergeFields filters by entity type", () => {
    it("without entity_type, returns all merge fields", () => {
      const allFields = getMergeFields("sales", "freshsales");
      expect(allFields.length).toBeGreaterThan(5);
    });

    it("with entity_type, returns only fields for that entity", () => {
      const leadFields = getMergeFields("sales", "freshsales", "lead");
      const leadBO = getBusinessObjects("sales", "freshsales").find(
        (b) => b.entity_type === "lead"
      );
      const canonicalFields = leadFields.map((f) => f.canonical);

      // Verify all required fields are present
      for (const required of leadBO?.required_merge_fields || []) {
        expect(canonicalFields).toContain(required);
      }
    });
  });

  describe("validateRecordAgainstSchema", () => {
    it("rejects record missing required merge fields", () => {
      const record = {
        id: "lead_1",
        email: "test@example.com",
        // missing fit_score, engagement_score, seniority, company_size, lead_score
      };

      const result = validateRecordAgainstSchema(record, "sales", "freshsales", "lead");
      expect(result.valid).toBe(false);
      expect(result.missing_fields.length).toBeGreaterThan(0);
      expect(result.missing_fields).toContain("fit_score");
    });

    it("accepts record with all required merge fields", () => {
      const record = {
        id: "lead_1",
        email: "test@example.com",
        fit_score: 80,
        engagement_score: 70,
        lead_score: 75,
        seniority: "VP",
        company_size: "1000+",
        industry: "SaaS",
        last_activity_date: new Date().toISOString(),
      };

      const result = validateRecordAgainstSchema(record, "sales", "freshsales", "lead");
      expect(result.valid).toBe(true);
      expect(result.missing_fields.length).toBe(0);
    });
  });

  describe("Multiple category/connector pairs", () => {
    it("(cs, razorpay) derives monitor-health capability", () => {
      const capabilities = getCapabilities("cs", "razorpay");
      const monitor = capabilities.find((c) => c.id === "monitor-health");

      expect(monitor).toBeDefined();
      expect(monitor?.required_merge_fields).toContain("mrr");
    });

    it("(finance, razorpay) derives prioritize-collections and forecast-cash-flow", () => {
      const capabilities = getCapabilities("finance", "razorpay");
      const ids = capabilities.map((c) => c.id);

      expect(ids).toContain("prioritize-collections");
      expect(ids).toContain("forecast-cash-flow");
    });

    it("(sales, apollo) derives find-prospects capability", () => {
      const capabilities = getCapabilities("sales", "apollo");
      const find = capabilities.find((c) => c.id === "find-prospects");

      expect(find).toBeDefined();
    });
  });

  it("throws error for unknown category/connector", () => {
    expect(() => getSpineSchema("unknown_category" as any, "unknown_connector")).toThrow();
  });
});
