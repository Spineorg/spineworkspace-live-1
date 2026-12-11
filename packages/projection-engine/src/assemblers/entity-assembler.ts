import type { LegacyProjectionRequest } from "../types";
// The mapper lives in types/index.ts; a bare "../types" resolves types.ts, which lacks it,
// and the D1 fallback then silently swallowed the resulting TypeError.
import { mapSpineEntitiesToView } from "../types/index";
import type { CanonicalEntityEnvelope } from "@spineworkspace/types";

/**
 * Entity Assembler — input to the Projection Engine, not a Workbench read.
 *
 * The Workbench receives one projection from the Projection Service. It does
 * not call this assembler and it does not read Spine tables.
 *
 * When the engine composes and no materialized snapshot exists, canonical
 * rows come first. A pipeline cache response is used only when canonical
 * state has no rows for the request. That cache is not a SaaS API and it
 * is not a second source of truth.
 */
export class EntityAssembler {
  /** Which substrate served the most recent assemble() call (observability). */
  public lastReadPath: "pipeline" | "hyperdrive" | "neon-http" | "d1" | "none" = "none";

  constructor(private env: any = {}) {}

  private static readonly DEPARTMENT_SLUG_MAP: Record<string, string> = {
    founder: "FOUNDER",
    founderops: "FOUNDER",
    executive: "FOUNDER",
    sales: "SALES",
    salesops: "SALES",
    marketing: "MARKETING",
    campaigns: "MARKETING",
    content: "MARKETING",
    "customer-success": "CUSTOMER_SUCCESS",
    "account-success": "CUSTOMER_SUCCESS",
    cs: "CUSTOMER_SUCCESS",
    "technical-account-success": "CUSTOMER_SUCCESS",
    support: "SUPPORT",
    service: "SUPPORT",
    finance: "FINANCE",
    "finance-revops": "FINANCE",
    billing: "FINANCE",
    revops: "REVOPS",
    humanresources: "HUMAN_RESOURCES",
    "human-resources": "HUMAN_RESOURCES",
    hr: "HUMAN_RESOURCES",
    people: "HUMAN_RESOURCES",
    legal: "LEGAL",
    compliance: "LEGAL",
    businessops: "BIZOPS",
    bizops: "BIZOPS",
    operations: "BIZOPS",
    ops: "BIZOPS",
    productengineering: "PRODUCT_ENGINEERING",
    "product-engineering": "PRODUCT_ENGINEERING",
    technology: "PRODUCT_ENGINEERING",
    tech: "PRODUCT_ENGINEERING",
    engineering: "PRODUCT_ENGINEERING",
    "project-management": "PROJECT_MANAGEMENT",
    pm: "PROJECT_MANAGEMENT",
    personal: "PERSONAL",
    procurement: "PROCUREMENT",
  };

  async assemble(request: LegacyProjectionRequest): Promise<any[]> {
    const stored = await this.assembleFromHub(request);
    if (stored.length > 0) return stored;
    return this.assembleFromPipeline(request);
  }

