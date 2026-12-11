import { describe, expect, it } from "vitest";
import { BRIDGE_TOOL_ALIASES } from "./continuity-bridge";
import { hasContinuityBridgeToolScope } from "./lib/oauth-scopes";

describe("IW-Spine-Network alias tools are scope-gated", () => {
  it("rejects every alias for a token with no relevant scope", () => {
    for (const alias of BRIDGE_TOOL_ALIASES) {
      expect(hasContinuityBridgeToolScope(alias, "profile email"), alias).toBe(false);
    }
  });

  it("requires continuity:approve for govern_decide, like approve_action", () => {
    expect(hasContinuityBridgeToolScope("govern_decide", "continuity:read continuity:write mcp:tools")).toBe(false);
    expect(hasContinuityBridgeToolScope("govern_decide", "continuity:approve")).toBe(true);
  });

  it("requires write plus context:share for a2a_delegate, like delegate_action", () => {
    expect(hasContinuityBridgeToolScope("a2a_delegate", "continuity:write")).toBe(false);
    expect(hasContinuityBridgeToolScope("a2a_delegate", "continuity:write context:share")).toBe(true);
  });

  it("requires continuity:write for alias writes and capability calls", () => {
    for (const alias of ["iw_kb_write", "iw_memory_write", "iw_workflow_trigger", "spine_connector_call"]) {
      expect(hasContinuityBridgeToolScope(alias, "continuity:read continuity:observe"), alias).toBe(false);
      expect(hasContinuityBridgeToolScope(alias, "continuity:write"), alias).toBe(true);
    }
  });

  it("does not let mcp:tools act as a blanket grant for aliases", () => {
    expect(hasContinuityBridgeToolScope("iw_memory_write", "mcp:tools")).toBe(false);
    expect(hasContinuityBridgeToolScope("govern_decide", "mcp:tools")).toBe(false);
  });

  it("allows only read aliases for unscoped service callers", () => {
    expect(hasContinuityBridgeToolScope("iw_kb_search", undefined)).toBe(true);
    expect(hasContinuityBridgeToolScope("spine_context", "")).toBe(true);
    expect(hasContinuityBridgeToolScope("iw_kb_write", undefined)).toBe(false);
    expect(hasContinuityBridgeToolScope("govern_decide", undefined)).toBe(false);
    expect(hasContinuityBridgeToolScope("fabric_chat", undefined)).toBe(false);
  });

  it("ignores prototype keys", () => {
    expect(hasContinuityBridgeToolScope("toString", "continuity:read tenant:read")).toBe(false);
    expect(hasContinuityBridgeToolScope("constructor", undefined)).toBe(false);
  });
});
