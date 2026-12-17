import { describe, it, expect } from "vitest";
import { classifyFlow, createLoader } from "./index";

describe("Loader", () => {
  it("classifies CRM and operational tools as Flow A", () => {
    expect(classifyFlow("hubspot", "contact")).toBe("A");
    expect(classifyFlow("salesforce", "opportunity")).toBe("A");
    expect(classifyFlow("stripe", "invoice")).toBe("A");
    expect(classifyFlow("jira", "ticket")).toBe("A");
    expect(classifyFlow("linear", "ticket")).toBe("A");
    expect(classifyFlow("zendesk", "ticket")).toBe("A");
  });

  it("classifies communication, chat, and meeting tools as Flow B", () => {
    expect(classifyFlow("gmail", "email")).toBe("B");
    expect(classifyFlow("outlook", "email")).toBe("B");
    expect(classifyFlow("slack", "chat_message")).toBe("B");
    expect(classifyFlow("discord", "chat_message")).toBe("B");
    expect(classifyFlow("microsoft-teams", "chat_message")).toBe("B");
    expect(classifyFlow("zoom", "meeting")).toBe("B");
  });

  it("classifies AI and LLM chats as Flow C", () => {
    expect(classifyFlow("chatgpt", "session")).toBe("C");
    expect(classifyFlow("claude", "conversation")).toBe("C");
    expect(classifyFlow("mcp", "tool_call")).toBe("C");
  });

  it("creates loader with config", () => {
    const loader = createLoader({
      tenant_id: "test",
      normalizer_url: "http://localhost:8786",
      store_url: "http://localhost:8787",
      pipeline_queue: "pipeline",
      max_retries: 3,
      timeout_ms: 30000,
    });
    expect(loader).toHaveProperty("load");
    expect(loader).toHaveProperty("classifyFlow");
  });
});
