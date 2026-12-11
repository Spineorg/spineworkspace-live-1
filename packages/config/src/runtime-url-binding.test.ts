import { afterEach, describe, expect, it } from "vitest";
import { compiledUrlBinding } from "./runtime-url-binding.ts";

describe("compiledUrlBinding", () => {
  const prevStrict = process.env.SPINE_URL_BINDINGS_STRICT;
  const prevGateway = process.env.GATEWAY_URL;

  afterEach(() => {
    if (prevStrict === undefined) delete process.env.SPINE_URL_BINDINGS_STRICT;
    else process.env.SPINE_URL_BINDINGS_STRICT = prevStrict;
    if (prevGateway === undefined) delete process.env.GATEWAY_URL;
    else process.env.GATEWAY_URL = prevGateway;
  });

  it("returns env value when set", () => {
    process.env.GATEWAY_URL = "https://gateway.example.test";
    expect(compiledUrlBinding("GATEWAY_URL", "https://fallback.test")).toBe(
      "https://gateway.example.test",
    );
  });

  it("returns fallback when env unset and strict mode off", () => {
    delete process.env.GATEWAY_URL;
    delete process.env.SPINE_URL_BINDINGS_STRICT;
    expect(compiledUrlBinding("GATEWAY_URL", "https://fallback.test")).toBe("https://fallback.test");
  });

  it("throws when env unset and strict mode on", () => {
    delete process.env.GATEWAY_URL;
    process.env.SPINE_URL_BINDINGS_STRICT = "1";
    expect(() => compiledUrlBinding("GATEWAY_URL", "https://fallback.test")).toThrow(
      /SPINE_URL_BINDINGS_STRICT/,
    );
  });
});
