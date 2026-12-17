import type { SurfacePayload, SurfaceState, SurfaceTable } from "./types";
import { DataTable, DefinitionList, Metric, Notice, PageHeader, Panel, Pill } from "../flow/ui";

const STATE_LABEL: Record<SurfaceState, string> = {
  ok: "verified",
  partial: "partial",
  empty: "no records",
  "not-configured": "not configured",
  unavailable: "unavailable",
};

function panelState(state: SurfaceState) {
  if (state === "ok") return "observed" as const;
  if (state === "not-configured") return "required" as const;
  if (state === "unavailable") return "unavailable" as const;
  return "sample" as const;
}

function TableBlock({ table }: { table: SurfaceTable }) {
  const state = table.state ?? "empty";
  return (
    <Panel title={table.title} meta={table.description} state={panelState(state)} actions={<Pill>{STATE_LABEL[state]}</Pill>}>
      {table.rows.length === 0 ? (
        <p className="inline-empty">{table.emptyMessage}</p>
      ) : (
        <DataTable
          headers={table.columns.map(column => column.label)}
          rows={table.rows.map(row => table.columns.map(column => {
            const value = row[column.key];
            return value === null || value === undefined ? "—" : String(value);
          }))}
        />
      )}
    </Panel>
  );
}

/** Recovered read-only surface renderer using the canonical Platform UI primitives. */
export function SurfaceView({ payload }: { payload: SurfacePayload }) {
  return (
    <div className="flow-page">
      <PageHeader
        eyebrow={`Platform Admin · ${payload.observedAt}`}
        title={payload.title}
        description={payload.description}
        actions={<Pill>{STATE_LABEL[payload.state]}</Pill>}
      />

      {payload.notices.map((notice, index) => (
        <Notice key={`${notice.title}-${index}`} title={notice.title} tone={["destructive", "policy", "warning"].includes(notice.tone) ? "denied" : "info"}>
          {notice.body}
        </Notice>
      ))}

      {payload.metrics.length > 0 && (
        <div className="metric-grid">
          {payload.metrics.map(metric => (
            <Metric key={metric.label} label={metric.label} value={metric.value} note={metric.hint ?? "Recovered surface"} source="Platform API" />
          ))}
        </div>
      )}

      {payload.fieldGroups.map(group => (
        <Panel key={group.title} title={group.title}>
          <DefinitionList items={group.fields.map(field => [field.label, field.mono ? <code>{field.value}</code> : field.value])} />
        </Panel>
      ))}

      {payload.tables.map(table => <TableBlock key={table.title} table={table} />)}

      {payload.evidence.length > 0 && (
        <Panel title="Evidence" meta="Where each claim on this surface came from">
          <DefinitionList items={payload.evidence.map((entry, index) => [
            `${index + 1}. ${entry.source}`,
            entry.detail ?? entry.timestamp ?? "Declared source",
          ])} />
        </Panel>
      )}
    </div>
  );
}
