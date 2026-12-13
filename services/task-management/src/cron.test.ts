import { describe, it, expect } from "vitest";
import { parseCron, nextCronRun } from "./cron";

describe("cron parser", () => {
  it("parses every minute", () => {
    const parts = parseCron("* * * * *");
    expect(parts.minute).toEqual(Array.from({ length: 60 }, (_, i) => i));
    expect(parts.hour).toEqual(Array.from({ length: 24 }, (_, i) => i));
  });

  it("parses step syntax", () => {
    const parts = parseCron("*/15 * * * *");
    expect(parts.minute).toEqual([0, 15, 30, 45]);
  });

  it("parses range and list", () => {
    const parts = parseCron("0 9-17 * * 1,3,5");
    expect(parts.hour).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect(parts.dayOfWeek).toEqual([1, 3, 5]);
  });

  it("computes next run for future time", () => {
    const now = new Date("2026-07-20T12:00:00Z");
    const next = nextCronRun("0 14 * * *", now);
    expect(next.getUTCHours()).toBe(14);
    expect(next.getUTCDate()).toBe(20);
  });

  it("advances to next day when time already passed", () => {
    const now = new Date("2026-07-20T15:00:00Z");
    const next = nextCronRun("0 7 * * *", now);
    expect(next.getUTCDate()).toBe(21);
    expect(next.getUTCHours()).toBe(7);
  });
});
