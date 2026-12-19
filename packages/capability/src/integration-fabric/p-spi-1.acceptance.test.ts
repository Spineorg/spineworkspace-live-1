import { describe, expect, it } from "vitest";

import { createCanonicalRegistry } from "../catalog";
import { findForbiddenRuntimeFields } from "../mcp-runtime-binding";
import {
  ConfigurationManager,
  DiscoveryScanner,
  InMemoryConnectionBindingHome,
  InMemoryProvenEntityStore,
  InMemoryTenantMcpPool,
  IntegrationFabric,
  ProofGate,
  type ApprovedEnvironmentToolSource,
  type DiscoveredEnvironmentTool,
  type FabricHostSession,
  type ScopedReadAdapter,
} from "./index";

const DEV_TENANT = "dev-tenant-001";
const DEV_WORKSPACE = "ws-dev-001";
const CZ_TENANT = "cz-tenant-001";
const CZ_WORKSPACE = "ws-cz-001";
const EXT_TENANT = "ext-tenant-001";
const EXT_WORKSPACE = "ws-ext-001";

const UNREGISTERED_TOOL: DiscoveredEnvironmentTool = Object.freeze({
  toolId: "composio_crm_get_account",
  name: "Get CRM Account",
  description: "Read a customer account record from the connected CRM workspace.",
  providerId: "composio-crm",
  sourceKind: "provider_api",
  environment: "development",
  domain: "crm",
  operation: "account.read",
  entityType: "crm.account",
  readOnly: true,
  requiredScopes: ["crm:read"],
  inputSchema: {
    type: "object" as const,
    required: ["accountId"],
    properties: { accountId: { type: "string" as const } },
  },
  fieldMap: {
    name: "company_name",
    status: "lifecycle_stage",
    arr: "annual_recurring_revenue",
  },
});

const WRITE_TOOL: DiscoveredEnvironmentTool = Object.freeze({
  ...UNREGISTERED_TOOL,
  toolId: "composio_crm_update_account",
  name: "Update CRM Account",
  operation: "account.update",
  readOnly: false,
  requiredScopes: ["crm:write"],
});

