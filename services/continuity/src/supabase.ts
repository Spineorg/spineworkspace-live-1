/**
 * Continuity DB Shim — 100% Cloudflare (DECISION 22).
 *
 * Reads and writes go to D1 (edge SQLite) directly — the legacy Pipeline
 * db-proxy endpoint was retired (DECISION 22: services write to D1 directly).
 * There is NO Supabase/PostgREST path. Exported names are kept stable for
 * callers.
 */

// ─── Types ──────────────────────────────────────────────────────────────────

export interface DbConfig {
  /** Cloudflare D1 binding (edge SQLite) — required for reads. */
  DB?: D1Database;
  /** @deprecated Pipeline db-proxy was retired — writes go to D1 directly. */
  PIPELINE?: Fetcher;
  /** @deprecated retained only for source-compat with older callers; unused. */
  url?: string;
  /** @deprecated retained only for source-compat with older callers; unused. */
  serviceRoleKey?: string;
}

/** @deprecated alias — use DbConfig. Kept so existing imports keep compiling. */
export type SupabaseConfig = DbConfig;

// ─── PostgREST-style filter parsing → SQLite ────────────────────────────────

function parseQuery(table: string, params?: Record<string, any>): { sql: string; values: any[] } {
  const clauses: string[] = [];
  const values: any[] = [];
  let limitStr = "";
  let offsetStr = "";
  let orderStr = "";

  const targetTable = table.replace("memory.", "").replace("public.", "");

  if (params) {
    for (const [key, val] of Object.entries(params)) {
      if (val === undefined || val === null) continue;
      const valStr = String(val);

      if (key === "limit") {
        limitStr = `LIMIT ${parseInt(valStr)}`;
      } else if (key === "offset") {
        offsetStr = `OFFSET ${parseInt(valStr)}`;
      } else if (key === "order") {
        const [field, dir] = valStr.split(".");
        orderStr = `ORDER BY ${field} ${dir === "desc" ? "DESC" : "ASC"}`;
      } else if (key === "select") {
        // ignore select projections for D1 wildcard queries
      } else if (valStr.startsWith("eq.")) {
        clauses.push(`${key} = ?`);
        values.push(valStr.substring(3));
      } else if (valStr.startsWith("neq.")) {
        clauses.push(`${key} != ?`);
        values.push(valStr.substring(4));
      } else if (valStr.startsWith("in.")) {
        const inVals = valStr
          .substring(3)
          .replace(/^\(|\)$/g, "")
          .split(",");
        const placeholders = inVals.map(() => "?").join(", ");
        clauses.push(`${key} IN (${placeholders})`);
        values.push(...inVals);
      } else if (valStr === "is.null") {
        clauses.push(`${key} IS NULL`);
      } else if (valStr.startsWith("gte.")) {
        clauses.push(`${key} >= ?`);
        values.push(valStr.substring(4));
      } else if (valStr.startsWith("lte.")) {
        clauses.push(`${key} <= ?`);
        values.push(valStr.substring(4));
      } else if (valStr.startsWith("gt.")) {
        clauses.push(`${key} > ?`);
        values.push(valStr.substring(3));
      } else if (valStr.startsWith("lt.")) {
        clauses.push(`${key} < ?`);
        values.push(valStr.substring(3));
      } else {
        clauses.push(`${key} = ?`);
        values.push(valStr);
      }
    }
  }

  const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const sql =
    `SELECT * FROM ${targetTable} ${whereClause} ${orderStr} ${limitStr} ${offsetStr}`.trim();

  return { sql, values };
}

function reviveJson<T>(row: any): T {
  const mapped = { ...row };
  for (const [k, v] of Object.entries(mapped)) {
    if (typeof v === "string" && (v.startsWith("{") || v.startsWith("["))) {
      try {
        mapped[k] = JSON.parse(v as string);
      } catch {
        /* leave as string */
      }
    }
  }
  return mapped as T;
}

// ─── Write path: D1 direct (DECISION 22) ────────────────────────────────────

function targetTable(table: string): string {
  return table.replace("memory.", "").replace("public.", "");
}

/** Objects/arrays are stored as JSON text (reviveJson restores them on read). */
function toD1(v: unknown): unknown {
  if (v === undefined) return null;
  if (v !== null && typeof v === "object") return JSON.stringify(v);
  return v;
}

function eqWhere(filter: Record<string, unknown>): { clause: string; values: unknown[] } {
  const keys = Object.keys(filter);
  return {
    clause: keys.map((k) => `${k} = ?`).join(" AND "),
    values: keys.map((k) => toD1(filter[k])),
  };
}

// ─── Query Builder (kept for callers) ───────────────────────────────────────

export function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  return Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");
}

// ─── Table Operations (D1 reads · D1 writes) ────────────────────────────────

