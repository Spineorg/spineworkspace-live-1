import { describe, expect, it } from "vitest";
import {
  listSchemas,
  getSchemaVersions,
} from "./services/schema-registry";

describe("schema-registry service", () => {
  describe("listSchemas", () => {
    it("returns all schemas in deterministic schemaId order when no filters are provided", () => {
      const result = listSchemas();
      expect(result.map((s) => s.schemaId)).toEqual([
        "schema.account",
        "schema.contact",
        "schema.execution-receipt",
        "schema.organization-living-memory",
        "schema.renewal-signal",
      ]);
    });

    it("filters by domain exactly", () => {
      const crm = listSchemas({ domain: "CRM" });
      expect(crm.every((s) => s.domain === "CRM")).toBe(true);
      expect(crm.map((s) => s.schemaId)).toEqual([
        "schema.account",
        "schema.contact",
      ]);

      const revenue = listSchemas({ domain: "Revenue" });
      expect(revenue.map((s) => s.schemaId)).toEqual([
        "schema.renewal-signal",
      ]);

      const platform = listSchemas({ domain: "Platform" });
      expect(platform.map((s) => s.schemaId)).toEqual([
        "schema.execution-receipt",
        "schema.organization-living-memory",
      ]);
    });

    it("filters by query matching name, description, or schemaId", () => {
      const byName = listSchemas({ query: "Contact" });
      expect(byName.map((s) => s.schemaId)).toEqual(["schema.contact"]);

      const byDesc = listSchemas({ query: "renewal" });
      expect(byDesc.map((s) => s.schemaId)).toEqual([
        "schema.renewal-signal",
      ]);

      const byId = listSchemas({ query: "execution-receipt" });
      expect(byId.map((s) => s.schemaId)).toEqual([
        "schema.execution-receipt",
      ]);
    });

    it("combines domain and query filters", () => {
      const result = listSchemas({ domain: "CRM", query: "legal or trade" });
      expect(result.map((s) => s.schemaId)).toEqual(["schema.account"]);
    });

    it("returns an empty array when no schemas match", () => {
      expect(listSchemas({ domain: "Nonexistent" })).toEqual([]);
      expect(listSchemas({ query: "xyz-nonexistent" })).toEqual([]);
    });

    it("reports correct latestVersion and versionCount per schema", () => {
      const result = listSchemas();
      const account = result.find((s) => s.schemaId === "schema.account")!;
      expect(account.latestVersion).toBe("2.0.0");
      expect(account.versionCount).toBe(3);

      const receipt = result.find(
        (s) => s.schemaId === "schema.execution-receipt"
      )!;
      expect(receipt.latestVersion).toBe("1.1.0");
      expect(receipt.versionCount).toBe(2);

      const organization = result.find((s) => s.schemaId === "schema.organization-living-memory")!;
      expect(organization.latestVersion).toBe("1.1.0");
      expect(organization.versionCount).toBe(2);
    });

    it("marks every result with evidence='sample_registry' and observed=false", () => {
      const result = listSchemas();
      for (const s of result) {
        expect(s.evidence).toBe("sample_registry");
        expect(s.observed).toBe(false);
      }
    });
  });

  describe("getSchemaVersions", () => {
    it("returns versions in descending semantic order for a known schema", () => {
      const versions = getSchemaVersions("schema.account")!;
      expect(versions).not.toBeNull();
      expect(versions.map((v) => v.version)).toEqual([
        "2.0.0",
        "1.1.0",
        "1.0.0",
      ]);
    });

    it("includes field definitions, compatibility, checksums, and sample JSON", () => {
      const versions = getSchemaVersions("schema.contact")!;
      expect(versions).not.toBeNull();
      const v1 = versions.find((v) => v.version === "1.1.0")!;
      expect(v1.fields.some((f) => f.name === "consentStatus")).toBe(true);
      expect(v1.compatibility).toBe("backward");
      expect(v1.checksum.startsWith("sample:sha256:")).toBe(true);
      expect(v1.sampleJson).toContain("_schema");
      expect(v1.sampleJson).toContain("Contact");
    });

    it("exposes living organization revisions and connector history", () => {
      const versions = getSchemaVersions("schema.organization-living-memory")!;
      const latest = versions[0];
      expect(latest.fields.some((field) => field.name === "revision")).toBe(true);
      expect(latest.fields.some((field) => field.name === "connectors")).toBe(true);
      expect(latest.fields.some((field) => field.name === "recentEvents")).toBe(true);
      expect(latest.changeSummary).toContain("living connector projections");
    });

    it("returns null for an unknown schemaId", () => {
      expect(getSchemaVersions("schema.unknown")).toBeNull();
      expect(getSchemaVersions("")).toBeNull();
    });

    it("returns deterministic results on repeated calls", () => {
      const first = getSchemaVersions("schema.renewal-signal")!;
      const second = getSchemaVersions("schema.renewal-signal")!;
      expect(first).toEqual(second);
      expect(first.map((v) => v.version)).toEqual(second.map((v) => v.version));
    });

    it("exposes schemaId and name on each version detail", () => {
      const versions = getSchemaVersions("schema.execution-receipt")!;
      for (const v of versions) {
        expect(v.schemaId).toBe("schema.execution-receipt");
        expect(v.name).toBe("Execution Receipt");
      }
    });
  });
});
