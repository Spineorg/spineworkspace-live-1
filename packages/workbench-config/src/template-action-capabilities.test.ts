import { describe, expect, it } from "vitest";

import { resolveTemplateActionCapability } from "./template-action-capabilities";

describe("resolveTemplateActionCapability", () => {
  it("maps connector aliases to workbench capability ids", () => {
    expect(resolveTemplateActionCapability({ connector: "email" }, "send-proposal")).toBe(
      "gmail.message.send"
    );
  });

  it("maps capability aliases and action ids", () => {
    expect(resolveTemplateActionCapability({ capability: "close-deal" }, "mark-won")).toBe(
      "salesforce.account.update"
    );
    expect(resolveTemplateActionCapability({}, "escalate-risk")).toBe("salesforce.account.update");
    expect(resolveTemplateActionCapability({}, "update-status")).toBe("jira.issue.create");
  });

  it("returns null when no governed mapping exists", () => {
    expect(resolveTemplateActionCapability({}, "record-payment")).toBeNull();
  });
});
