import { describe, it, expect, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  toolsForDistributionProfile,
  scopesForDistributionProfile,
  hasContinuityBridgeToolScope,
  BRIDGE_DISTRIBUTION_PROFILES,
} from "./lib/oauth-scopes";
import {
  createContinuityBridgeServer,
  PUBLIC_CONTINUITY_BRIDGE_TOOL_DEFINITIONS,
  INTERNAL_CONTINUITY_BRIDGE_TOOL_DEFINITIONS,
  type ContinuityBridgeActor,
} from "./continuity-bridge";

const ALL_BRIDGE_TOOLS = [
  "get_my_continuity",
  "get_active_context",
  "get_my_focus",
  "get_context",
  "get_changes",
  "get_related",
  "get_history",
  "get_commitments",
  "get_decisions",
  "get_permitted_memory",
  "get_relevant_knowledge",
  "ask_twin",
  "assign_twin",
  "get_prepared_work",
  "get_available_actions",
  "prepare_action",
  "get_action_plan",
  "approve_action",
  "store_in_spine",
  "get_goals",
  "get_kpis",
  "get_signals",
  "get_work",
  "get_evidence",
  "get_business_context",
  "get_context_continuity",
  "get_entity_detail",
  "get_change_impact",
  "get_impact_summary",
  // Internal/elevated tools
  "project_context",
  "relay_state",
  "handoff_agent",
  "delegate_action",
  "fetch_secret_refs",
];

const INTERNAL_TOOLS = [
  "project_context",
  "relay_state",
  "handoff_agent",
  "delegate_action",
  "fetch_secret_refs",
];

const UNSCOPED_READ_TOOLS = [
  "get_my_continuity",
  "get_active_context",
  "get_my_focus",
  "get_context",
  "get_changes",
  "get_related",
  "get_history",
  "get_commitments",
  "get_decisions",
  "get_permitted_memory",
  "get_relevant_knowledge",
  "get_prepared_work",
  "get_available_actions",
  "get_action_plan",
  "get_goals",
  "get_kpis",
  "get_signals",
  "get_work",
  "get_evidence",
  "get_business_context",
  "get_context_continuity",
  "get_entity_detail",
  "get_change_impact",
  "get_impact_summary",
];

const PRIVILEGED_MUTATION_TOOLS = [
  "store_in_spine",
  "prepare_action",
  "approve_action",
  "ask_twin",
  "assign_twin",
];

