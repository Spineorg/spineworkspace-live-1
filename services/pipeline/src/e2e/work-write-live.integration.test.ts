/**
 * Optional live Neon work write — runs only when DATABASE_URL is set.
 * Proves Workbench mutation path lands on spine.work_records (write + upsert readback).
 */

import { neon } from "@neondatabase/serverless";
import { describe, expect, it } from "vitest";

import { WorkCanonicalWriter } from "../canonical/work-continuity-writer";

const liveDatabaseUrl = process.env.DATABASE_URL?.trim();

describe.skipIf(!liveDatabaseUrl)("Live Neon work write (DATABASE_URL)", () => {
  it("upserts spine.work_records and readbacks title and status", async () => {
    const tenantId = process.env.FULL_STACK_WIRING_TENANT_ID ?? "tenant-a";
    const workId = `work_live_probe_${Date.now()}`;
    const title = "Full-stack wiring live work probe";
    const sql = neon(liveDatabaseUrl!);
    const writer = new WorkCanonicalWriter(sql);

    const create = await writer.write({
      work_id: workId,
      tenant_id: tenantId,
      work_type: "task",
      title,
      objective: title,
      status: "ready",
      priority: "medium",
      owner_id: "act_live_probe",
      initiator: "full-stack-wiring-probe",
      current_holder: "act_live_probe",
    });
    expect(create.success).toBe(true);
    expect(create.neon_written).toBe(true);

    let rows = await sql`
      SELECT work_id, title, status
      FROM spine.work_records
      WHERE work_id = ${workId} AND tenant_id = ${tenantId}
      LIMIT 1
    `;
    expect(rows.length).toBe(1);
    expect(rows[0]?.title).toBe(title);
    expect(rows[0]?.status).toBe("ready");

    const update = await writer.write({
      work_id: workId,
      tenant_id: tenantId,
      work_type: "task",
      title,
      objective: title,
      status: "in_progress",
      priority: "medium",
      owner_id: "act_live_probe",
      initiator: "full-stack-wiring-probe",
      current_holder: "act_live_probe",
    });
    expect(update.success).toBe(true);

    rows = await sql`
      SELECT status FROM spine.work_records
      WHERE work_id = ${workId} AND tenant_id = ${tenantId}
      LIMIT 1
    `;
    expect(rows[0]?.status).toBe("in_progress");
  });
});
