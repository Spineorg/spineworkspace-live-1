import { describe, it, expect, vi } from "vitest";
import { readRegistryBody } from "./registry-body";
const request = (body: BodyInit, type = "application/json") =>
  new Request("https://owner/registry", {
    method: "POST",
    headers: { "content-type": type },
    body,
    duplex: "half",
  } as RequestInit);
describe("bounded registry commands", () => {
  it("parses an ordinary JSON command", async () =>
    expect(await readRegistryBody(request('{"tool":{}}'))).toEqual({
      tool: {},
    }));
  it("rejects content-type, malformed JSON and oversized input", async () => {
    await expect(readRegistryBody(request("{}", "text/plain"))).rejects.toThrow(
      "json_content_type_required"
    );
    await expect(readRegistryBody(request("{"))).rejects.toThrow("invalid_registry_body");
    await expect(readRegistryBody(request(" ".repeat(65537)))).rejects.toThrow(
      "registry_body_too_large"
    );
  });
  it("times out a stalled stream without awaiting a stalled cancellation", async () => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      const pending = readRegistryBody(
        request(
          new ReadableStream({
            pull() {
              return new Promise(() => {});
            },
            cancel,
          })
        )
      );
      const assertion = expect(pending).rejects.toThrow("registry_body_timeout");
      await vi.advanceTimersByTimeAsync(5001);
      await assertion;
      expect(cancel).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
