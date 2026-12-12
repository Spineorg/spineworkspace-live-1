import { afterEach, expect, it, vi } from "vitest";
import { readRegistryCommand } from "./registry-console";
afterEach(() => vi.useRealTimers());
it("reads a full Unicode review without reducing the supported reason length", async () => {
  const body = { reason: "😀".repeat(500) };
  expect(
    await readRegistryCommand(
      new Request("https://fixture.invalid", {
        method: "POST",
        body: JSON.stringify(body),
      })
    )
  ).toEqual(body);
});
it("limits streamed bytes rather than string characters", async () => {
  await expect(
    readRegistryCommand(
      new Request("https://fixture.invalid", {
        method: "POST",
        body: JSON.stringify({ reason: "😀".repeat(4096) }),
      })
    )
  ).rejects.toMatchObject({ status: 413 });
});
it("ends a stalled stream even if cancellation never settles", async () => {
  vi.useFakeTimers();
  const cancel = vi.fn(() => new Promise<void>(() => {}));
  const request = new Request("https://fixture.invalid", {
    method: "POST",
    body: new ReadableStream({ cancel }),
    duplex: "half",
  } as RequestInit);
  const check = expect(readRegistryCommand(request)).rejects.toMatchObject({ status: 400 });
  await vi.advanceTimersByTimeAsync(2000);
  await check;
  expect(cancel).toHaveBeenCalledOnce();
});
it("rejects malformed UTF-8 instead of replacing it before parsing", async () => {
  await expect(
    readRegistryCommand(
      new Request("https://fixture.invalid", {
        method: "POST",
        body: new Uint8Array([123, 34, 120, 34, 58, 34, 255, 34, 125]),
      })
    )
  ).rejects.toMatchObject({ status: 400 });
});
