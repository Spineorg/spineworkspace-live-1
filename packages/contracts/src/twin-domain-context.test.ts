import { expect, it, vi } from "vitest";
import {
  parseTwinDomainContext,
  readTwinCommand,
  readTwinDomainContext,
  sameTwinDomainContext,
  TWIN_DOMAIN_CONTEXT_HEADER,
  twinDomainContextHeader,
} from "./twin-domain-context";
const access = {
  version: 1 as const,
  mode: "restricted" as const,
  domainId: "sales",
  contextKey: "a".repeat(64),
};
it("round-trips only the explicit private context shape", () => {
  expect(
    readTwinDomainContext(
      new Request("https://owner", {
        headers: { [TWIN_DOMAIN_CONTEXT_HEADER]: twinDomainContextHeader(access) },
      })
    )
  ).toEqual(access);
  expect(readTwinDomainContext(new Request("https://owner"))).toBeNull();
  for (const value of [
    { ...access, contextKey: null },
    { ...access, domainId: null },
    { ...access, mode: "trusted-client" },
    { ...access, role: "owner" },
    { ...access, contextKey: "short" },
  ])
    expect(parseTwinDomainContext(value)).toBeNull();
});
it("context equality includes domain, selected Work fingerprint and policy mode", () => {
  expect(sameTwinDomainContext(access, { ...access })).toBe(true);
  for (const next of [
    { ...access, domainId: "personal" },
    { ...access, contextKey: "b".repeat(64) },
    { ...access, mode: "unrestricted" as const },
  ])
    expect(sameTwinDomainContext(access, next)).toBe(false);
});
it("bounds Twin input bytes while retaining the documented long objective", async () => {
  const input = { query: "文".repeat(8000) };
  expect(
    await readTwinCommand(
      new Request("https://owner", { method: "POST", body: JSON.stringify(input) })
    )
  ).toEqual(input);
  await expect(
    readTwinCommand(new Request("https://owner", { method: "POST", body: "x".repeat(32001) }))
  ).rejects.toThrow();
  await expect(
    readTwinCommand(new Request("https://owner", { method: "POST", body: "invalid-json" }))
  ).rejects.toThrow();
});
it("does not hang on an unfinished body or a hanging cancellation", async () => {
  vi.useFakeTimers();
  try {
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const request = new Request("https://owner", {
      method: "POST",
      body: new ReadableStream({ cancel }),
      duplex: "half",
    } as RequestInit);
    const result = readTwinCommand(request);
    const rejected = expect(result).rejects.toThrow("invalid_twin_request");
    await vi.advanceTimersByTimeAsync(2001);
    await rejected;
    expect(cancel).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
