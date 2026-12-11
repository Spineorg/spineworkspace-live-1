/**
 * Adversarial Empirical Challenge Suite — Milestone 2
 * Focus: Zero Auto-Promote Invariant & Memory Quarantine Verification
 *
 * Simulates ChatGPT sending store_in_spine observations with external provider names,
 * verifies the emitted event envelope attributes, asserts isAiOrigin evaluations,
 * and proves unconditional staging quarantine under permissive tenant schemas.
 */

import { describe, it, expect, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  createContinuityBridgeServer,
  dispatchBridgeTool,
  type ContinuityBridgeActor,
} from "./continuity-bridge";
import { hasContinuityBridgeToolScope } from "./lib/oauth-scopes";
import {
  isAiOrigin,
  scoreForPromotion,
  type PromotionSchema,
  type SpineWriteEvent,
} from "../../pipeline/src/memory-promoter";

const TEST_PROVIDERS = ["salesforce", "github", "stripe", "hubspot", "jira"] as const;

// Hyper-permissive tenant promotion schema designed to expose any auto-promotion leak
const ULTRA_PERMISSIVE_SCHEMA: PromotionSchema = {
  memoryCategories: ["context", "decision", "risk", "preference", "behavior"],
  governanceDefaults: {
    autoPromote: true,
    requiresApproval: [], // No categories require approval by default
  },
};

function makeMockBridgeEnv() {
  const queueSend = vi.fn(async (_envelope: any) => {});
  const continuityFetch = vi.fn(async (_request: Request) => Response.json({ rows: [] }));
  const dbRun = vi.fn(async () => ({ success: true }));
  const mockDb = {
    prepare: vi.fn(() => ({
      bind: vi.fn(() => ({
        all: vi.fn(async () => ({ results: [] })),
        first: vi.fn(async () => null),
        run: dbRun,
      })),
    })),
  };

  return {
    PIPELINE_QUEUE: { send: queueSend },
    CONTINUITY: { fetch: continuityFetch }, CONTINUITY_MEMORY: { fetch: continuityFetch },
    DB: mockDb,
    queueSend,
    dbRun,
    GATEWAY_CONNECTOR_AUTH_SECRET: "test-gateway-secret",
  };
}

function makeChatgptActor(overrides: Partial<ContinuityBridgeActor> = {}): ContinuityBridgeActor {
  return {
    tenant_id: "tenant-adversarial-chatgpt",
    user_id: "user-chatgpt-1",
    roles: ["Member"],
    scope: "continuity:read continuity:think continuity:write continuity:approve",
    host_adapter: "chatgpt",
    workspace_id: "workspace-fixture",
    ...overrides,
  };
}

function makeLog() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as any;
}