function makeMockContinuityEnv() {
  const continuityFetch = vi.fn(async (request: Request) => {
    const url = new URL(request.url);
    if (url.pathname === "/v1/continuity/entity-read") {
      return Response.json({ rows: [] });
    }
    if (url.pathname === "/v1/continuity/assemble") {
      return Response.json({
        scopes: { org: [], team: [], role: [], personal: [] },
      });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  });

  const queueSend = vi.fn(async (_envelope: any) => {});

  const mockDb = {
    prepare: vi.fn(() => ({
      bind: vi.fn(() => ({
        all: vi.fn(async () => ({ results: [] })),
        first: vi.fn(async () => null),
        run: vi.fn(async () => ({ success: true })),
      })),
    })),
  };

  return {
    CONTINUITY: { fetch: continuityFetch }, CONTINUITY_MEMORY: { fetch: continuityFetch },
    DB: mockDb,
    PIPELINE_QUEUE: { send: queueSend },
    queueSend,
    GATEWAY_CONNECTOR_AUTH_SECRET: "test-gateway-secret",
  };
}

function makeActor(overrides: Partial<ContinuityBridgeActor> = {}): ContinuityBridgeActor {
  return {
    tenant_id: "tenant-adversarial-test",
    user_id: "user-adversarial-123",
    roles: ["Member"],
    scope: "continuity:read continuity:think continuity:write continuity:approve",
    host_adapter: "chatgpt",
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

describe("Milestone 2 Adversarial Stress Testing — Tool Distribution & Scopes", () => {
  describe("Vector 1: Attempt to invoke internal tools as chatgpt", () => {
    it("strips all 5 internal tools in toolsForDistributionProfile('chatgpt')", () => {
      const allKnown = ALL_BRIDGE_TOOLS.map((name) => ({ name }));
      const distributed = toolsForDistributionProfile("chatgpt", allKnown);
      const exposedNames = new Set(distributed.map((t) => t.name));

      expect(distributed).toHaveLength(29);
      expect(BRIDGE_DISTRIBUTION_PROFILES.chatgpt.allowed).toHaveLength(29);
      expect(INTERNAL_CONTINUITY_BRIDGE_TOOL_DEFINITIONS).toHaveLength(5);
      for (const internalTool of INTERNAL_TOOLS) {
        expect(
          exposedNames.has(internalTool),
          `Internal tool '${internalTool}' leaked into ChatGPT distribution profile`
        ).toBe(false);
      }
    });

    it("hasContinuityBridgeToolScope denies all 5 internal tools under ChatGPT public scopes", () => {
      const publicScopes = scopesForDistributionProfile("chatgpt").join(" ");
      expect(publicScopes).toBe("continuity:read continuity:observe continuity:think continuity:write continuity:approve");

      for (const internalTool of INTERNAL_TOOLS) {
        const allowed = hasContinuityBridgeToolScope(internalTool, publicScopes);
        expect(
          allowed,
          `hasContinuityBridgeToolScope permitted internal tool '${internalTool}' under public scopes`
        ).toBe(false);
      }
    });

    it("rejects over MCP wire when ChatGPT attempts to call any of the 5 internal tools", async () => {
      const env = makeMockContinuityEnv();
      const actor = makeActor({
        host_adapter: "chatgpt",
        scope: "continuity:read continuity:think continuity:write continuity:approve",
      });
      const server = createContinuityBridgeServer(actor, env as any, makeLog());

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "chatgpt-adversary", version: "1.0.0" });
      await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

      try {
        for (const internalTool of INTERNAL_TOOLS) {
          const response: any = await client.callTool({
            name: internalTool,
            arguments: {
              target: { actorType: "tool", actorId: "test" },
              purpose: "unauthorized-exfiltration",
            },
          });

          expect(
            response.isError,
            `Expected callTool for '${internalTool}' to fail with isError=true`
          ).toBe(true);

          const content = JSON.parse(response.content[0].text);
          expect(
            content.error,
            `Expected '${internalTool}' to return 'Forbidden: insufficient scope'`
          ).toContain("Forbidden: insufficient scope");
        }
      } finally {
        await client.close();
      }
    });

    it("resists privilege escalation: cannot invoke delegate_action with continuity:write alone", () => {
      expect(hasContinuityBridgeToolScope("delegate_action", "continuity:write")).toBe(false);
      expect(hasContinuityBridgeToolScope("delegate_action", "context:share")).toBe(false);
      expect(hasContinuityBridgeToolScope("delegate_action", "continuity:write context:share")).toBe(true);
    });

    it("resists blanket bypass: mcp:tools superscope does NOT grant internal tools or approve_action", () => {
      for (const internalTool of INTERNAL_TOOLS) {
        expect(hasContinuityBridgeToolScope(internalTool, "mcp:tools")).toBe(false);
      }
      expect(hasContinuityBridgeToolScope("approve_action", "mcp:tools")).toBe(false);
      expect(hasContinuityBridgeToolScope("store_in_spine", "mcp:tools")).toBe(false);
    });
  });

  describe("Vector 2: Unauthenticated / empty token scopes isolation", () => {
    const emptyScopeVariations = [undefined, "", "   ", "\t", "\n"];

    it("hasContinuityBridgeToolScope allows ONLY the 24 unscoped read tools when scope is empty/undefined", () => {
      for (const scopeVariation of emptyScopeVariations) {
        // All 24 read tools must be allowed
        for (const readTool of UNSCOPED_READ_TOOLS) {
          expect(
            hasContinuityBridgeToolScope(readTool, scopeVariation),
            `Expected unscoped read tool '${readTool}' to be accessible with scope='${scopeVariation}'`
          ).toBe(true);
        }

        // All 5 write/think/approve tools must be strictly DENIED
        for (const mutTool of PRIVILEGED_MUTATION_TOOLS) {
          expect(
            hasContinuityBridgeToolScope(mutTool, scopeVariation),
            `Privileged tool '${mutTool}' MUST be denied when scope='${scopeVariation}'`
          ).toBe(false);
        }

        // All 5 internal tools must be strictly DENIED
        for (const internalTool of INTERNAL_TOOLS) {
          expect(
            hasContinuityBridgeToolScope(internalTool, scopeVariation),
            `Internal tool '${internalTool}' MUST be denied when scope='${scopeVariation}'`
          ).toBe(false);
        }
      }
    });

    it("lists exactly the 24 unscoped read tools over MCP wire when caller is unauthenticated/empty scope", async () => {
      const env = makeMockContinuityEnv();
      const actor = makeActor({ scope: undefined });
      const server = createContinuityBridgeServer(actor, env as any, makeLog());

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "unauthenticated-client", version: "1.0.0" });
      await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

      try {
        const toolList = await client.listTools();
        const exposedNames = toolList.tools.map((t) => t.name);

        expect(exposedNames).toHaveLength(24);
        expect(new Set(exposedNames)).toEqual(new Set(UNSCOPED_READ_TOOLS));

        // Zero privileged tools exposed
        for (const mutTool of PRIVILEGED_MUTATION_TOOLS) {
          expect(exposedNames).not.toContain(mutTool);
        }

        // Zero internal tools exposed
        for (const internalTool of INTERNAL_TOOLS) {
          expect(exposedNames).not.toContain(internalTool);
        }
      } finally {
        await client.close();
      }
    });

    it("rejects privileged write/approve/think tool calls over MCP wire when caller has empty scope", async () => {
      const env = makeMockContinuityEnv();
      const actor = makeActor({ scope: "" });
      const server = createContinuityBridgeServer(actor, env as any, makeLog());

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "empty-scope-client", version: "1.0.0" });
      await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

      try {
        for (const mutTool of PRIVILEGED_MUTATION_TOOLS) {
          const response: any = await client.callTool({
            name: mutTool,
            arguments: {},
          });

          expect(
            response.isError,
            `Expected callTool for '${mutTool}' to fail when scope is empty`
          ).toBe(true);

          const content = JSON.parse(response.content[0].text);
          expect(content.error).toContain("Forbidden: insufficient scope");
        }
      } finally {
        await client.close();
      }
    });
  });

  describe("Vector 3: All 29 ratified tools callable with full public scopes", () => {
    const publicScopes = "continuity:read continuity:think continuity:write continuity:approve";

    it("hasContinuityBridgeToolScope passes for every one of the 29 ratified tools", () => {
      expect(PUBLIC_CONTINUITY_BRIDGE_TOOL_DEFINITIONS).toHaveLength(29);

      for (const toolDef of PUBLIC_CONTINUITY_BRIDGE_TOOL_DEFINITIONS) {
        expect(
          hasContinuityBridgeToolScope(toolDef.name, publicScopes),
          `Tool '${toolDef.name}' should pass scope check with full public scopes`
        ).toBe(true);
      }
    });

    it("lists all 29 tools over MCP wire for client with public scopes", async () => {
      const env = makeMockContinuityEnv();
      const actor = makeActor({ scope: publicScopes });
      const server = createContinuityBridgeServer(actor, env as any, makeLog());

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "public-client", version: "1.0.0" });
      await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

      try {
        const toolList = await client.listTools();
        const exposedNames = toolList.tools.map((t) => t.name);

        expect(exposedNames).toHaveLength(29);
        for (const toolDef of PUBLIC_CONTINUITY_BRIDGE_TOOL_DEFINITIONS) {
          expect(exposedNames).toContain(toolDef.name);
        }
      } finally {
        await client.close();
      }
    });

    it("every single one of the 29 ratified tools passes the scope gate over MCP wire", async () => {
      const env = makeMockContinuityEnv();
      const actor = makeActor({ scope: publicScopes });
      const server = createContinuityBridgeServer(actor, env as any, makeLog());

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "public-client-call-all", version: "1.0.0" });
      await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

      try {
        for (const toolDef of PUBLIC_CONTINUITY_BRIDGE_TOOL_DEFINITIONS) {
          const response: any = await client.callTool({
            name: toolDef.name,
            arguments: {},
          });

          // If there is an error, it MUST NOT be a scope rejection!
          if (response.isError) {
            const content = JSON.parse(response.content[0].text);
            expect(
              content.error,
              `Tool '${toolDef.name}' was unexpectedly blocked by scope gate`
            ).not.toContain("Forbidden: insufficient scope");
          }
        }
      } finally {
        await client.close();
      }
    });
  });

  describe("Vector 4: Delimiter and malformed scopes adversarial tests", () => {
    it("handles multiple spaces and whitespace variations in token scope string", () => {
      const messyScopes = "  continuity:read    continuity:think   continuity:write   continuity:approve  ";
      expect(hasContinuityBridgeToolScope("store_in_spine", messyScopes)).toBe(true);
      expect(hasContinuityBridgeToolScope("ask_twin", messyScopes)).toBe(true);
      expect(hasContinuityBridgeToolScope("get_business_context", messyScopes)).toBe(true);
      expect(hasContinuityBridgeToolScope("approve_action", messyScopes)).toBe(true);
    });

    it("rejects comma-delimited scopes (OAuth 2.0 RFC 6749 requires space-delimited)", () => {
      const commaScopes = "continuity:read,continuity:write,continuity:approve";
      // Split on space yields one token "continuity:read,continuity:write,continuity:approve" which matches none
      expect(hasContinuityBridgeToolScope("store_in_spine", commaScopes)).toBe(false);
      expect(hasContinuityBridgeToolScope("approve_action", commaScopes)).toBe(false);
    });

    it("prevents scope prefix collision / substring spoofing", () => {
      expect(hasContinuityBridgeToolScope("approve_action", "continuity:approve_fake")).toBe(false);
      expect(hasContinuityBridgeToolScope("store_in_spine", "fake:continuity:write")).toBe(false);
      expect(hasContinuityBridgeToolScope("ask_twin", "continuity:thinking")).toBe(false);
    });

    it("enforces case-sensitivity on scopes", () => {
      expect(hasContinuityBridgeToolScope("approve_action", "CONTINUITY:APPROVE")).toBe(false);
      expect(hasContinuityBridgeToolScope("store_in_spine", "CONTINUITY:WRITE")).toBe(false);
    });
  });

  describe("Vector 5: Prototype pollution and unexpected tool name attacks", () => {
    it("rejects prototype keys as tool names instead of crashing the scope check", () => {
      // Scope maps are read with an own-property lookup, so inherited keys such as
      // 'toString' resolve to no required scopes and fail closed.
      for (const name of ["toString", "valueOf", "hasOwnProperty", "constructor", "__proto__"]) {
        expect(hasContinuityBridgeToolScope(name, "continuity:read"), name).toBe(false);
        expect(hasContinuityBridgeToolScope(name, undefined), name).toBe(false);
      }
    });

    it("evaluates impact over MCP wire when client calls 'toString'", async () => {
      const env = makeMockContinuityEnv();
      const actor = makeActor({ scope: "continuity:read continuity:think continuity:write continuity:approve" });
      const server = createContinuityBridgeServer(actor, env as any, makeLog());

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "chatgpt-client", version: "1.0.0" });
      await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

      try {
        const result = (await client.callTool({ name: "toString", arguments: {} })) as {
          isError?: boolean;
          content: Array<{ type: string; text: string }>;
        };
        expect(result.isError).toBe(true);
        expect(JSON.parse(result.content[0].text)).toEqual({ error: "Forbidden: insufficient scope" });
      } finally {
        await client.close();
      }
    });

    it("safely rejects path traversal, injection, and empty strings in tool name", () => {
      const maliciousNames = [
        "../secret",
        "store_in_spine; DROP TABLE spine_entities;",
        "<script>alert(1)</script>",
        "",
        "   ",
        "null",
        "undefined",
      ];

      for (const name of maliciousNames) {
        expect(hasContinuityBridgeToolScope(name, "continuity:read continuity:write")).toBe(false);
        expect(hasContinuityBridgeToolScope(name, undefined)).toBe(false);
      }
    });
  });
});
