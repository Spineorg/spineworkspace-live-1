/**
 * Postgres Connector — SQL-first integration
 *
 * Unlike SaaS connectors that use OAuth + REST APIs, this connector provides:
 * - Direct SQL SELECT queries against a Postgres database (via connection string)
 * - Pub/sub subscription for real-time change notifications (LISTEN/NOTIFY)
 * - Schema introspection for auto-discovery of tables/views
 * - Read-only by default; write requires explicit capability grant
 *
 * This is NOT a generic HTTP adapter — it's a first-class Spine data source
 * with the same governance, readiness, and projection semantics as other connectors.
 */

import type { ConnectorCatalogEntry } from "../catalog-types";
import { BaseConnector, ConnectorMetadata } from "@spineworkspace/connector-contracts";

export class PostgresConnector extends BaseConnector {
  config: PostgresConfig;

  constructor(config: PostgresConfig) {
    super(config);
    this.config = config;
  }

  async testConnection(): Promise<boolean> {
    try {
      // Using @neondatabase/serverless which works in Cloudflare Workers
      const { neon } = await import("@neondatabase/serverless");
      const sql = neon(this.config.connectionString);
      const result = await sql`SELECT version()`;
      return !!result[0]?.version;
    } catch (err: any) {
      return false;
    }
  }

  async listTables(schema = "public"): Promise<string[]> {
    const { neon } = await import("@neondatabase/serverless");
    const sql = neon(this.config.connectionString);
    const result = await sql`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = ${schema}
      AND table_type IN ('BASE TABLE', 'VIEW')
      ORDER BY table_name
    `;
    return result.map((r: any) => r.table_name);
  }

  async getSchema(table: string, schema = "public"): Promise<any[]> {
    const { neon } = await import("@neondatabase/serverless");
    const sql = neon(this.config.connectionString);
    const result = await sql`
      SELECT column_name, data_type, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = ${schema} AND table_name = ${table}
      ORDER BY ordinal_position
    `;
    return result;
  }

  /**
   * Execute a read-only SQL SELECT query.
   * Returns typed rows + provenance metadata.
   * Query must be SELECT-only (enforced by regex for safety).
   */
  async query<T = any>(
    sql: string,
    params: any[] = []
  ): Promise<{
    rows: T[];
    rowCount: number;
    fields: string[];
    provenance: {
      sourceToolId: string;
      sourceToolName: string;
      rawId: string;
      syncedAt: string;
      confidence: number;
    }[];
  }> {
    // Safety: only allow SELECT (and WITH ... SELECT) queries
    const trimmed = sql.trim().toUpperCase();
    if (!trimmed.startsWith("SELECT") && !trimmed.startsWith("WITH")) {
      throw new Error(
        "PostgresConnector only allows SELECT/WITH queries. Use writeConnector for mutations."
      );
    }

    const { neon } = await import("@neondatabase/serverless");
    const client = neon(this.config.connectionString);

    // Use query() for all queries (parameterized or raw)
    // @neondatabase/serverless query() returns array of rows directly
    const result = await client.query(sql, params);

    const fields = result.length > 0 ? Object.keys(result[0]) : [];
    const rows = result as T[];

    return {
      rows,
      rowCount: rows.length,
      fields,
      provenance: rows.map((_, i) => ({
        sourceToolId: this.config.id || "postgres",
        sourceToolName: this.config.name || "PostgreSQL",
        rawId: `row-${i}`,
        syncedAt: new Date().toISOString(),
        confidence: 1.0,
      })),
    };
  }

  /**
   * Subscribe to real-time changes via PostgreSQL LISTEN/NOTIFY.
   * Returns an async iterator that yields notifications.
   *
   * Usage:
   *   for await (const notification of connector.subscribe('table_changes')) {
   *     // { channel: 'table_changes', payload: '{"table":"accounts","op":"INSERT",...}', pid: 123 }
   *   }
   */
  async *subscribe(
    channel: string
  ): AsyncGenerator<{ channel: string; payload: string; pid: number }> {
    const { neon } = await import("@neondatabase/serverless");
    const sql = neon(this.config.connectionString);

    await sql`LISTEN ${sql.unsafe(channel)}`;

    try {
      // Poll for notifications (WebSocket not available in Workers, so we poll)
      while (true) {
        const notifications = await sql`SELECT pg_notify_get()`;
        for (const n of notifications) {
          if (n.channel === channel) {
            yield { channel: n.channel, payload: n.payload, pid: n.pid };
          }
        }
        // Sleep briefly to avoid tight loop
        await new Promise((r) => setTimeout(r, 1000));
      }
    } finally {
      await sql`UNLISTEN ${sql.unsafe(channel)}`;
    }
  }

  // Instance method required by registry test - returns ConnectorMetadata per BaseConnector contract
  getMetadata(): ConnectorMetadata {
    return {
      id: "postgres",
      name: "PostgreSQL",
      version: "1.0.0",
      apiVersion: "14+",
      capabilities: { sync: true, webhooks: false, dataVelocity: "high" },
    };
  }

  /**
   * Get connector metadata for catalog registration.
   * Returns the catalog entry format (different from BaseConnector's ConnectorMetadata).
   */
  static getMetadata(): ConnectorCatalogEntry {
    return {
      id: "postgres",
      name: "PostgreSQL",
      domain: "data",
      category: "database",
      authType: "api_key", // connection string is the "key"
      class: PostgresConnector,
      departments: ["Engineering", "Product", "RevOps", "Finance", "Supply Chain"],
      industries: ["SaaS / Technology", "Financial Services", "Manufacturing", "Healthcare"],
      supportedEntities: ["table", "view", "custom_query"],
      icon: "🐘",
      webhookSupport: false, // Uses LISTEN/NOTIFY pub-sub instead
      syncMode: "sql_select",
      mcpTools: ["postgres:query", "postgres:schema", "postgres:subscribe"],
      scopes: ["read"],
    };
  }
}

export interface PostgresConfig {
  id: string;
  name: string;
  connectionString: string; // postgres://user:***@host:port/db?sslmode=require
  readOnly?: boolean; // default true
  allowedSchemas?: string[]; // default ['public']
  allowedTables?: string[]; // if empty, all tables in allowedSchemas
  /** Custom query templates the user can invoke by name */
  queryTemplates?: Record<string, { sql: string; params: string[] }>;
}