export async function insert<T>(
  config: DbConfig,
  table: string,
  rows: Record<string, unknown> | Record<string, unknown>[]
): Promise<{ data: T[] | null; error: string | null }> {
  if (!config.DB) {
    return { data: null, error: "DB (D1) binding required for writes (Cloudflare-only plane)." };
  }
  try {
    const list = Array.isArray(rows) ? rows : [rows];
    const t = targetTable(table);
    const stmts = list.map((row) => {
      const keys = Object.keys(row);
      const sql = `INSERT INTO ${t} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`;
      return config.DB!.prepare(sql).bind(...keys.map((k) => toD1(row[k])));
    });
    await config.DB.batch(stmts);
    return { data: list as unknown as T[], error: null };
  } catch (err: any) {
    console.error(`[db-shim:insert] D1 insert failed on ${table}: ${err.message}`);
    return { data: null, error: err.message };
  }
}

export async function update<T>(
  config: DbConfig,
  table: string,
  filter: Record<string, unknown>,
  values: Record<string, unknown>
): Promise<{ data: T[] | null; error: string | null }> {
  if (!config.DB) {
    return { data: null, error: "DB (D1) binding required for writes (Cloudflare-only plane)." };
  }
  try {
    const setKeys = Object.keys(values);
    const { clause, values: whereVals } = eqWhere(filter);
    const sql = `UPDATE ${targetTable(table)} SET ${setKeys.map((k) => `${k} = ?`).join(", ")} WHERE ${clause}`;
    await config.DB.prepare(sql)
      .bind(...setKeys.map((k) => toD1(values[k])), ...whereVals)
      .run();
    return { data: [values] as unknown as T[], error: null };
  } catch (err: any) {
    console.error(`[db-shim:update] D1 update failed on ${table}: ${err.message}`);
    return { data: null, error: err.message };
  }
}

export async function select<T>(
  config: DbConfig,
  table: string,
  params?: Record<string, string | number | boolean | undefined>,
  opts?: { count?: "exact" | "planned" | "estimated" }
): Promise<{ data: T[] | null; error: string | null; count: number | null }> {
  if (!config.DB) {
    return {
      data: null,
      error: "DB (D1) binding required for reads (Cloudflare-only plane).",
      count: null,
    };
  }
  try {
    const { sql, values } = parseQuery(table, params);
    const { results } = await config.DB.prepare(sql)
      .bind(...values)
      .all();

    const data = (results || []).map((row: any) => reviveJson(row)) as unknown as T[];

    let count: number | null = null;
    if (opts?.count) {
      const countSql = sql
        .replace(/SELECT\s+\*\s+FROM/i, "SELECT COUNT(*) as cnt FROM")
        .replace(/ORDER BY.*/i, "")
        .replace(/LIMIT.*/i, "");
      const countRes = await config.DB.prepare(countSql)
        .bind(...values)
        .first<{ cnt: number }>();
      count = countRes?.cnt ?? null;
    }

    return { data, error: null, count };
  } catch (err: any) {
    console.error(`[db-shim:select] D1 select query failed on ${table}: ${err.message}`);
    return { data: null, error: err.message, count: null };
  }
}

export async function selectOne<T>(
  config: DbConfig,
  table: string,
  params: Record<string, string | number | boolean | undefined>
): Promise<{ data: T | null; error: string | null }> {
  if (!config.DB) {
    return { data: null, error: "DB (D1) binding required for reads (Cloudflare-only plane)." };
  }
  try {
    const { sql, values } = parseQuery(table, { ...params, limit: 1 });
    const row = await config.DB.prepare(sql)
      .bind(...values)
      .first();
    if (!row) return { data: null, error: null };
    return { data: reviveJson<T>(row), error: null };
  } catch (err: any) {
    console.error(`[db-shim:selectOne] D1 selectOne failed on ${table}: ${err.message}`);
    return { data: null, error: err.message };
  }
}

export async function deleteRows(
  config: DbConfig,
  table: string,
  filter: Record<string, unknown>
): Promise<{ error: string | null }> {
  if (!config.DB) {
    return { error: "DB (D1) binding required for writes (Cloudflare-only plane)." };
  }
  try {
    const { clause, values } = eqWhere(filter);
    await config.DB.prepare(`DELETE FROM ${targetTable(table)} WHERE ${clause}`)
      .bind(...values)
      .run();
    return { error: null };
  } catch (err: any) {
    console.error(`[db-shim:deleteRows] D1 delete failed on ${table}: ${err.message}`);
    return { error: err.message };
  }
}

// ─── Utilities ──────────────────────────────────────────────────────────────

export function generateId(prefix: string): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).substring(2, 8);
  return `${prefix}:${ts}-${rand}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}