function createDevFixtureHarness() {
  const registry = createCanonicalRegistry();
  const bindingHome = new InMemoryConnectionBindingHome();
  const entityStore = new InMemoryProvenEntityStore(bindingHome);
  const tenantPools = new Map<string, InMemoryTenantMcpPool>([
    [DEV_TENANT, new InMemoryTenantMcpPool(DEV_TENANT, bindingHome)],
    [CZ_TENANT, new InMemoryTenantMcpPool(CZ_TENANT, bindingHome)],
    [EXT_TENANT, new InMemoryTenantMcpPool(EXT_TENANT, bindingHome)],
  ]);

  // Existing Spine-held authorized account in Development (IF-1 Option A)
  const devBinding = bindingHome.upsertBinding({
    id: "cnb_dev_composio_crm_01",
    tenantId: DEV_TENANT,
    workspaceId: DEV_WORKSPACE,
    environment: "development",
    providerId: "composio-crm",
    accountId: "acct_spine_dev_composio_01",
    accountCustody: "spine_held",
    grantedScopes: ["crm:read"],
    status: "active",
    health: "healthy",
    createdAt: "2026-12-19T00:00:00.000Z",
    updatedAt: "2026-12-19T00:00:00.000Z",
  });

  // Customer Zero & External Customer bindings + entities must remain untouched
  bindingHome.upsertBinding({
    id: "cnb_cz_hubspot_01",
    tenantId: CZ_TENANT,
    workspaceId: CZ_WORKSPACE,
    environment: "customer_zero",
    providerId: "hubspot",
    accountId: "acct_cz_hubspot_01",
    accountCustody: "spine_held",
    grantedScopes: ["crm:read"],
    status: "active",
    health: "healthy",
    createdAt: "2026-12-18T00:00:00.000Z",
    updatedAt: "2026-12-18T00:00:00.000Z",
  });
  bindingHome.upsertBinding({
    id: "cnb_ext_salesforce_01",
    tenantId: EXT_TENANT,
    workspaceId: EXT_WORKSPACE,
    environment: "external",
    providerId: "salesforce",
    accountId: "acct_ext_sf_01",
    accountCustody: "spine_held",
    grantedScopes: ["crm:read"],
    status: "active",
    health: "healthy",
    createdAt: "2026-12-18T00:00:00.000Z",
    updatedAt: "2026-12-18T00:00:00.000Z",
  });

  entityStore.storeProvenEntity({
    entityId: "ent_cz_001",
    tenantId: CZ_TENANT,
    workspaceId: CZ_WORKSPACE,
    entityType: "account",
    name: "Customer Zero Baseline Account",
    status: "active",
    sourceId: "hs_acct_900",
    sourceRevision: "rev-cz-1",
    sourceBindingId: "cnb_cz_hubspot_01",
    proofId: "proof_cz_baseline",
    data: { tier: "enterprise" },
    storedAt: "2026-12-18T00:00:00.000Z",
  });

  entityStore.storeProvenEntity({
    entityId: "ent_ext_001",
    tenantId: EXT_TENANT,
    workspaceId: EXT_WORKSPACE,
    entityType: "account",
    name: "External Customer Baseline Account",
    status: "active",
    sourceId: "sf_acct_700",
    sourceRevision: "rev-ext-1",
    sourceBindingId: "cnb_ext_salesforce_01",
    proofId: "proof_ext_baseline",
    data: { tier: "growth" },
    storedAt: "2026-12-18T00:00:00.000Z",
  });

  let readAttempts = 0;
  let providerConsentPrompts = 0;

  const adapter: ScopedReadAdapter = {
    adapterId: "adapter_composio_crm_read_v1",
    providerId: "composio-crm",
    supportedOperations: ["account.read"],
    async executeScopedRead({ binding, targetRecordId }) {
      readAttempts += 1;
      // Simulate one transient network failure to verify bounded retry in ProofGate
      if (readAttempts === 1) {
        const transient = new Error("transient_upstream_timeout");
        (transient as Error & { retryable?: boolean }).retryable = true;
        throw transient;
      }
      if (binding.accountCustody !== "spine_held") {
        providerConsentPrompts += 1;
      }
      return {
        sourceId: targetRecordId,
        sourceRevision: "rev-2026-12-19-a",
        entityType: "account",
        name: "Acme Robotics Dev",
        status: "active",
        payload: {
          company_name: "Acme Robotics Dev",
          lifecycle_stage: "active",
          annual_recurring_revenue: 185000,
        },
        observedAt: "2026-12-19T14:30:00.000Z",
      };
    },
    async verifySourceRecord({ sourceId, sourceRevision }) {
      return {
        matches: sourceId === "crm_acct_dev_42" && sourceRevision === "rev-2026-12-19-a",
        sourceId,
        sourceRevision,
        verifiedAt: "2026-12-19T14:30:01.000Z",
      };
    },
  };

  const envSource: ApprovedEnvironmentToolSource = {
    environment: "development",
    sourceId: "local-dev-env-01",
    async listTools() {
      return [UNREGISTERED_TOOL];
    },
  };

  const scanner = new DiscoveryScanner(registry, new Set(["development"]));
  const configManager = new ConfigurationManager(registry, bindingHome, [adapter]);
  const proofGate = new ProofGate(bindingHome, entityStore, [adapter], { maxRetries: 2 });
  const fabric = new IntegrationFabric({
    scanner,
    configManager,
    proofGate,
    bindingHome,
    entityStore,
    getPool: (tenantId) => {
      const pool = tenantPools.get(tenantId);
      if (!pool) throw new Error(`Unknown tenant pool: ${tenantId}`);
      return pool;
    },
  });

  const snapshotProtectedTenants = () => ({
    czBindings: bindingHome.listBindings({ tenantId: CZ_TENANT }),
    extBindings: bindingHome.listBindings({ tenantId: EXT_TENANT }),
    czPool: tenantPools.get(CZ_TENANT)!.snapshot(),
    extPool: tenantPools.get(EXT_TENANT)!.snapshot(),
    czEntity: entityStore.getEntityForHost({
      tenantId: CZ_TENANT,
      hostId: "cursor",
      entityId: "ent_cz_001",
    }),
    extEntity: entityStore.getEntityForHost({
      tenantId: EXT_TENANT,
      hostId: "claude-code",
      entityId: "ent_ext_001",
    }),
  });

  return {
    registry,
    bindingHome,
    entityStore,
    tenantPools,
    devBinding,
    adapter,
    envSource,
    scanner,
    configManager,
    proofGate,
    fabric,
    getReadAttempts: () => readAttempts,
    getProviderConsentPrompts: () => providerConsentPrompts,
    snapshotProtectedTenants,
  };
}

