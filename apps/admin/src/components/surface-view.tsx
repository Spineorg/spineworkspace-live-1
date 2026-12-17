import {
  Banner,
  EvidenceList,
  EvidenceRef,
  Field,
  FieldGroup,
  KPI,
  KPIGrid,
  PageHeader,
  Panel,
  PlatformBadge,
  StatusDot,
} from "@spineworkspace/design-system/primitives";
import type {
  SurfacePayload,
  SurfaceState,
  SurfaceTable,
} from "@/lib/surfaces/types";

const STATE_LABEL: Record<SurfaceState, { label: string; tone: "success" | "warning" | "destructive" | "neutral" | "info" }> = {
  ok: { label: "verified", tone: "success" },
  partial: { label: "partial", tone: "warning" },
  empty: { label: "no records", tone: "neutral" },
  "not-configured": { label: "not configured", tone: "warning" },
  unavailable: { label: "unavailable", tone: "destructive" },
};

function TableBlock({ table }: { table: SurfaceTable }) {
  const state = table.state ?? "empty";
  const badge = STATE_LABEL[state];

  return (
    <Panel
      title={table.title}
      description={table.description}
      actions={<PlatformBadge tone={badge.tone}>{badge.label}</PlatformBadge>}
    >
      {table.rows.length === 0 ? (
        <p className="px-4 py-6 text-sm leading-6 text-muted-foreground">{table.emptyMessage}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="console-table">
            <caption className="sr-only">{table.title}</caption>
            <thead>
              <tr>
                {table.columns.map((column) => (
                  <th key={column.key} scope="col">
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, index) => (
                <tr key={index}>
                  {table.columns.map((column) => {
                    const value = row[column.key];
                    return (
                      <td
                        key={column.key}
                        className={column.mono ? "font-mono text-[12px]" : undefined}
                      >
                        {value === null || value === undefined ? (
                          <span className="text-muted-foreground">—</span>
                        ) : (
                          String(value)
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

export function SurfaceView({ payload }: { payload: SurfacePayload }) {
  const badge = STATE_LABEL[payload.state];

  return (
    <div className="flex flex-col">
      <PageHeader
        title={payload.title}
        description={payload.description}
        breadcrumb={
          <span className="inline-flex items-center gap-2">
            <StatusDot
              tone={
                payload.state === "ok"
                  ? "success"
                  : payload.state === "unavailable"
                    ? "danger"
                    : payload.state === "empty"
                      ? "neutral"
                      : "warning"
              }
            />
            <span>Platform Console</span>
            <span aria-hidden>·</span>
            <span className="font-mono">{payload.observedAt}</span>
          </span>
        }
        actions={<PlatformBadge tone={badge.tone}>{badge.label}</PlatformBadge>}
      />

      <div className="flex flex-col gap-4 px-4 py-5 lg:px-6">
        {payload.notices.map((notice, index) => (
          <Banner key={index} variant={notice.tone} title={notice.title}>
            {notice.body}
          </Banner>
        ))}

        {payload.metrics.length > 0 ? (
          <KPIGrid>
            {payload.metrics.map((metric) => (
              <KPI
                key={metric.label}
                label={metric.label}
                value={metric.value}
                tone={metric.tone ?? "neutral"}
                hint={metric.hint}
              />
            ))}
          </KPIGrid>
        ) : null}

        {payload.fieldGroups.map((group) => (
          <Panel key={group.title} title={group.title}>
            <FieldGroup columns={2}>
              {group.fields.map((field) => (
                <Field key={field.label} label={field.label} value={field.value} mono={field.mono} />
              ))}
            </FieldGroup>
          </Panel>
        ))}

        {payload.tables.map((table) => (
          <TableBlock key={table.title} table={table} />
        ))}

        {payload.evidence.length > 0 ? (
          <Panel
            title="Evidence"
            description="Where each claim on this surface came from. A source that did not answer is named."
          >
            <EvidenceList>
              {payload.evidence.map((entry, index) => (
                <EvidenceRef
                  key={`${entry.source}-${index}`}
                  source={entry.source}
                  timestamp={entry.timestamp}
                >
                  {entry.detail ? <span className="truncate">{entry.detail}</span> : null}
                </EvidenceRef>
              ))}
            </EvidenceList>
          </Panel>
        ) : null}
      </div>
    </div>
  );
}
