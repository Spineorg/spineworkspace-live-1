/**
 * Tenant detail assembly.
 *
 * Reads one tenant's canonical record, its configuration footprint, its
 * connections and its capability routes. Placement metadata, entitlements and
 * activation diagnostics are reported only where a relation records them.
 *
 * The tenant id is a filter, never a grant: passing an id here does not widen
 * the caller's authority, and the caller's operator scope is checked before this
 * module is reached.
 */

import "server-only";
import { readRelation } from "@/lib/estate/spine-db";
import type { SurfaceCell, SurfaceTable } from "./types";

export interface TenantDetail {
  tenantId: string;
  found: boolean;
  record: Record<string, SurfaceCell> | null;
  tables: SurfaceTable[];
  observedAt: string;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function project(
  rows: Record<string, unknown>[],
  columns: readonly string[]
): Record<string, SurfaceCell>[] {
  return rows.map((row) => {
    const out: Record<string, SurfaceCell> = {};
    for (const column of columns) {
      const value = row[column];
      if (value === null || value === undefined) out[column] = null;
      else if (value instanceof Date) out[column] = value.toISOString();
      else if (typeof value === "object") out[column] = JSON.stringify(value);
      else if (typeof value === "boolean") out[column] = value;
      else out[column] = value as string | number;
    }
    return out;
  });
}

export async function loadTenantDetail(tenantId: string): Promise<TenantDetail> {
  const [tenantPage, configPage, connectionPage, routePage] = await Promise.all([
    readRelation("tenants", 200),
    readRelation("tenantConfig", 200),
    readRelation("connectorConnections", 200),
    readRelation("capabilityRoutes", 200),
  ]);

  const tenantRow = tenantPage.rows.find((row) => asString(row.id) === tenantId) ?? null;

  const configRows = configPage.rows.filter((row) => asString(row.tenant_id) === tenantId);
  const connectionRows = connectionPage.rows.filter((row) => asString(row.tenant_id) === tenantId);
  const routeRows = routePage.rows.filter((row) => asString(row.tenant_id) === tenantId);

  const tables: SurfaceTable[] = [
    {
      title: "Configuration",
      description: "platform.tenant_config rows for this tenant.",
      columns: configPage.columns.map((column) => ({
        key: column,
        label: column.replace(/_/g, " "),
        mono: /(^id$|_id$|_at$)/.test(column),
      })),
      rows: project(configRows, configPage.columns),
      emptyMessage:
        configPage.state === "populated"
          ? "No configuration rows for this tenant."
          : (configPage.detail ?? "Configuration could not be read."),
      state: configPage.state === "populated" ? (configRows.length > 0 ? "ok" : "empty") : configPage.state === "empty" ? "empty" : "unavailable",
    },
    {
      title: "Connections",
      description: "platform.connector_connections rows for this tenant.",
      columns: connectionPage.columns.map((column) => ({
        key: column,
        label: column.replace(/_/g, " "),
        mono: /(^id$|_id$|_at$)/.test(column),
      })),
      rows: project(connectionRows, connectionPage.columns),
      emptyMessage:
        connectionPage.state === "populated"
          ? "No connections recorded for this tenant."
          : (connectionPage.detail ?? "Connections could not be read."),
      state:
        connectionPage.state === "populated"
          ? connectionRows.length > 0
            ? "ok"
            : "empty"
          : connectionPage.state === "empty"
            ? "empty"
            : "unavailable",
    },
    {
      title: "Capability routes",
      description: "platform.capability_routes rows for this tenant.",
      columns: routePage.columns.map((column) => ({
        key: column,
        label: column.replace(/_/g, " "),
        mono: /(^id$|_id$|_at$)/.test(column),
      })),
      rows: project(routeRows, routePage.columns),
      emptyMessage:
        routePage.state === "populated"
          ? "No capability routes recorded for this tenant."
          : (routePage.detail ?? "Capability routes could not be read."),
      state:
        routePage.state === "populated"
          ? routeRows.length > 0
            ? "ok"
            : "empty"
          : routePage.state === "empty"
            ? "empty"
            : "unavailable",
    },
  ];

  return {
    tenantId,
    found: tenantRow !== null,
    record: tenantRow ? project([tenantRow], tenantPage.columns)[0] : null,
    tables,
    observedAt: new Date().toISOString(),
  };
}
