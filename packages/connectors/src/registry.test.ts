import { describe, it, expect } from "vitest";
import {
  validateRegistry,
  getConnectorById,
  DOMAIN_CONNECTOR_MAP,
  CONNECTOR_CATALOG,
  getSerializableCatalog,
  MCP_SERVERS,
  PLATFORM_CONNECTOR_PROVISION,
  selectProvisionedConnectorTest,
} from "./registry";
import {
  MANAGED_CONNECTOR_PROVISION,
  MANAGED_CONNECTOR_SEED_ALIASES,
  managedConnectorSeedRows,
} from "./managed-provision";

const MIN_CATALOG_SIZE = 50;

describe("registry", () => {
  it("validates accelerator and MCP required_connector_ids against catalog", () => {
    expect(() => validateRegistry()).not.toThrow();
  });

  it("getConnectorById returns entry for known id", () => {
    expect(getConnectorById("salesforce")).toBeDefined();
    expect(getConnectorById("stripe")).toBeDefined();
    expect(getConnectorById("unknown-id")).toBeUndefined();
  });

  it("DOMAIN_CONNECTOR_MAP has connector ids per domain", () => {
    expect(DOMAIN_CONNECTOR_MAP.crm).toContain("salesforce");
    expect(DOMAIN_CONNECTOR_MAP.finance).toContain("stripe");
  });

  it("CONNECTOR_CATALOG has authType on every entry", () => {
    for (const c of CONNECTOR_CATALOG) {
      expect(c.authType).toMatch(/^(oauth|api_key)$/);
    }
  });

  it("CONNECTOR_CATALOG has expected size and unique ids", () => {
    expect(CONNECTOR_CATALOG.length).toBeGreaterThanOrEqual(MIN_CATALOG_SIZE);
    const ids = new Set(CONNECTOR_CATALOG.map((c) => c.id));
    expect(ids.size).toBe(CONNECTOR_CATALOG.length);
  });

  it("every catalog entry has id, name, domain, category, authType and instantiable class", () => {
    for (const c of CONNECTOR_CATALOG) {
      expect(c.id).toBeDefined();
      expect(c.name).toBeDefined();
      expect(c.domain).toBeDefined();
      expect(c.category).toBeDefined();
      expect(c.authType).toMatch(/^(oauth|api_key)$/);
      expect(typeof c.class).toBe("function");
      const instance = new c.class({});
      expect(instance).toBeDefined();
      expect(typeof instance.testConnection).toBe("function");
      expect(typeof instance.getMetadata).toBe("function");
    }
  });

  it("getSerializableCatalog returns same count and no class references", () => {
    const serial = getSerializableCatalog();
    expect(serial).toHaveLength(CONNECTOR_CATALOG.length);
    for (const s of serial) {
      expect(s).toHaveProperty("id");
      expect(s).toHaveProperty("name");
      expect(s).toHaveProperty("domain");
      expect(s).toHaveProperty("category");
      expect(s).toHaveProperty("authType");
      expect(s).not.toHaveProperty("class");
    }
  });

  it("provisions exactly 100 managed oauth connectors", () => {
    expect(MANAGED_CONNECTOR_PROVISION).toHaveLength(100);
    const provisioned = new Set(MANAGED_CONNECTOR_PROVISION.map((entry) => entry.id));
    expect(provisioned.size).toBe(100);
    const eligible = CONNECTOR_CATALOG.filter(
      (entry) => entry.authType === "oauth" && !/^hubspot(?:-marketing)?$/.test(entry.id)
    );
    expect(eligible.map((entry) => entry.id).sort()).toEqual([...provisioned].sort());
    for (const entry of MANAGED_CONNECTOR_PROVISION) {
      const catalog = getConnectorById(entry.id);
      expect(catalog?.authType).toBe("oauth");
      expect(catalog?.name).toBe(entry.name);
    }
  });

  it("registers every connector implementation at Platform scope before sampling tests", () => {
    expect(PLATFORM_CONNECTOR_PROVISION).toHaveLength(CONNECTOR_CATALOG.length + 1);
    expect(new Set(PLATFORM_CONNECTOR_PROVISION.map((entry) => entry.connectorId)).size).toBe(
      CONNECTOR_CATALOG.length + 1
    );
    for (const connector of PLATFORM_CONNECTOR_PROVISION) {
      expect(connector).toMatchObject({
        resourceId: `connector:${connector.connectorId}`,
        implementationScope: "platform",
        supportedBindingSubjects: ["user", "organization"],
      });
      expect(connector).not.toHaveProperty("credential");
      expect(connector).not.toHaveProperty("authority");
    }
    expect(
      PLATFORM_CONNECTOR_PROVISION.filter(
        (entry) => entry.provisioningPlane === "hubspot_authority"
      ).map((entry) => entry.connectorId)
    ).toEqual(["hubspot", "hubspot-marketing"]);
    expect(
      PLATFORM_CONNECTOR_PROVISION.filter((entry) => entry.provisioningPlane === "managed")
    ).toHaveLength(101); // 100 managed OAuth providers plus the published Spine Network MCP entry
    expect(
      PLATFORM_CONNECTOR_PROVISION.filter(
        (entry) => entry.provisioningPlane === "host_managed"
      ).map((entry) => entry.connectorId)
    ).toEqual(
      CONNECTOR_CATALOG.filter((entry) => entry.authType === "api_key").map((entry) => entry.id)
    );
  });

  it.each(["user", "organization"] as const)(
    "selects a replayable random %s test from the complete provisioned inventory",
    (subject) => {
      const first = selectProvisionedConnectorTest(`phase-03:${subject}:run-17`, subject);
      const replay = selectProvisionedConnectorTest(`phase-03:${subject}:run-17`, subject);
      expect(replay).toEqual(first);
      expect(first.subject).toBe(subject);
      expect(PLATFORM_CONNECTOR_PROVISION).toContainEqual(first.connector);
      expect(PLATFORM_CONNECTOR_PROVISION).toHaveLength(CONNECTOR_CATALOG.length + 1);
    }
  );

  it("rejects an unrecorded connector test seed", () => {
    expect(() => selectProvisionedConnectorTest("  ", "user")).toThrow(
      "connector_test_seed_required"
    );
  });

  it("derives one beta seed row per managed connector the seed does not already list", () => {
    const all = managedConnectorSeedRows([]);
    expect(all.map((row) => row.id)).toEqual(MANAGED_CONNECTOR_PROVISION.map((entry) => entry.id));
    for (const row of all) {
      const entry = MANAGED_CONNECTOR_PROVISION.find((candidate) => candidate.id === row.id);
      expect(row).toEqual({
        id: entry?.id,
        name: entry?.name,
        category: entry?.domain,
        provider: entry?.id,
        auth_type: "oauth2",
        status: "beta",
        description: entry?.description,
        supported_entities: [entry?.name],
        capabilities: ["read_entities"],
        connection_plane: "managed",
      });
    }

    const listed = ["salesforce", "monday_com", "zoho_crm"];
    const remaining = managedConnectorSeedRows(listed).map((row) => row.id);
    expect(remaining).toHaveLength(97);
    expect(remaining).not.toContain("salesforce");
    expect(remaining).not.toContain("monday");
    expect(remaining).not.toContain("zoho-crm");
    expect(remaining).toContain("microsoft-teams");
  });

  it("aliases only managed ids to an older seed spelling", () => {
    const managed = new Set(MANAGED_CONNECTOR_PROVISION.map((entry) => entry.id));
    for (const [managedId, seedId] of Object.entries(MANAGED_CONNECTOR_SEED_ALIASES)) {
      expect(managed.has(managedId)).toBe(true);
      expect(managed.has(seedId)).toBe(false);
    }
  });

  it("advertises only the canonical public MCP entry", () => {
    expect(MCP_SERVERS).toEqual([
      expect.objectContaining({
        id: "iw-spine-network",
        name: "Spine Network MCP",
        endpoint: "https://mcp.spineworkspace.com/mcp",
      }),
    ]);
  });
});
