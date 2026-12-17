/**
 * Builders that turn canonical-database relation reads into surface sections.
 *
 * The point of these helpers is honesty: a relation that is absent, empty,
 * unreadable or unconfigured produces a table with an explicit state and a
 * message that says which of those it is. Nothing is ever rendered as a
 * confident zero.
 */

import {
  CONSOLE_RELATIONS,
  getRelationStatus,
  readRelation,
  type RelationKey,
  type RelationState,
} from "@/lib/estate/spine-db";
import type {
  MetricTone,
  SurfaceCell,
  SurfaceMetric,
  SurfaceState,
  SurfaceTable,
} from "./types";

const STATE_MESSAGES: Record<RelationState, string> = {
  populated: "No rows returned.",
  empty: "The relation exists but holds no rows.",
  absent: "The relation is not present in this database — the migration has not been applied.",
  unavailable: "The relation could not be read.",
  "not-configured": "The canonical database is not configured for this deployment.",
};

export function surfaceStateFromRelation(state: RelationState): SurfaceState {
  switch (state) {
    case "populated":
      return "ok";
    case "empty":
      return "empty";
    case "absent":
      return "not-configured";
    case "not-configured":
      return "not-configured";
    default:
      return "unavailable";
  }
}

export function relationTone(state: RelationState): MetricTone {
  switch (state) {
    case "populated":
      return "success";
    case "empty":
      return "neutral";
    case "absent":
      return "warning";
    case "not-configured":
      return "warning";
    default:
      return "danger";
  }
}

export async function relationTable(
  key: RelationKey,
  options: { title?: string; description?: string; limit?: number } = {}
): Promise<SurfaceTable> {
  const descriptor = CONSOLE_RELATIONS[key];
  const page = await readRelation(key, options.limit ?? 50);
  const state = surfaceStateFromRelation(page.state);
  return {
    title: options.title ?? descriptor.label,
    description: options.description,
    columns: page.columns.map((column) => ({
      key: column,
      label: column.replace(/_/g, " "),
      mono: /(^id$|_id$|_at$|sha|ref$)/.test(column),
    })),
    rows: page.rows.map((row) => {
      const projected: Record<string, SurfaceCell> = {};
      for (const column of page.columns) {
        const value = row[column];
        if (value === null || value === undefined) projected[column] = null;
        else if (value instanceof Date) projected[column] = value.toISOString();
        else if (typeof value === "object") projected[column] = JSON.stringify(value);
        else if (typeof value === "boolean") projected[column] = value;
        else projected[column] = value as string | number;
      }
      return projected;
    }),
    emptyMessage: page.detail ?? STATE_MESSAGES[page.state],
    state,
  };
}

export async function relationMetric(
  key: RelationKey,
  label?: string
): Promise<SurfaceMetric> {
  const descriptor = CONSOLE_RELATIONS[key];
  const status = await getRelationStatus(key);
  const value =
    status.rowCount === null
      ? status.state === "absent"
        ? "not migrated"
        : status.state === "not-configured"
          ? "not configured"
          : "unavailable"
      : String(status.rowCount);
  return {
    label: label ?? descriptor.label,
    value,
    tone: relationTone(status.state),
    hint: status.state === "populated" ? undefined : (status.detail ?? STATE_MESSAGES[status.state]),
  };
}

/** Worst state across a set of tables, so a page can summarise itself. */
export function combineStates(states: SurfaceState[]): SurfaceState {
  if (states.length === 0) return "empty";
  if (states.every((state) => state === "ok")) return "ok";
  if (states.some((state) => state === "unavailable")) return "unavailable";
  if (states.some((state) => state === "not-configured")) return "not-configured";
  if (states.some((state) => state === "partial")) return "partial";
  if (states.every((state) => state === "empty")) return "empty";
  return "partial";
}

export function countRows(table: SurfaceTable): number {
  return table.rows.length;
}