  /**
   * Empty-hub fallback. A pipeline response is not used when Spine already
   * has rows for this tenant.
   */
  private async assembleFromPipeline(request: LegacyProjectionRequest): Promise<any[]> {
    const { tenant_id, department, options = {} } = request;
    const entityTypes = this.getEntityTypesForDepartment(department);
    const limit = options.entity_limit || 100;

    if (this.env?.PIPELINE) {
      try {
        const res = await this.env.PIPELINE.fetch(
          "http://internal/api/v1/pipeline/entities/batch",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-tenant-id": tenant_id,
              "cf-worker": "projection-engine",
            },
            body: JSON.stringify({ types: entityTypes, limit }),
          }
        );
        if (res.ok) {
          const body: any = await res.json();
          const list = Array.isArray(body)
            ? body
            : body.entities ||
              body.data ||
              (body.results ? Object.values(body.results).flat() : []);
          if (list.length > 0) {
            this.lastReadPath = "pipeline";
            // Check if response contains canonical Spine Fabric entities
            const firstItem = list[0];
            if (firstItem.canonical_id && firstItem.entity_type && firstItem.payload) {
              // Canonical Spine Fabric format - use mapping functions
              return mapSpineEntitiesToView(list as CanonicalEntityEnvelope[]);
            }

            // Legacy format - map inline (deprecated, will be removed)
            console.warn(
              "[EntityAssembler] Legacy entity format detected, use canonical Spine Fabric format"
            );
            return list.map((item: any) => {
              const meta =
                typeof item.metadata === "string" ? JSON.parse(item.metadata) : item.metadata || {};
              return {
                id: item.id,
                entity_type: item.entity_type || item.type,
                name: item.name,
                status: item.status ?? undefined,
                metadata: meta,
                source_tool: item.source_tool || item.source || undefined,
                source_id: item.source_id ?? undefined,
                tenant_id: item.tenant_id || tenant_id,
                created_at: item.created_at,
                updated_at: item.updated_at,
                provenance: item.provenance || (meta?.provenance ?? null),
                // Canonical KPI & Business Context dimensions (§11.1a)
                target_value: item.target_value ?? meta.target_value,
                current_value: item.current_value ?? meta.current_value,
                unit: item.unit ?? meta.unit,
                measured_at: item.measured_at ?? meta.measured_at,
                value: item.value ?? meta.value,
                probability: item.probability ?? meta.probability,
                stage: item.stage ?? meta.stage,
                target_date: item.target_date ?? meta.target_date,
                amount: item.amount ?? meta.amount,
                currency: item.currency ?? meta.currency,
                financial_status: item.financial_status ?? meta.financial_status,
                effective_date: item.effective_date ?? meta.effective_date,
                health_score: item.health_score ?? meta.health_score,
                annual_value: item.annual_value ?? meta.annual_value,
                score: item.score ?? meta.score,
                severity: item.severity ?? meta.severity,
                sla_due_at: item.sla_due_at ?? meta.sla_due_at,
                progress_pct: item.progress_pct ?? meta.progress_pct,
              };
            });
          }
        }
      } catch (pipelineErr) {
        console.warn("[EntityAssembler] Pipeline binding fetch failed:", pipelineErr);
      }
    }

    return [];
  }

  /** Hub read: Neon Business Context Spine, then the edge spine_entities table. */
  private async assembleFromHub(request: LegacyProjectionRequest): Promise<any[]> {
    const { tenant_id, department, options = {} } = request;
    const entityTypes = this.getEntityTypesForDepartment(department);
    const limit = options.entity_limit || 100;

    // Neon Business Context Spine.
    //   (a) SPINE_ENTITY_READER — injected by the host Worker (Gateway wires it
    //       to Hyperdrive → Neon over TCP, pooled). Preferred.
    //   (b) DATABASE_URL — direct Neon HTTP driver, used when no pooled reader
    //       is injected (local dev, other hosts).
    const spineReader =
      typeof this.env?.SPINE_ENTITY_READER === "function"
        ? (this.env.SPINE_ENTITY_READER as (req: {
            tenantId: string;
            entityTypes: readonly string[];
            limit: number;
          }) => Promise<any[]>)
        : null;
    if (spineReader || this.env?.DATABASE_URL) {
      try {
        let rows: any[];
        if (spineReader) {
          rows = await spineReader({ tenantId: tenant_id, entityTypes, limit });
        } else {
          const { neon } = await import("@neondatabase/serverless");
          const sql = neon(this.env.DATABASE_URL);
          const lowerTypes = [...new Set(entityTypes.map((t) => t.toLowerCase()))];
          rows = (await sql`
            SELECT id, tenant_id, entity_type, canonical_id, version, name, status,
                   payload, source_connector, source_record_id, evidence_refs,
                   created_at, updated_at, canonical_fields, confidence, maturity_level
            FROM spine_entities
            WHERE tenant_id = ${tenant_id} AND lower(entity_type) = ANY(${lowerTypes}::text[])
            ORDER BY updated_at DESC
            LIMIT ${limit}
          `) as any[];
        }
        this.lastReadPath = spineReader ? "hyperdrive" : "neon-http";
        if (rows.length > 0) {
          // Neon stores created_at/updated_at as bigint epochs (pg returns
          // int8 as a digit string); other writers use ISO strings. Normalise
          // both to epoch seconds instead of producing NaN.
          const toEpochSeconds = (value: unknown): number => {
            if (value === null || value === undefined || value === "") return 0;
            if (value instanceof Date) return Math.floor(value.getTime() / 1000);
            const numeric = typeof value === "number" ? value : Number(value);
            if (Number.isFinite(numeric)) {
              return Math.floor(numeric > 1e12 ? numeric / 1000 : numeric);
            }
            const parsed = Date.parse(String(value));
            return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
          };
          const canonicalEntities = rows.map((row: any) => ({
            canonical_id: row.canonical_id || row.id,
            entity_type: row.entity_type,
            tenant_id: row.tenant_id,
            version: row.version || 1,
            valid_from: toEpochSeconds(row.created_at),
            valid_until: null,
            payload: {
              ...(typeof row.canonical_fields === "string" ? JSON.parse(row.canonical_fields) : row.canonical_fields || {}),
              ...(typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload || {}),
              name: row.name,
              status: row.status,
              source_tool: row.source_connector,
              source_id: row.source_record_id,
            },
            evidence_refs: typeof row.evidence_refs === "string" ? JSON.parse(row.evidence_refs) : row.evidence_refs || [],
            permissions: { readers: [] as string[], writers: [] as string[], deleters: [] as string[], capabilities: [] as string[] },
            metadata: {
              tags: [] as string[],
              labels: {} as Record<string, string>,
              custom: {} as Record<string, unknown>,
              created_at: toEpochSeconds(row.created_at),
              updated_at: toEpochSeconds(row.updated_at),
              created_by: "system",
              updated_by: "system",
            },
          }));
          return mapSpineEntitiesToView(canonicalEntities as unknown as CanonicalEntityEnvelope[]);
        }
      } catch (neonErr) {
        console.warn("[EntityAssembler] Neon read failed, falling back to D1:", neonErr);
      }
    }

    // Tertiary read path: Direct D1 spine_entities query fallback
    if (!this.env.DB) {
      console.warn(
        "[EntityAssembler] Neither Pipeline service binding nor D1 DB binding is available"
      );
      return [];
    }

    try {
      // spine_entities diverged across D1 databases:
      // - canonical pipeline cache: payload, source_connector, source_record_id, valid_until
      // - workbench wiring table: source + data + metadata
      // Introspect once so either shape reaches the canvas with provenance.
      const tableInfo = await this.env.DB.prepare(
        "PRAGMA table_info(spine_entities)"
      ).all();
      const columns = new Set(
        (tableInfo.results || []).map((c: { name: string }) => c.name)
      );
      const asColumn = (names: string[], alias: string): string => {
        for (const name of names) {
          if (columns.has(name)) return `${name} AS ${alias}`;
        }
        return `NULL AS ${alias}`;
      };
      const placeholders = entityTypes.map(() => "?").join(",");
      const currentOnly = columns.has("valid_until") ? "AND valid_until IS NULL" : "";
      const query = `
        SELECT id,
               ${columns.has("canonical_id") ? "canonical_id" : "id"} AS canonical_id,
               entity_type, name, status,
               ${asColumn(["data"], "data")},
               ${asColumn(["payload"], "payload")},
               ${asColumn(["metadata"], "metadata")},
               ${asColumn(["source_tool", "source_connector", "source"], "source_tool")},
               ${asColumn(["source_id", "source_record_id"], "source_id")},
               ${asColumn(["evidence_refs"], "evidence_refs")},
               tenant_id, created_at, updated_at
        FROM spine_entities
        WHERE tenant_id = ? AND lower(entity_type) IN (${placeholders})
        ${currentOnly}
        ORDER BY updated_at DESC
        LIMIT ?
      `;

      const results = await this.env.DB.prepare(query)
        .bind(tenant_id, ...entityTypes.map((type) => type.toLowerCase()), limit)
        .all();

      const parseJson = (value: unknown): Record<string, unknown> => {
        if (!value) return {};
        if (typeof value === "string") {
          try {
            const parsed = JSON.parse(value);
            return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
          } catch {
            return {};
          }
        }
        return typeof value === "object" && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : {};
      };

      // Map D1 rows to canonical Spine Fabric entities
      const canonicalEntities: CanonicalEntityEnvelope[] = (results.results || []).map(
        (row: any) => {
          const meta = parseJson(row.metadata);
          const data = parseJson(row.data);
          const payloadBlob = parseJson(row.payload);
          let evidenceRaw: unknown = meta.evidence_refs || [];
          if (row.evidence_refs) {
            if (typeof row.evidence_refs === "string") {
              try {
                evidenceRaw = JSON.parse(row.evidence_refs);
              } catch {
                evidenceRaw = [];
              }
            } else {
              evidenceRaw = row.evidence_refs;
            }
          }

          return {
            canonical_id: row.canonical_id || row.id,
            entity_type: row.entity_type,
            tenant_id: row.tenant_id,
            version: (meta.version as number) || 1,
            valid_from: row.created_at,
            valid_until: null,
            payload: {
              ...meta,
              ...data,
              ...payloadBlob,
              name: row.name ?? payloadBlob.name ?? data.name ?? meta.name,
              status: row.status ?? payloadBlob.status ?? data.status ?? meta.status,
              source_tool:
                row.source_tool ??
                payloadBlob.source_tool ??
                data.source_tool ??
                meta.source_tool,
              source_id:
                row.source_id ?? payloadBlob.source_id ?? data.source_id ?? meta.source_id,
            },
            evidence_refs: Array.isArray(evidenceRaw) ? evidenceRaw : [],
            permissions: (meta.permissions as CanonicalEntityEnvelope["permissions"]) || {
              readers: [],
              writers: [],
              deleters: [],
              capabilities: [],
            },
            metadata: {
              tags: (meta.tags as string[]) || [],
              labels: (meta.labels as Record<string, string>) || {},
              custom: (meta.custom as Record<string, unknown>) || {},
              created_at: row.created_at,
              updated_at: row.updated_at,
              created_by: (meta.created_by as string) || "system",
              updated_by: (meta.updated_by as string) || "system",
            },
          };
        }
      );

      // Use mapping functions to convert to view models
      this.lastReadPath = "d1";
      return mapSpineEntitiesToView(canonicalEntities);
    } catch (error) {
      console.error("[EntityAssembler] Failed to assemble entities from D1:", error);
      return [];
    }
  }

  private normalizeDepartment(department: string): string {
    return (
      EntityAssembler.DEPARTMENT_SLUG_MAP[department.toLowerCase()] || department.toUpperCase()
    );
  }

  private getEntityTypesForDepartment(department: string): string[] {
    const normalized = this.normalizeDepartment(department);
    const map: Record<string, string[]> = {
      FOUNDER: [
        "strategic_objective",
        "initiative",
        "kpi",
        "risk",
        "decision",
        "account",
        "deal",
        "invoice",
        "person",
        "task",
        "signal",
        "document",
        "event",
      ],
      CUSTOMER_SUCCESS: [
        "account",
        "person",
        "engagement",
        "task",
        "signal",
        "document",
        "event",
        "ticket",
      ],
      SALES: [
        "account",
        "person",
        "deal",
        "opportunity",
        "lead",
        "task",
        "signal",
        "event",
        "document",
      ],
      REVOPS: ["account", "deal", "person", "signal", "event", "document", "task", "metric"],
      MARKETING: ["account", "person", "campaign", "lead", "signal", "event", "document", "task"],
      SUPPORT: ["ticket", "incident", "account", "person", "signal", "event", "document", "task"],
      PRODUCT_ENGINEERING: [
        "project",
        "task",
        "person",
        "incident",
        "service",
        "signal",
        "document",
        "event",
      ],
      PROJECT_MANAGEMENT: [
        "project",
        "task",
        "sprint",
        "milestone",
        "risk",
        "person",
        "signal",
        "document",
      ],
      FINANCE: ["account", "invoice", "payment", "person", "signal", "document", "event", "task"],
      HUMAN_RESOURCES: ["employee", "candidate", "person", "task", "signal", "document", "event"],
      LEGAL: [
        "contract",
        "clause",
        "nda",
        "account",
        "person",
        "risk",
        "signal",
        "document",
        "task",
      ],
      PROCUREMENT: [
        "vendor",
        "contract",
        "invoice",
        "person",
        "signal",
        "document",
        "event",
        "task",
      ],
      BIZOPS: [
        "process",
        "workflow",
        "project",
        "task",
        "resource",
        "account",
        "person",
        "signal",
        "document",
        "event",
        "work",
        "execution_evidence",
      ],
      PERSONAL: ["person", "task", "document", "event", "note", "signal", "engagement", "goal"],
    };
    const baseTypes = map[normalized] || map.BIZOPS;
    // Always include Activity (work) for all departments
    return [...new Set([...baseTypes, "Activity"])];
  }
}
