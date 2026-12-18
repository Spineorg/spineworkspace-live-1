/**
 * D1 shim for tests. It executes the exact statements the ingress adapters
 * issue, so tests cover the SQL as well as the orchestration. It is a test
 * fixture, not a production store.
 */

export type Row = Record<string, unknown>;

function normalize(sql: string): string {
  return sql.replace(/\s+/g, " ").trim();
}

export class FakeD1 {
  readonly tables = new Map<string, Row[]>();

  table(name: string): Row[] {
    let rows = this.tables.get(name);
    if (!rows) {
      rows = [];
      this.tables.set(name, rows);
    }
    return rows;
  }

  prepare(sql: string) {
    const statement = normalize(sql);
    const self = this;

    const execute = (params: unknown[]) => {
      const insert = statement.match(
        /^INSERT (?:OR IGNORE |OR REPLACE )?INTO (\w+) \(([^)]+)\) VALUES \(([^)]+)\)$/
      );
      if (insert) {
        const [, table, columnList] = insert;
        const columns = columnList.split(",").map((c) => c.trim());
        const rows = self.table(table);
        const row: Row = {};
        columns.forEach((column, index) => {
          row[column] = params[index] ?? null;
        });
        const key = columns[0];
        const existingIndex = rows.findIndex((r) => r[key] === row[key]);
        if (existingIndex >= 0) {
          if (statement.startsWith("INSERT OR IGNORE")) return { meta: { changes: 0 } };
          rows[existingIndex] = row;
          return { meta: { changes: 1 } };
        }
        rows.push(row);
        return { meta: { changes: 1 } };
      }

      const update = statement.match(/^UPDATE (\w+) SET (.+?) WHERE (\w+) = \?$/);
      if (update) {
        const [, table, setClause, whereColumn] = update;
        const assignments = setClause.split(",").map((part) => part.trim().split(" = ")[0]);
        const whereValue = params[params.length - 1];
        const rows = self.table(table);
        let changes = 0;
        for (const row of rows) {
          if (row[whereColumn] !== whereValue) continue;
          assignments.forEach((column, index) => {
            row[column] = params[index];
          });
          changes += 1;
        }
        return { meta: { changes } };
      }

      const remove = statement.match(/^DELETE FROM (\w+) WHERE (\w+) = \?$/);
      if (remove) {
        const [, table, whereColumn] = remove;
        const rows = self.table(table);
        const before = rows.length;
        const kept = rows.filter((row) => row[whereColumn] !== params[0]);
        self.tables.set(table, kept);
        return { meta: { changes: before - kept.length } };
      }

      throw new Error(`FakeD1: unsupported statement: ${statement}`);
    };

    const select = (params: unknown[]): Row[] => {
      let remainder = statement;
      const hasParamLimit = / LIMIT \?$/.test(remainder);
      remainder = remainder.replace(/ LIMIT (?:\?|\d+)$/, "");

      let orderColumn: string | undefined;
      let direction: string | undefined;
      const orderMatch = remainder.match(/ ORDER BY (\w+) (ASC|DESC)$/);
      if (orderMatch) {
        orderColumn = orderMatch[1];
        direction = orderMatch[2];
        remainder = remainder.slice(0, orderMatch.index);
      }

      const match = remainder.match(/^SELECT \* FROM (\w+)(?: WHERE (.+))?$/);
      if (!match) throw new Error(`FakeD1: unsupported select: ${statement}`);
      const [, table, whereClause] = match;

      let rows = [...self.table(table)];
      if (whereClause) {
        const conditions = whereClause.split(" AND ").map((part) => part.trim());
        // Only `?` placeholders consume a bound value; `IS NULL` does not.
        let nextParam = 0;
        conditions.forEach((condition) => {
          const isNull = condition.match(/^(\w+) IS NULL$/);
          if (isNull) {
            const [, column] = isNull;
            rows = rows.filter((row) => row[column] === null || row[column] === undefined);
            return;
          }
          const match = condition.match(/^(\w+)\s*(>=|<=|=|>|<)\s*\?$/);
          if (!match) throw new Error(`FakeD1: unsupported condition: ${condition}`);
          const [, column, operator] = match;
          const expected = params[nextParam];
          nextParam += 1;
          rows = rows.filter((row) => {
            const actual = row[column];
            switch (operator) {
              case "=":
                return actual === expected;
              case ">=":
                return String(actual ?? "") >= String(expected ?? "");
              case "<=":
                return String(actual ?? "") <= String(expected ?? "");
              case ">":
                return String(actual ?? "") > String(expected ?? "");
              case "<":
                return String(actual ?? "") < String(expected ?? "");
              default:
                return false;
            }
          });
        });
      }
      if (orderColumn) {
        rows.sort((a, b) => {
          const left = String(a[orderColumn] ?? "");
          const right = String(b[orderColumn] ?? "");
          return direction === "DESC" ? right.localeCompare(left) : left.localeCompare(right);
        });
      }
      if (hasParamLimit) {
        const limit = Number(params[params.length - 1]);
        rows = rows.slice(0, limit);
      }
      return rows;
    };

    return {
      bind(...values: unknown[]) {
        return {
          async run() {
            return execute(values);
          },
          async first<T = Row>() {
            const rows = select(values);
            return (rows[0] as T) ?? null;
          },
          async all<T = Row>() {
            return { results: select(values) as T[] };
          },
        };
      },
    };
  }
}
