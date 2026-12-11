import { describe, expect, it } from "vitest";

import { canonicalJsonString } from "./canonical-json.ts";

describe("canonicalJsonString", () => {
  it("is deterministic regardless of key order", () => {
    const a = canonicalJsonString({ b: 1, a: { z: 2, y: 3 } });
    const b = canonicalJsonString({ a: { y: 3, z: 2 }, b: 1 });
    expect(a).toBe(b);
  });
});
