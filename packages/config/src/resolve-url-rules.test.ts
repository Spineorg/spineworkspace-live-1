import { describe, expect, it } from "vitest";

import { resolveUrlRule, type UrlRulesMap } from "./resolve-url-rules.ts";

describe("resolve-url-rules fail-closed conditions", () => {
  it("rejects unknown condition keys", () => {
    const rules: UrlRulesMap = {
      demo: [
        {
          if: { env: "prod", local_dev_port: true },
          then: "https://example.com",
        },
        { else: "https://fallback.example" },
      ],
    };
    expect(() =>
      resolveUrlRule("demo", rules, {}, "prod", { local_dev_ports: false }, "test", new Set(["local_dev_ports"])),
    ).toThrow(/unknown condition key "local_dev_port"/);
  });
});
