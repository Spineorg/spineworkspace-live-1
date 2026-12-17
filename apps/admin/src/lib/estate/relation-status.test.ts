import { beforeEach, describe, expect, it, vi } from "vitest";

const readQuery = vi.fn();

vi.mock("@spineworkspace/operator-auth/pool", () => ({
  isDatabaseConfigured: () => true,
  readQuery: (...args: unknown[]) => readQuery(...args),
}));

import { getRelationStatus } from "./spine-db";

const absent = { ok: true, rows: [{ present: false }] };
const present = { ok: true, rows: [{ present: true }] };

describe("relation status for relations with no recorded migration", () => {
  beforeEach(() => readQuery.mockReset());

  it("reports the draft-only dead-letter queue as not configured, with the reason", async () => {
    readQuery.mockResolvedValueOnce(absent);
    const status = await getRelationStatus("deadLetterQueue");
    expect(status.state).toBe("not-configured");
    expect(status.provenance).toBeNull();
    expect(status.detail).toMatch(/unnumbered draft/);
    expect(status.detail).not.toMatch(/migration has not been applied/);
  });

  it("reports the draft-only quota view as not configured", async () => {
    readQuery.mockResolvedValueOnce(absent);
    const status = await getRelationStatus("syncQuotaStatus");
    expect(status.state).toBe("not-configured");
    expect(status.rowCount).toBeNull();
  });

  it("still reads a draft-only relation that someone applied by hand, and keeps the note", async () => {
    readQuery.mockResolvedValueOnce(present).mockResolvedValueOnce({ ok: true, rows: [{ n: "3" }] });
    const status = await getRelationStatus("deadLetterQueue");
    expect(status.state).toBe("populated");
    expect(status.rowCount).toBe(3);
    expect(status.detail).toMatch(/no applied migration is on record/i);
  });

  it("keeps the ordinary absent state for a relation that does have a migration", async () => {
    readQuery.mockResolvedValueOnce(absent);
    const status = await getRelationStatus("promotionQueue");
    expect(status.state).toBe("absent");
    expect(status.provenance).toBe("sql-migrations/092_spine_promotion_queue.sql");
  });
});