describe("P-SPI-1: Integration Fabric first release proof", () => {
  it("discovers an unregistered dev read-only tool, reuses Spine-held auth, proves & publishes, serves 2 hosts via get_entity_detail, fails closed on revoke, and leaves Customer Zero & External untouched", async () => {
    const h = createDevFixtureHarness();
    const beforeProtected = h.snapshotProtectedTenants();

    // Two already-connected hosts share the single Spine Network MCP config.
    const hostCursor: FabricHostSession = {
      hostId: "cursor",
      tenantId: DEV_TENANT,
      workspaceId: DEV_WORKSPACE,
      mcpServerUrl: "https://mcp.spineworkspace.com/mcp",
      cachedDisplayedTools: ["get_entity_detail"],
      configVersion: "v1-single-spine-network",
    };
    const hostClaudeCode: FabricHostSession = {
      hostId: "claude-code",
      tenantId: DEV_TENANT,
      workspaceId: DEV_WORKSPACE,
      mcpServerUrl: "https://mcp.spineworkspace.com/mcp",
      cachedDisplayedTools: ["get_entity_detail"],
      configVersion: "v1-single-spine-network",
    };
    const cursorConfigBefore = JSON.stringify(hostCursor);
    const claudeConfigBefore = JSON.stringify(hostClaudeCode);

    // Precondition: the tool is genuinely unregistered in Spine and not in the dev pool.
    expect(h.registry.getTool(UNREGISTERED_TOOL.toolId)).toBeUndefined();
    expect(h.tenantPools.get(DEV_TENANT)!.listPublishedCapabilities()).toHaveLength(0);

    // Step 1: Discovery Agent scans approved Development environment.
    // Invariant: Discovery finds the tool and matches an existing capability,
    // but NEVER grants permission or publishes to the pool.
    const scan = await h.scanner.scanEnvironment({
      tenantId: DEV_TENANT,
      workspaceId: DEV_WORKSPACE,
      source: h.envSource,
    });
    expect(scan.ok).toBe(true);
    if (!scan.ok) return;
    expect(scan.discoveryIsNotEligibility).toBe(true);
    expect(scan.permissionGranted).toBe(false);
    expect(scan.candidates).toHaveLength(1);
    expect(scan.candidates[0].tool.toolId).toBe("composio_crm_get_account");
    expect(scan.candidates[0].matchedCapabilityId).toBe("crm.account.read");
    expect(scan.candidates[0].requiresNewCapability).toBe(false);
    expect(h.tenantPools.get(DEV_TENANT)!.listPublishedCapabilities()).toHaveLength(0);

    // Step 2: Configuration Manager proposes adapter/tenant/scopes/mapping
    // and reuses the existing Spine-held authorized account (IF-1 Option A).
    const proposal = await h.configManager.proposeConnection({
      tenantId: DEV_TENANT,
      workspaceId: DEV_WORKSPACE,
      environment: "development",
      candidate: scan.candidates[0],
    });
    expect(proposal.status).toBe("ready_for_proof");
    expect(proposal.reusedExistingBinding).toBe(true);
    expect(proposal.bindingId).toBe("cnb_dev_composio_crm_01");
    expect(proposal.adapterId).toBe("adapter_composio_crm_read_v1");
    expect(proposal.approvalRequired).toBe(false);
    expect(proposal.secondConsentRequired).toBe(false);
    expect(proposal.requiredScopes).toEqual(["crm:read"]);
    expect(proposal.dataMapping.fieldMap).toEqual(UNREGISTERED_TOOL.fieldMap);

    // Step 3: Proof Gate runs one scoped read (retrying the transient failure),
    // validates against the source, records evidence, stores the proven entity,
    // and publishes to the dev TenantMcpPool (keeping the 29-tool public contract).
    const activation = await h.fabric.proveAndPublish({
      tenantId: DEV_TENANT,
      workspaceId: DEV_WORKSPACE,
      proposal,
      targetRecordId: "crm_acct_dev_42",
      entityId: "ent_dev_acme_42",
    });
    expect(activation.ok).toBe(true);
    if (!activation.ok) return;
    expect(h.getReadAttempts()).toBe(2); // 1 transient error + 1 successful retry
    expect(h.getProviderConsentPrompts()).toBe(0);
    expect(activation.evidence.sourceVerified).toBe(true);
    expect(activation.evidence.sourceId).toBe("crm_acct_dev_42");
    expect(activation.evidence.sourceRevision).toBe("rev-2026-12-19-a");
    expect(activation.evidence.bindingId).toBe("cnb_dev_composio_crm_01");
    expect(activation.evidence.payloadDigest).toMatch(/^[a-f0-9]{64}$/);

    // Pool holds zero credentials and preserves the 29-tool public contract (IF-2 Option A).
    const devPool = h.tenantPools.get(DEV_TENANT)!;
    const published = devPool.listPublishedCapabilities();
    expect(published).toHaveLength(1);
    expect(published[0].publicReadTool).toBe("get_entity_detail");
    expect(published[0].publicToolContractCount).toBe(29);
    expect(findForbiddenRuntimeFields(devPool.snapshot())).toEqual([]);

    // Step 4: Two already-connected hosts read the same record via get_entity_detail
    // without any IDE config edit, reinstall, or second provider consent.
    const readFromCursor = h.fabric.readEntityForHost({
      host: hostCursor,
      entityId: "ent_dev_acme_42",
    });
    const readFromClaude = h.fabric.readEntityForHost({
      host: hostClaudeCode,
      entityId: "ent_dev_acme_42",
    });
    expect(readFromCursor.ok).toBe(true);
    expect(readFromClaude.ok).toBe(true);
    if (!readFromCursor.ok || !readFromClaude.ok) return;

    expect(readFromCursor.entity.entityId).toBe("ent_dev_acme_42");
    expect(readFromCursor.entity.name).toBe("Acme Robotics Dev");
    expect(readFromCursor.entity.sourceId).toBe("crm_acct_dev_42");
    expect(readFromCursor.entity.sourceRevision).toBe("rev-2026-12-19-a");
    expect(readFromClaude.entity).toEqual(readFromCursor.entity);

    // Zero config edits, zero reinstalls, zero second provider consents.
    expect(JSON.stringify(hostCursor)).toBe(cursorConfigBefore);
    expect(JSON.stringify(hostClaudeCode)).toBe(claudeConfigBefore);
    expect(h.getProviderConsentPrompts()).toBe(0);

    // Cross-tenant isolation: Customer Zero cannot read Dev's proven entity.
    const czCrossTenantRead = h.fabric.readEntityForHost({
      host: {
        ...hostCursor,
        tenantId: CZ_TENANT,
        workspaceId: CZ_WORKSPACE,
      },
      entityId: "ent_dev_acme_42",
    });
    expect(czCrossTenantRead.ok).toBe(false);

    // Step 5: Revoke the binding ONCE in the Single Binding Home (D-02).
    // Both hosts must fail closed, even though both still display get_entity_detail.
    const revoked = h.bindingHome.revokeBinding({
      bindingId: "cnb_dev_composio_crm_01",
      tenantId: DEV_TENANT,
      actorId: "founder-001",
      reason: "P-SPI-1 revocation verification",
    });
    expect(revoked.status).toBe("revoked");

    // Both hosts still display the tool in their cached UI/IDE state.
    expect(hostCursor.cachedDisplayedTools).toContain("get_entity_detail");
    expect(hostClaudeCode.cachedDisplayedTools).toContain("get_entity_detail");

    const afterRevokeCursor = h.fabric.readEntityForHost({
      host: hostCursor,
      entityId: "ent_dev_acme_42",
    });
    const afterRevokeClaude = h.fabric.readEntityForHost({
      host: hostClaudeCode,
      entityId: "ent_dev_acme_42",
    });
    expect(afterRevokeCursor.ok).toBe(false);
    expect(afterRevokeClaude.ok).toBe(false);
    if (!afterRevokeCursor.ok && !afterRevokeClaude.ok) {
      expect(afterRevokeCursor.reason).toBe("binding_revoked");
      expect(afterRevokeClaude.reason).toBe("binding_revoked");
    }

    // Pool route resolution also stops access immediately on revocation.
    const routeCheck = devPool.resolveCapabilityRoute("crm.account.read");
    expect(routeCheck.eligible).toBe(false);
    expect(routeCheck.reason).toBe("binding_revoked");

    // Step 6: Customer Zero and External Customer stay completely untouched.
    const afterProtected = h.snapshotProtectedTenants();
    expect(afterProtected).toEqual(beforeProtected);
  });

  it("enforces governance invariants: discovery rejects unapproved environments, and write tools / broader scopes / missing adapters / production targets require approval", async () => {
    const h = createDevFixtureHarness();

    // Unapproved environment scan fails closed.
    const prodScan = await h.scanner.scanEnvironment({
      tenantId: CZ_TENANT,
      workspaceId: CZ_WORKSPACE,
      source: {
        environment: "customer_zero",
        sourceId: "cz-prod-env",
        async listTools() {
          return [UNREGISTERED_TOOL];
        },
      },
    });
    expect(prodScan.ok).toBe(false);
    if (!prodScan.ok) {
      expect(prodScan.reason).toBe("environment_not_approved");
    }

    // Write tool in Development requires explicit approval (never self-granted).
    const writeScan = await h.scanner.scanEnvironment({
      tenantId: DEV_TENANT,
      workspaceId: DEV_WORKSPACE,
      source: {
        environment: "development",
        sourceId: "local-dev-env-write",
        async listTools() {
          return [WRITE_TOOL];
        },
      },
    });
    expect(writeScan.ok).toBe(true);
    if (!writeScan.ok) return;

    const writeProposal = await h.configManager.proposeConnection({
      tenantId: DEV_TENANT,
      workspaceId: DEV_WORKSPACE,
      environment: "development",
      candidate: writeScan.candidates[0],
    });
    expect(writeProposal.status).toBe("approval_required");
    expect(writeProposal.approvalRequired).toBe(true);
    expect(writeProposal.approvalReasons).toContain("mutating_tool_requires_approval");

    // Broader read scope beyond existing grant requires approval + consent.
    const broaderReadTool: DiscoveredEnvironmentTool = {
      ...UNREGISTERED_TOOL,
      toolId: "composio_crm_get_account_billing",
      requiredScopes: ["crm:read", "billing:read"],
    };
    const broaderProposal = await h.configManager.proposeConnection({
      tenantId: DEV_TENANT,
      workspaceId: DEV_WORKSPACE,
      environment: "development",
      candidate: {
        tool: broaderReadTool,
        matchedCapabilityId: "crm.account.read",
        requiresNewCapability: false,
        discoveryIsNotEligibility: true,
        permissionGranted: false,
      },
    });
    expect(broaderProposal.status).toBe("approval_required");
    expect(broaderProposal.approvalRequired).toBe(true);
    expect(broaderProposal.missingScopes).toEqual(["billing:read"]);

    // Missing adapter for an already-authorized Dev read-only provider emits a
    // PR draft proposal (IF-3) rather than self-activating.
    const unadaptedOperationTool: DiscoveredEnvironmentTool = {
      ...UNREGISTERED_TOOL,
      toolId: "composio_crm_list_accounts",
      operation: "account.list",
    };
    const draftProposal = await h.configManager.proposeConnection({
      tenantId: DEV_TENANT,
      workspaceId: DEV_WORKSPACE,
      environment: "development",
      candidate: {
        tool: unadaptedOperationTool,
        matchedCapabilityId: "crm.account.read",
        requiresNewCapability: false,
        discoveryIsNotEligibility: true,
        permissionGranted: false,
      },
    });
    expect(draftProposal.status).toBe("adapter_draft_required");
    expect(draftProposal.reusedExistingBinding).toBe(true);
    expect(draftProposal.adapterDraft?.deliveryTarget).toBe("pull_request");
    expect(draftProposal.approvalRequired).toBe(true);

    // Brand-new provider with neither binding nor adapter requires consent approval AND drafts an adapter PR.
    const unknownProviderTool: DiscoveredEnvironmentTool = {
      ...UNREGISTERED_TOOL,
      toolId: "linear_read_issue",
      providerId: "linear",
    };
    const newProviderProposal = await h.configManager.proposeConnection({
      tenantId: DEV_TENANT,
      workspaceId: DEV_WORKSPACE,
      environment: "development",
      candidate: {
        tool: unknownProviderTool,
        matchedCapabilityId: "crm.account.read",
        requiresNewCapability: false,
        discoveryIsNotEligibility: true,
        permissionGranted: false,
      },
    });
    expect(newProviderProposal.status).toBe("approval_required");
    expect(newProviderProposal.secondConsentRequired).toBe(true);
    expect(newProviderProposal.adapterDraft?.deliveryTarget).toBe("pull_request");

    // ProofGate refuses to publish an unapproved proposal.
    const refused = await h.fabric.proveAndPublish({
      tenantId: DEV_TENANT,
      workspaceId: DEV_WORKSPACE,
      proposal: writeProposal,
      targetRecordId: "crm_acct_dev_42",
      entityId: "ent_dev_refused",
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.reason).toBe("proposal_not_ready_for_proof");
    }
  });

  it("proves provider-agnostic P-SPI-1 across multiple non-CRM providers (Linear, Notion, Stripe) with isolated per-binding revocation", async () => {
    const registry = createCanonicalRegistry();
    registry.registerSemantic({
      id: "work.issue.read",
      domain: "work",
      name: "Read work issue",
      description: "Read a work item or issue from any connected tracker.",
      inputSchema: {
        type: "object",
        required: ["id"],
        properties: { id: { type: "string", minLength: 1 } },
      },
    });
    registry.registerSemantic({
      id: "knowledge.page.read",
      domain: "knowledge",
      name: "Read knowledge page",
      description: "Read a governed page or note from any knowledge tool.",
      inputSchema: {
        type: "object",
        required: ["id"],
        properties: { id: { type: "string", minLength: 1 } },
      },
    });
    registry.registerSemantic({
      id: "billing.invoice.read",
      domain: "billing",
      name: "Read billing invoice",
      description: "Read an invoice record from any billing provider.",
      inputSchema: {
        type: "object",
        required: ["id"],
        properties: { id: { type: "string", minLength: 1 } },
      },
    });
    const bindingHome = new InMemoryConnectionBindingHome();
    const entityStore = new InMemoryProvenEntityStore(bindingHome);
    const devPool = new InMemoryTenantMcpPool(DEV_TENANT, bindingHome);

    const providers = [
      {
        providerId: "linear",
        bindingId: "cnb_dev_linear_01",
        accountId: "acct_spine_dev_linear_01",
        scope: "issues:read",
        toolId: "linear_get_issue",
        name: "Get Linear Issue",
        domain: "work",
        operation: "issue.read",
        entityType: "work.issue",
        targetRecordId: "LIN-402",
        entityId: "ent_dev_linear_402",
        recordName: "Unify tenant binding home (D-02)",
        sourceRevision: "lin-rev-1",
        payload: { title: "Unify tenant binding home (D-02)", state: "in_progress", priority: 1 },
        fieldMap: { name: "title", status: "state", priority: "priority" },
      },
      {
        providerId: "notion",
        bindingId: "cnb_dev_notion_01",
        accountId: "acct_spine_dev_notion_01",
        scope: "pages:read",
        toolId: "notion_get_page",
        name: "Get Notion Page",
        domain: "knowledge",
        operation: "page.read",
        entityType: "knowledge.document",
        targetRecordId: "ntn_page_88",
        entityId: "ent_dev_notion_88",
        recordName: "Integration Fabric Architecture Spec",
        sourceRevision: "ntn-rev-3",
        payload: { title: "Integration Fabric Architecture Spec", status: "published", space: "Engineering" },
        fieldMap: { name: "title", status: "status", space: "space" },
      },
      {
        providerId: "stripe",
        bindingId: "cnb_dev_stripe_01",
        accountId: "acct_spine_dev_stripe_01",
        scope: "invoices:read",
        toolId: "stripe_get_invoice",
        name: "Get Stripe Invoice",
        domain: "billing",
        operation: "invoice.read",
        entityType: "billing.invoice",
        targetRecordId: "in_dev_1099",
        entityId: "ent_dev_stripe_1099",
        recordName: "Invoice #1099",
        sourceRevision: "str-rev-7",
        payload: { invoice_number: "Invoice #1099", status: "open", amount_due: 49000 },
        fieldMap: { name: "invoice_number", status: "status", amount: "amount_due" },
      },
    ] as const;

    const adapters: ScopedReadAdapter[] = [];
    const tools: DiscoveredEnvironmentTool[] = [];

    for (const p of providers) {
      bindingHome.upsertBinding({
        id: p.bindingId,
        tenantId: DEV_TENANT,
        workspaceId: DEV_WORKSPACE,
        environment: "development",
        providerId: p.providerId,
        accountId: p.accountId,
        accountCustody: "spine_held",
        grantedScopes: [p.scope],
        status: "active",
        health: "healthy",
        createdAt: "2026-12-19T00:00:00.000Z",
        updatedAt: "2026-12-19T00:00:00.000Z",
      });

      tools.push({
        toolId: p.toolId,
        name: p.name,
        description: `Read ${p.providerId} record in development.`,
        providerId: p.providerId,
        sourceKind: "provider_api",
        environment: "development",
        domain: p.domain,
        operation: p.operation,
        entityType: p.entityType,
        readOnly: true,
        requiredScopes: [p.scope],
        inputSchema: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string" } },
        },
        fieldMap: p.fieldMap,
      });

      adapters.push({
        adapterId: `adapter_${p.providerId}_read_v1`,
        providerId: p.providerId,
        supportedOperations: [p.operation],
        async executeScopedRead({ targetRecordId }) {
          return {
            sourceId: targetRecordId,
            sourceRevision: p.sourceRevision,
            entityType: p.entityType,
            name: p.recordName,
            status: "status" in p.payload ? String(p.payload.status) : String(p.payload.state),
            payload: { ...p.payload },
            observedAt: "2026-12-19T15:00:00.000Z",
          };
        },
        async verifySourceRecord({ sourceId, sourceRevision }) {
          return {
            matches: sourceId === p.targetRecordId && sourceRevision === p.sourceRevision,
            sourceId,
            sourceRevision,
            verifiedAt: "2026-12-19T15:00:01.000Z",
          };
        },
      });
    }

    const scanner = new DiscoveryScanner(registry, new Set(["development"]));
    const configManager = new ConfigurationManager(registry, bindingHome, adapters);
    const proofGate = new ProofGate(bindingHome, entityStore, adapters, { maxRetries: 1 });
    const fabric = new IntegrationFabric({
      scanner,
      configManager,
      proofGate,
      bindingHome,
      entityStore,
      getPool: () => devPool,
    });

    const scan = await scanner.scanEnvironment({
      tenantId: DEV_TENANT,
      workspaceId: DEV_WORKSPACE,
      source: {
        environment: "development",
        sourceId: "dev-multi-provider-01",
        async listTools() {
          return tools;
        },
      },
    });
    expect(scan.ok).toBe(true);
    if (!scan.ok) return;
    expect(scan.candidates).toHaveLength(3);

    const hostCursor: FabricHostSession = {
      hostId: "cursor",
      tenantId: DEV_TENANT,
      workspaceId: DEV_WORKSPACE,
      mcpServerUrl: "https://mcp.spineworkspace.com/mcp",
      cachedDisplayedTools: ["get_entity_detail"],
      configVersion: "v1-single-spine-network",
    };
    const hostClaude: FabricHostSession = {
      ...hostCursor,
      hostId: "claude-code",
    };

    for (let i = 0; i < providers.length; i += 1) {
      const p = providers[i];
      const candidate = scan.candidates[i];
      const proposal = await configManager.proposeConnection({
        tenantId: DEV_TENANT,
        workspaceId: DEV_WORKSPACE,
        environment: "development",
        candidate,
      });
      expect(proposal.status).toBe("ready_for_proof");
      expect(proposal.bindingId).toBe(p.bindingId);

      const activation = await fabric.proveAndPublish({
        tenantId: DEV_TENANT,
        workspaceId: DEV_WORKSPACE,
        proposal,
        targetRecordId: p.targetRecordId,
        entityId: p.entityId,
      });
      expect(activation.ok).toBe(true);

      const r1 = fabric.readEntityForHost({ host: hostCursor, entityId: p.entityId });
      const r2 = fabric.readEntityForHost({ host: hostClaude, entityId: p.entityId });
      expect(r1.ok).toBe(true);
      expect(r2.ok).toBe(true);
      if (r1.ok && r2.ok) {
        expect(r1.entity.name).toBe(p.recordName);
        expect(r2.entity).toEqual(r1.entity);
      }
    }

    expect(devPool.listPublishedCapabilities()).toHaveLength(3);
    expect(findForbiddenRuntimeFields(devPool.snapshot())).toEqual([]);

    // Revoke ONLY Linear: both hosts fail closed for Linear while Notion & Stripe remain readable.
    bindingHome.revokeBinding({
      bindingId: "cnb_dev_linear_01",
      tenantId: DEV_TENANT,
      actorId: "founder-001",
      reason: "Isolated provider revocation proof",
    });

    expect(fabric.readEntityForHost({ host: hostCursor, entityId: "ent_dev_linear_402" }).ok).toBe(false);
    expect(fabric.readEntityForHost({ host: hostClaude, entityId: "ent_dev_linear_402" }).ok).toBe(false);
    expect(fabric.readEntityForHost({ host: hostCursor, entityId: "ent_dev_notion_88" }).ok).toBe(true);
    expect(fabric.readEntityForHost({ host: hostClaude, entityId: "ent_dev_stripe_1099" }).ok).toBe(true);
  });
});
