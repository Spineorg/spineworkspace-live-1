import { afterEach, expect, it, vi } from "vitest";
import { readMcpCommand, parseMcpInventorySnapshot } from "./mcp-discovery";
afterEach(() => vi.useRealTimers());
it("reads a valid small command", async () => {
  expect(
    await readMcpCommand(
      new Request("https://fixture.example.com", { method: "POST", body: '{"revision":1}' })
    )
  ).toEqual({ revision: 1 });
});
it("refuses over-limit bytes including multibyte text", async () => {
  await expect(
    readMcpCommand(
      new Request("https://fixture.example.com", {
        method: "POST",
        body: JSON.stringify({ value: "😀".repeat(300) }),
      })
    )
  ).rejects.toThrow("invalid_mcp_request");
});
it("times out a stalled command stream and cancels it", async () => {
  vi.useFakeTimers();
  let cancelled = false;
  const input = new Request("https://fixture.example.com", {
    method: "POST",
    body: new ReadableStream({
      cancel() {
        cancelled = true;
      },
    }),
    duplex: "half",
  } as RequestInit);
  const result = expect(readMcpCommand(input)).rejects.toThrow("invalid_mcp_request");
  await vi.advanceTimersByTimeAsync(2000);
  await result;
  expect(cancelled).toBe(true);
});
it("does not await a hostile cancellation promise after the deadline", async () => {
  vi.useFakeTimers();
  const request = new Request("https://fixture.example.com", {
    method: "POST",
    body: new ReadableStream({
      cancel() {
        return new Promise<void>(() => {});
      },
    }),
    duplex: "half",
  } as RequestInit);
  const result = expect(readMcpCommand(request)).rejects.toThrow("invalid_mcp_request");
  await vi.advanceTimersByTimeAsync(2000);
  await result;
});
it.each(["", "{bad", '{"revision":'])("rejects malformed JSON %s", async (body) => {
  await expect(
    readMcpCommand(new Request("https://fixture.example.com", { method: "POST", body }))
  ).rejects.toThrow();
});
it("rejects missing inventory scope or execution distinction", () => {
  expect(parseMcpInventorySnapshot({ items: [] })).toBeNull();
  expect(
    parseMcpInventorySnapshot({
      version: "mcp-inventory.v1",
      scope: { tenantId: "tenant-a", workspaceId: "workspace-a" },
      discoveryConfigured: true,
      execution: "ready",
      items: [],
    })
  ).toBeNull();
});
