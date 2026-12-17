import Link from "next/link";
import {
  Banner,
  Field,
  FieldGroup,
  KPI,
  KPIGrid,
  PageHeader,
  Panel,
  PlatformBadge,
} from "@spineworkspace/design-system/primitives";
import { DenialScreen } from "@/components/denial-screen";
import { requireScope } from "@spineworkspace/operator-auth/authority";
import { resolveOperatorForPage } from "@spineworkspace/operator-auth/server-session";
import { loadTenantDetail } from "@/lib/surfaces/tenant-detail";

export const dynamic = "force-dynamic";

export default async function TenantDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const resolution = await resolveOperatorForPage();
  if (!resolution.ok) return <DenialScreen denial={resolution} />;

  const denial = requireScope(resolution, "tenant:read");
  if (denial) return <DenialScreen denial={denial} />;

  const { id } = await params;
  const detail = await loadTenantDetail(id);

  const configTable = detail.tables[0];
  const connectionTable = detail.tables[1];
  const routeTable = detail.tables[2];

  return (
    <div className="flex flex-col">
      <PageHeader
        title={detail.found ? String(detail.record?.name ?? id) : "Tenant not found"}
        description="Canonical tenant record, configuration footprint, connections and capability routes. Placement metadata and entitlements are shown only where a relation records them."
        breadcrumb={
          <span className="inline-flex items-center gap-2">
            <Link href="/tenants" className="underline-offset-2 hover:underline">
              Tenants
            </Link>
            <span aria-hidden>·</span>
            <span className="font-mono">{id}</span>
          </span>
        }
        actions={
          <PlatformBadge tone={detail.found ? "success" : "warning"}>
            {detail.found ? "record found" : "no record"}
          </PlatformBadge>
        }
      />

      <div className="flex flex-col gap-4 px-4 py-5 lg:px-6">
        {!detail.found ? (
          <Banner variant="warning" title="No canonical tenant record with this id">
            platform.tenants holds no row for {id}. Nothing is inferred from the id itself — a
            tenant id in a URL is a filter, never a grant.
          </Banner>
        ) : null}

        <KPIGrid>
          <KPI
            label="Configuration rows"
            value={configTable.state === "ok" ? String(configTable.rows.length) : "none"}
            tone={configTable.state === "ok" ? "info" : "neutral"}
          />
          <KPI
            label="Connections"
            value={connectionTable.state === "ok" ? String(connectionTable.rows.length) : "none"}
            tone={connectionTable.state === "ok" ? "info" : "neutral"}
          />
          <KPI
            label="Capability routes"
            value={routeTable.state === "ok" ? String(routeTable.rows.length) : "none"}
            tone={routeTable.state === "ok" ? "info" : "neutral"}
          />
          <KPI
            label="Entitlement"
            value="not recorded"
            tone="warning"
            hint="No entitlement relation is bound to this view."
          />
        </KPIGrid>

        {detail.record ? (
          <Panel title="Canonical record">
            <FieldGroup columns={2}>
              {Object.entries(detail.record).map(([key, value]) => (
                <Field
                  key={key}
                  label={key.replace(/_/g, " ")}
                  value={value === null ? "—" : String(value)}
                  mono={/(^id$|_id$|_at$)/.test(key)}
                />
              ))}
            </FieldGroup>
          </Panel>
        ) : null}

        {detail.tables.map((table) => (
          <Panel
            key={table.title}
            title={table.title}
            description={table.description}
            actions={
              <PlatformBadge
                tone={
                  table.state === "ok"
                    ? "success"
                    : table.state === "empty"
                      ? "neutral"
                      : table.state === "unavailable"
                        ? "destructive"
                        : "warning"
                }
              >
                {table.state ?? "empty"}
              </PlatformBadge>
            }
          >
            {table.rows.length === 0 ? (
              <p className="px-4 py-6 text-sm leading-6 text-muted-foreground">
                {table.emptyMessage}
              </p>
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
                        {table.columns.map((column) => (
                          <td
                            key={column.key}
                            className={column.mono ? "font-mono text-[12px]" : undefined}
                          >
                            {row[column.key] === null || row[column.key] === undefined
                              ? "—"
                              : String(row[column.key])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        ))}

        <Panel
          title="Support access"
          description="Operator support access for this tenant defaults to metadata. Reading customer business content needs a separate, tenant-scoped, expiring grant."
        >
          <p className="px-4 py-4 text-sm leading-6 text-muted-foreground">
            {resolution.support.provisioned
              ? resolution.support.sessions.some(
                  (session) => session.tenantId === id && session.scope === "content"
                )
                ? "A content-scoped grant is active for this tenant."
                : "No content-scoped grant is active for this tenant. Metadata only."
              : resolution.support.detail}
          </p>
        </Panel>
      </div>
    </div>
  );
}
