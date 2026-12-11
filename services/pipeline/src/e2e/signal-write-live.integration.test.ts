/**
 * Optional live Neon signal write — runs only when DATABASE_URL is set.
 * Proves Notifications acknowledge path lands on spine.signal_records.
 */

import { neon } from "@neondatabase/serverless";
import { describe, expect, it } from "vitest";

import { SignalCanonicalWriter } from "../canonical/kpi-signal-writer";

const liveDatabaseUrl = process.env.DATABASE_URL?.trim();

describe.skipIf(!liveDatabaseUrl)("Live Neon signal write (DATABASE_URL)", () => {
  it("upserts spine.signal_records and readbacks status", async () => {
    const tenantId = process.env.FULL_STACK_WIRING_TENANT_ID ?? "tenant-a";
    const signalId = `sig_live_probe_${Date.now()}`;
    const sql = neon(liveDatabaseUrl!);
    const writer = new SignalCanonicalWriter(sql);

    const create = await writer.write({
      signal_id: signalId,
      tenant_id: tenantId,
      signal_type: "renewal_attention",
      domain: "Customer Success",
      severity: "high",
      status: "active",
    });
    expect(create.success).toBe(true);
    expect(create.neon_written).toBe(true);

    let rows = await sql`
      SELECT signal_id, status FROM spine.signal_records
      WHERE signal_id = ${signalId} AND tenant_id = ${tenantId}
      LIMIT 1
    `;
    expect(rows.length).toBe(1);
    expect(rows[0]?.status).toBe("active");

    const ack = await writer.write({
      signal_id: signalId,
      tenant_id: tenantId,
      signal_type: "renewal_attention",
      domain: "Customer Success",
      severity: "high",
      status: "acknowledged",
    });
    expect(ack.success).toBe(true);

    rows = await sql`
      SELECT status FROM spine.signal_records
      WHERE signal_id = ${signalId} AND tenant_id = ${tenantId}
      LIMIT 1
    `;
    expect(rows[0]?.status).toBe("acknowledged");
  });
});
