import { describe, expect, it } from "vitest";

import { createCanonicalRegistry } from "./catalog";
import type { Connection } from "./contracts";
import { FabricCapabilityResolver } from "./registry";
import { StaticConnectionLookup } from "./fabric";
import { isHealthy } from "./runtime-result";
import {
  OTHER_TENANT,
  TENANT,
  WORKSPACE,
  gmailConnection,
  otherTenantGmailConnection,
  salesforceConnection,
} from "./fixtures";

const registry = createCanonicalRegistry();
const scope = { tenantId: TENANT, workspaceId: WORKSPACE };

function resolverWith(...connections: Connection[]) {
  return new FabricCapabilityResolver(registry, new StaticConnectionLookup(connections));
}

describe("capability resolution", () => {
  it("binds a semantic capability to a tool capability and a tenant connection", async () => {
    const resolver = resolverWith(gmailConnection, salesforceConnection);
    const result = await resolver.resolve({ capabilityId: "email.send", input: {} }, scope);

    expect(isHealthy(result)).toBe(true);
    if (!isHealthy(result)) return;
    expect(result.data.toolCapability.id).toBe("gmail.email.send@2");
    expect(result.data.connectionId).toBe(gmailConnection.id);
    expect(result.data.tenantId).toBe(TENANT);
  });

  it("rejects an unknown capability", async () => {
    const resolver = resolverWith(gmailConnection);
    const result = await resolver.resolve({ capabilityId: "email.teleport", input: {} }, scope);

    expect(result.state).toBe("failed");
    if (result.state !== "failed") return;
    expect(result.error.code).toBe("unknown_capability");
  });

  it("does not resolve across tenants", async () => {
    const resolver = resolverWith(otherTenantGmailConnection);
    const result = await resolver.resolve({ capabilityId: "email.send", input: {} }, scope);

    expect(result.state).toBe("failed");
    if (result.state !== "failed") return;
    expect(result.error.code).toBe("no_connection");

    const otherScope = { tenantId: OTHER_TENANT, workspaceId: WORKSPACE };
    const foreign = await resolver.resolve({ capabilityId: "email.send", input: {} }, otherScope);
    expect(isHealthy(foreign)).toBe(true);
  });

  it("refuses to bind when the connection is not healthy", async () => {
    const resolver = resolverWith({ ...gmailConnection, status: "expired" });
    const result = await resolver.resolve({ capabilityId: "email.send", input: {} }, scope);

    expect(result.state).toBe("failed");
    if (result.state !== "failed") return;
    expect(result.error.code).toBe("connection_unhealthy");
  });

  it("refuses to bind a revoked connection and yields a distinct connection_revoked failure", async () => {
    // Binding-level revocation (G-38): an otherwise-identical connection is
    // resolvable when healthy but STOPS resolving once its authorization is
    // revoked, with a distinct failure code rather than a masked unhealthy one.
    const healthy = await resolverWith(gmailConnection).resolve(
      { capabilityId: "email.send", input: {} },
      scope
    );
    expect(isHealthy(healthy)).toBe(true);

    const resolver = resolverWith({ ...gmailConnection, status: "revoked" });
    const result = await resolver.resolve({ capabilityId: "email.send", input: {} }, scope);

    expect(result.state).toBe("failed");
    if (result.state !== "failed") return;
    expect(result.error.code).toBe("connection_revoked");
  });

  it("refuses to bind when the connection lacks the tool capability scopes", async () => {
    const resolver = resolverWith({ ...gmailConnection, grantedScopes: ["profile"] });
    const result = await resolver.resolve({ capabilityId: "email.send", input: {} }, scope);

    expect(result.state).toBe("failed");
    if (result.state !== "failed") return;
    expect(result.error.code).toBe("insufficient_scopes");
  });

  it("selects the provider the tenant actually connected, not a hard-coded one", async () => {
    const hubspot = {
      ...salesforceConnection,
      id: "con_hubspot_acme",
      connectorId: "cnr_hubspot",
      connectionType: "hubspot",
      provider: "hubspot",
      grantedScopes: ["crm.objects.companies.write"],
    };

    const viaSalesforce = await resolverWith(salesforceConnection).resolve(
      { capabilityId: "crm.account.update", input: {} },
      scope
    );
    const viaHubspot = await resolverWith(hubspot).resolve(
      { capabilityId: "crm.account.update", input: {} },
      scope
    );

    expect(isHealthy(viaSalesforce) && viaSalesforce.data.toolCapability.id).toBe(
      "salesforce.account.update@3"
    );
    expect(isHealthy(viaHubspot) && viaHubspot.data.toolCapability.id).toBe(
      "hubspot.account.update@2"
    );
  });

  it("keeps the internal HTTP transport disabled unless deliberately registered", async () => {
    const internal = {
      ...gmailConnection,
      id: "con_internal_http",
      connectionType: "internal_http",
      provider: "internal",
      grantedScopes: ["internal:http"],
    };
    const result = await resolverWith(internal).resolve(
      { capabilityId: "internal.http.request", input: {} },
      scope
    );

    expect(result.state).toBe("failed");
    if (result.state !== "failed") return;
    expect(result.error.code).toBe("tool_capability_disabled");
  });
});