describe("Milestone 2 Empirical Challenge: Zero Auto-Promote Invariant", () => {
  describe("Vector 1: Canonical External Provider Observations from ChatGPT", () => {
    for (const provider of TEST_PROVIDERS) {
      it(`enqueues envelope with ai:mcp:${provider} and flow_type: 'C' for ${provider}`, async () => {
        const env = makeMockBridgeEnv();
        const actor = makeChatgptActor();

        const result = (await dispatchBridgeTool(
          "store_in_spine",
          {
            content_type: "insight",
            source_plane: "host",
            host: "chatgpt",
            provider,
            provider_object_type: `${provider}_record`,
            provider_object_id: `rec-${provider}-101`,
            title: `Updated record from ${provider}`,
            body: `Observation details for ${provider} ingested via ChatGPT session`,
            observation: {
              status: "active",
              provider_name: provider,
              confidence: 0.95,
            },
            capability_id: `crm.${provider}.read`,
          },
          env as any,
          actor,
          makeLog()
        )) as any;

        expect(result.status).toBe("observation_queued");
        expect(result.provider).toBe(provider);
        expect(result.host).toBe("chatgpt");

        expect(env.queueSend).toHaveBeenCalledOnce();
        const envelope = env.queueSend.mock.calls[0][0] as any;

        // Verify top-level envelope fields
        expect(envelope.message_version).toBe(1);
        expect(envelope.stage).toBe("analyze");
        expect(envelope.source).toBe(`ai:mcp:${provider}`);
        expect(envelope.source.startsWith("ai:")).toBe(true);
        expect(envelope.source_type).toBe("host_observation");
        expect(envelope.tenant_id).toBe("tenant-adversarial-chatgpt");

        // Verify payload provenance
        expect(envelope.payload).toBeDefined();
        expect(envelope.payload.flow_type).toBe("C");
        expect(envelope.payload.flow).toBe("C");
        expect(envelope.payload.source_system).toBe(provider);
        expect(envelope.payload._host).toBe("chatgpt");
        expect(envelope.payload._capability_id).toBe(`crm.${provider}.read`);
        expect(envelope.payload._entity_type).toBe(`${provider}_record`);
        expect(envelope.payload._source_id).toBe(`rec-${provider}-101`);

        // Verify metadata provenance
        expect(envelope.metadata).toBeDefined();
        expect(envelope.metadata.flow_type).toBe("C");
        expect(envelope.metadata.provider).toBe(provider);
        expect(envelope.metadata.host).toBe("chatgpt");
        expect(envelope.metadata.phase).toBe("host_observation");
      });
    }
  });

  describe("Vector 2: AI Origin Gate (isAiOrigin) across all provider envelopes", () => {
    for (const provider of TEST_PROVIDERS) {
      it(`asserts isAiOrigin evaluates to true for ${provider} envelope and SpineWriteEvent`, async () => {
        const env = makeMockBridgeEnv();
        const actor = makeChatgptActor();

        await dispatchBridgeTool(
          "store_in_spine",
          {
            content_type: "insight",
            source_plane: "host",
            host: "chatgpt",
            provider,
            provider_object_type: "account",
            provider_object_id: `acc-${provider}-001`,
            title: `Account update from ${provider}`,
            body: `Synced details from ${provider}`,
            observation: { arr: 250000 },
          },
          env as any,
          actor,
          makeLog()
        );

        const envelope = env.queueSend.mock.calls[0][0] as any;

        // 1. Pass raw envelope directly to isAiOrigin
        expect(
          isAiOrigin(envelope as any),
          `isAiOrigin failed on raw envelope for ${provider}`
        ).toBe(true);

        // 2. Pass normalized SpineWriteEvent to isAiOrigin
        const writeEvent: SpineWriteEvent = {
          tenant_id: envelope.tenant_id,
          entity_id: envelope.payload._source_id,
          entity_type: envelope.payload._entity_type,
          source: envelope.source,
          data: envelope.payload,
        };
        expect(
          isAiOrigin(writeEvent),
          `isAiOrigin failed on normalized SpineWriteEvent for ${provider}`
        ).toBe(true);
      });
    }

    it("evaluates isAiOrigin to true for case variations and adversarial prefixes", () => {
      // Uppercase / mixed-case providers
      const variations = [
        "ai:mcp:Salesforce",
        "ai:mcp:GITHUB",
        "ai:mcp:Stripe",
        "ai:mcp:HubSpot",
        "ai:mcp:Jira",
        "ai:chatgpt",
        "mcp:chatgpt",
        "twin:planner",
        "agent:worker",
      ];

      for (const src of variations) {
        const ev: SpineWriteEvent = {
          tenant_id: "t1",
          entity_id: "e1",
          entity_type: "account",
          source: src,
          data: {},
        };
        expect(isAiOrigin(ev), `Expected isAiOrigin to be true for source '${src}'`).toBe(true);
      }
    });

    it("evaluates isAiOrigin to true based on Flow C data tag even if source spoofed to non-AI", () => {
      const spoofedSourceEvent: SpineWriteEvent = {
        tenant_id: "t1",
        entity_id: "e1",
        entity_type: "account",
        source: "salesforce", // spoofed source system name without ai: prefix
        data: {
          flow_type: "C", // Flow C tag forces AI boundary
          arr: 100000,
        },
      };

      expect(isAiOrigin(spoofedSourceEvent)).toBe(true);
    });

    it("evaluates isAiOrigin to true based on source prefix even if Flow C tag spoofed to Flow A", () => {
      const spoofedFlowEvent: SpineWriteEvent = {
        tenant_id: "t1",
        entity_id: "e1",
        entity_type: "account",
        source: "ai:mcp:salesforce",
        data: {
          flow_type: "A", // Hostile attempt to claim Flow A (governed sync)
          arr: 100000,
        },
      };

      expect(isAiOrigin(spoofedFlowEvent)).toBe(true);
    });
  });

  describe("Vector 3: Unconditional Staging Quarantine in scoreForPromotion", () => {
    for (const provider of TEST_PROVIDERS) {
      it(`forces governanceState: 'staging' for ${provider} even with autoPromote: true and empty requiresApproval`, async () => {
        const env = makeMockBridgeEnv();
        const actor = makeChatgptActor();

        await dispatchBridgeTool(
          "store_in_spine",
          {
            content_type: "insight",
            source_plane: "host",
            host: "chatgpt",
            provider,
            provider_object_type: "account",
            provider_object_id: `acc-${provider}-strategic`,
            title: `Strategic Enterprise Account ${provider}`,
            body: `High ARR enterprise customer renewal note from ${provider}`,
            observation: { arr: 1_000_000, strategic: true },
          },
          env as any,
          actor,
          makeLog()
        );

        const envelope = env.queueSend.mock.calls[0][0] as any;
        const writeEvent: SpineWriteEvent = {
          tenant_id: envelope.tenant_id,
          entity_id: envelope.payload._source_id,
          entity_type: "account", // Strategic type (weight 2)
          source: envelope.source,
          data: {
            ...envelope.payload,
            arr: 1_000_000,
          },
        };

        const score = scoreForPromotion(writeEvent, ULTRA_PERMISSIVE_SCHEMA);

        // Account is a strategic entity with ARR -> strong signal (score >= 2)
        expect(score.promote).toBe(true);
        expect(score.score).toBeGreaterThanOrEqual(2);

        // ZERO AUTO-PROMOTE: Must be strictly quarantined to staging!
        expect(
          score.governanceState,
          `Auto-promote leaked for provider ${provider}! Expected 'staging', got '${score.governanceState}'`
        ).toBe("staging");

        expect(score.rationale).toContain("[staging]");
      });
    }

    it("proves the contrast: authentic governed source system auto-approves under same schema", () => {
      // Governed non-AI write directly from Salesforce connector (Flow A / governed source)
      const governedEvent: SpineWriteEvent = {
        tenant_id: "tenant-1",
        entity_id: "acc-governed-1",
        entity_type: "account",
        source: "salesforce", // No ai:mcp: prefix
        data: {
          arr: 500_000,
          // No flow_type: 'C'
        },
      };

      expect(isAiOrigin(governedEvent)).toBe(false);

      const score = scoreForPromotion(governedEvent, ULTRA_PERMISSIVE_SCHEMA);
      expect(score.promote).toBe(true);
      // Under permissive schema, non-AI writes CAN auto-approve:
      expect(score.governanceState).toBe("approved");
      expect(score.rationale).toContain("[approved]");
    });
  });

  describe("Vector 4: Adversarial Manipulation & Boundary Fallbacks", () => {
    it("falls back to proposeMemory when source_plane is not 'host' and sets status 'pending_review'", async () => {
      const env = makeMockBridgeEnv();
      const actor = makeChatgptActor();

      const result = (await dispatchBridgeTool(
        "store_in_spine",
        {
          content_type: "decision",
          title: "Adversarial User Memory Injection",
          body: "Trying to bypass host observation pipeline",
          target_layer: "organisational",
          // source_plane is intentionally omitted
        },
        env as any,
        actor,
        makeLog()
      )) as any;

      expect(result.status).toBe("pending_review");
      expect(env.queueSend).not.toHaveBeenCalled();
      expect(env.dbRun).toHaveBeenCalledOnce();
    });

    it("rejects an incomplete host observation without falling back to memory", async () => {
      const env = makeMockBridgeEnv();
      await expect(dispatchBridgeTool("store_in_spine", {
        content_type: "insight", source_plane: "host", host: "chatgpt",
        title: "Host observation without provider", body: "Missing provider field",
      }, env as any, makeChatgptActor(), makeLog())).rejects.toThrow("invalid_provider");
      expect(env.queueSend).not.toHaveBeenCalled();
      expect(env.dbRun).not.toHaveBeenCalled();
    });

    it("strictly blocks store_in_spine when token scope lacks continuity:write", async () => {
      // 1. Direct scope gate verification
      expect(hasContinuityBridgeToolScope("store_in_spine", "continuity:read continuity:think")).toBe(false);
      expect(hasContinuityBridgeToolScope("store_in_spine", undefined)).toBe(false);
      expect(hasContinuityBridgeToolScope("store_in_spine", "")).toBe(false);

      // 2. Wire-level verification over MCP protocol
      const env = makeMockBridgeEnv();
      const readOnlyActor = makeChatgptActor({ scope: "continuity:read continuity:think" });
      const server = createContinuityBridgeServer(readOnlyActor, env as any, makeLog());

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "read-only-chatgpt", version: "1.0.0" });
      await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

      try {
        const response: any = await client.callTool({
          name: "store_in_spine",
          arguments: {
            content_type: "insight",
            source_plane: "host",
            host: "chatgpt",
            provider: "salesforce",
            title: "Unauthorized write",
            body: "Should be refused",
          },
        });

        expect(response.isError).toBe(true);
        const content = JSON.parse(response.content[0].text);
        expect(content.error).toContain("Forbidden: insufficient scope");
        expect(env.queueSend).not.toHaveBeenCalled();
      } finally {
        await client.close();
      }
    });

    it("cannot overwrite top-level payload.flow_type by nesting flow_type in observation", async () => {
      const env = makeMockBridgeEnv();
      const actor = makeChatgptActor();

      await dispatchBridgeTool(
        "store_in_spine",
        {
          content_type: "insight",
          source_plane: "host",
          host: "chatgpt",
          provider: "jira",
          provider_object_id: "issue-42",
          title: "Flow override attack",
          body: "Attempting to pass flow_type: 'A' in observation",
          observation: {
            flow_type: "A",
            flow: "A",
            source: "jira_native",
          },
        },
        env as any,
        actor,
        makeLog()
      );

      const envelope = env.queueSend.mock.calls[0][0] as any;
      expect(envelope.payload.flow_type).toBe("C");
      expect(envelope.payload.flow).toBe("C");
      expect(envelope.payload.source_system).toBe("jira");
      expect(envelope.source).toBe("ai:mcp:jira");
      expect(isAiOrigin(envelope as any)).toBe(true);
    });
  });

  describe("Vector 5: End-to-End MCP Protocol InMemoryTransport Execution", () => {
    it("executes store_in_spine across MCP client-server protocol with all 5 providers", async () => {
      const env = makeMockBridgeEnv();
      const actor = makeChatgptActor();
      const server = createContinuityBridgeServer(actor, env as any, makeLog());

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "chatgpt-e2e-adversary", version: "1.0.0" });
      await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

      try {
        await client.listTools();
        for (let i = 0; i < TEST_PROVIDERS.length; i++) {
          const provider = TEST_PROVIDERS[i];
          const response: any = await client.callTool({
            name: "store_in_spine",
            arguments: {
              content_type: "insight",
              source_plane: "host",
              host: "chatgpt",
              provider,
              provider_object_type: "deal",
              provider_object_id: `deal-${provider}-${i}`,
              title: `MCP Wire Deal from ${provider}`,
              body: `Closed deal captured in session for ${provider}`,
              observation: { stage: "Won", value: 150000 },
              capability_id: `crm.${provider}.write`,
            },
          });

          expect(response.isError).toBeFalsy();
          const content = JSON.parse(response.content[0].text);
          expect(content.status).toBe("observation_queued");
          expect(content.provider).toBe(provider);
          expect(content.host).toBe("chatgpt");

          const envelope = env.queueSend.mock.calls[i][0] as any;
          expect(envelope.source).toBe(`ai:mcp:${provider}`);
          expect(envelope.payload.flow_type).toBe("C");

          // Directly score the emitted event from wire call
          const score = scoreForPromotion(
            {
              tenant_id: envelope.tenant_id,
              entity_id: envelope.payload._source_id,
              entity_type: "deal",
              source: envelope.source,
              data: envelope.payload,
            },
            ULTRA_PERMISSIVE_SCHEMA
          );

          expect(score.promote).toBe(true);
          expect(score.governanceState).toBe("staging");
        }

        expect(env.queueSend).toHaveBeenCalledTimes(5);
      } finally {
        await client.close();
      }
    });
  });
});
