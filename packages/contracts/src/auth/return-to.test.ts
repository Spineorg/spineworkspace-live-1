import { describe, expect, it } from "vitest";
import { normalizeReturnTo, pickReturnFromSearchParams, safeReturnTo } from "./return-to";

describe("normalizeReturnTo", () => {
  it("accepts same-origin relative paths", () => {
    expect(normalizeReturnTo("/workspace/my-work?projection=sales")).toBe(
      "/workspace/my-work?projection=sales",
    );
  });

  it("rejects protocol-relative paths", () => {
    expect(normalizeReturnTo("//evil.example/phish")).toBeUndefined();
  });

  it("maps allowed absolute app URLs to path", () => {
    expect(
      normalizeReturnTo("https://app.spineworkspace.com/workspace/my-work?projection=finance"),
    ).toBe("/workspace/my-work?projection=finance");
  });

  it("rejects unknown origins", () => {
    expect(normalizeReturnTo("https://evil.example/workspace")).toBeUndefined();
  });
});

describe("pickReturnFromSearchParams", () => {
  it("prefers return then returnTo then next", () => {
    const params = new URLSearchParams(
      "next=/a&returnTo=/b&return=https://app.spineworkspace.com/workspace/my-work",
    );
    expect(pickReturnFromSearchParams(params)).toBe("/workspace/my-work");
  });
});

describe("safeReturnTo", () => {
  it("falls back when invalid", () => {
    expect(safeReturnTo("https://evil.example", "/workspace")).toBe("/workspace");
  });
});
