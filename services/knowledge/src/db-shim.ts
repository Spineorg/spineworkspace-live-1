/**
 * Database Shim for Knowledge Service
 *
 * Intercepts Postgres SQL queries and routes both reads and writes
 * directly to the D1 SQLite database binding `env.DB`.
 *
 * Tagged-template calls return a fragment object that is awaitable
 * (executes the query) AND expandable (when nested inside another
 * `sql` call it inlines its text + params). Nested fragments are how
 * conditional clauses like `${platform ? sql`AND ...` : sql``}` work —
 * the previous version bound the inner Promise as a D1 parameter and
 * every such query failed with D1_TYPE_ERROR.
 */

interface Fragment {
  __isFragment: true;
  strings: TemplateStringsArray | string[];
  values: unknown[];
  execute: () => Promise<any>;
  then: Promise<any>["then"];
  catch: Promise<any>["catch"];
  finally: Promise<any>["finally"];
}

function isFragment(v: unknown): v is Fragment {
  return !!v && typeof v === "object" && (v as Fragment).__isFragment === true;
}

export function neonShim(env: any) {
  function expand(
    strings: TemplateStringsArray | string[],
    values: unknown[],
    queryOut: string[],
    paramsOut: unknown[]
  ) {
    for (let i = 0; i < strings.length; i++) {
      queryOut.push(strings[i]);
      if (i < values.length) {
        const v = values[i];
        if (isFragment(v)) {
          // Inline nested clause: its text joins the parent query, its
          // params append to the shared list.
          expand(v.strings, v.values, queryOut, paramsOut);
        } else {
          paramsOut.push(v);
          queryOut.push(`?${paramsOut.length}`);
        }
      }
    }
  }

  function make(strings: TemplateStringsArray | string[], values: unknown[]): Fragment {
    const frag: Fragment = {
      __isFragment: true,
      strings,
      values,
      async execute() {
        const queryParts: string[] = [];
        const params: unknown[] = [];
        expand(strings, values, queryParts, params);
        const query = queryParts.join("");

        const upperQuery = query.trim().toUpperCase();
        const isSelect = upperQuery.startsWith("SELECT");

        // Normalize Postgres syntax to SQLite
        let sql = query
          .replace(/public\./g, "")
          .replace(/memory\./g, "")
          .replace(/::uuid/g, "")
          .replace(/::vector/g, "")
          .replace(/::text\[\]/g, "")
          .replace(/::text/g, "")
          .replace(/::numeric\[\]/g, "")
          .replace(/ILIKE/g, "LIKE")
          .replace(/NOW\(\) - INTERVAL '24 hours'/g, "datetime('now', '-24 hours')")
          .replace(/NOW\(\)/g, "datetime('now')");

        // Safety net: org_memory is the authoritative organizational-memory plane
        // (ADR-2026-09-16-01). Any legacy consolidated_memories literal still
        // routed through this shim resolves onto org_memory.
        if (sql.includes("consolidated_memories")) {
          sql = sql.replace(/consolidated_memories/g, "org_memory");
          sql = sql
            .replace(/consolidation_type/g, "category")
            .replace(/summary/g, "content")
            .replace(/session_count/g, "confidence");
        }

        // Map JSON arrows to direct columns or json_extract
        sql = sql
          .replace(/metadata->>'tenant_id'/g, "tenant_id")
          .replace(/metadata->>'entity_id'/g, "related_entity_ids");

        if (!env.DB) {
          throw new Error("D1 database binding 'DB' not configured");
        }

        if (isSelect) {
          try {
            const stmt = env.DB.prepare(sql);
            const { results } = await stmt.bind(...params).all();

            // Map columns back to maintain compatibility with legacy code
            return (results || []).map((row: any) => {
              if (row.category !== undefined && row.content !== undefined) {
                return {
                  ...row,
                  consolidation_type: row.category,
                  summary: row.content,
                  session_count: row.confidence ? Math.round(row.confidence * 10) : 0,
                  metadata:
                    typeof row.metadata === "string"
                      ? JSON.parse(row.metadata)
                      : row.metadata || {},
                };
              }
              if (row.metadata && typeof row.metadata === "string") {
                row.metadata = JSON.parse(row.metadata);
              }
              return row;
            });
          } catch (err: any) {
            console.error(`[db-shim] D1 query failed: ${sql}\nError: ${err.message}`);
            throw err;
          }
        }
        try {
          const stmt = env.DB.prepare(sql);
          return await stmt.bind(...params).run();
        } catch (err: any) {
          console.error(`[db-shim] D1 write query failed: ${sql}\nError: ${err.message}`);
          throw err;
        }
      },
      then(onFulfilled, onRejected) {
        return this.execute().then(onFulfilled, onRejected);
      },
      catch(onRejected) {
        return this.execute().catch(onRejected);
      },
      finally(onFinally) {
        return this.execute().finally(onFinally);
      },
    };
    return frag;
  }

  return (strings: TemplateStringsArray, ...values: unknown[]) => make(strings, values);
}
