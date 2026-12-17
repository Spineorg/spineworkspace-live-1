"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from "lucide-react";
import { cn } from "../lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./table";

export interface DataTableColumn<T> {
  key: string;
  header: string;
  render?: (row: T) => ReactNode;
  /** Value used for sorting and text filtering. Defaults to `row[key]`. */
  value?: (row: T) => string | number | null | undefined;
  width?: string;
  align?: "left" | "right";
  mono?: boolean;
  sortable?: boolean;
}

export type DataTableDensity = "compact" | "comfortable";

function valueOf<T>(row: T, col: DataTableColumn<T>): unknown {
  return col.value ? col.value(row) : (row as Record<string, unknown>)[col.key];
}

/**
 * Dense, sortable, filterable table. One row per entity. Row click opens the
 * inspector; `selectedKey` highlights the open row.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  selectedKey,
  density = "compact",
  filterable = true,
  filterPlaceholder = "Filter…",
  emptyState,
  toolbar,
  caption,
  className,
}: {
  columns: Array<DataTableColumn<T>>;
  rows: T[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  selectedKey?: string | null;
  density?: DataTableDensity;
  filterable?: boolean;
  filterPlaceholder?: string;
  emptyState?: ReactNode;
  toolbar?: ReactNode;
  caption?: string;
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);

  const visible = useMemo(() => {
    let out = rows;
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      out = out.filter((row) =>
        columns.some((col) => String(valueOf(row, col) ?? "").toLowerCase().includes(q))
      );
    }
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      if (col) {
        out = [...out].sort((a, b) => {
          const av = valueOf(a, col);
          const bv = valueOf(b, col);
          if (av == null && bv == null) return 0;
          if (av == null) return 1;
          if (bv == null) return -1;
          const cmp =
            typeof av === "number" && typeof bv === "number"
              ? av - bv
              : String(av).localeCompare(String(bv));
          return sort.dir === "asc" ? cmp : -cmp;
        });
      }
    }
    return out;
  }, [rows, columns, query, sort]);

  const toggleSort = (key: string) =>
    setSort((cur) =>
      !cur || cur.key !== key
        ? { key, dir: "asc" }
        : cur.dir === "asc"
          ? { key, dir: "desc" }
          : null
    );

  const rowPad = density === "compact" ? "py-1.5" : "py-2.5";

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {filterable || toolbar ? (
        <div className="flex flex-wrap items-center gap-2">
          {filterable ? (
            <label className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-muted-foreground"
                aria-hidden
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={filterPlaceholder}
                aria-label={filterPlaceholder}
                className="h-8 w-56 rounded-md border border-border bg-background pl-7 pr-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
          ) : null}
          {toolbar}
          <span className="ml-auto text-[11px] text-muted-foreground">
            {visible.length} of {rows.length}
          </span>
        </div>
      ) : null}

      <div className="rounded-lg border border-border bg-card">
        <Table>
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {columns.map((col) => {
                const sortable = col.sortable !== false;
                const active = sort?.key === col.key;
                const Icon = !active ? ArrowUpDown : sort?.dir === "asc" ? ArrowUp : ArrowDown;
                return (
                  <TableHead
                    key={col.key}
                    style={col.width ? { width: col.width } : undefined}
                    className={cn(col.align === "right" && "text-right")}
                    aria-sort={active ? (sort?.dir === "asc" ? "ascending" : "descending") : "none"}
                  >
                    {sortable ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className={cn(
                          "inline-flex items-center gap-1 hover:text-foreground",
                          col.align === "right" && "flex-row-reverse"
                        )}
                      >
                        {col.header}
                        <Icon
                          className={cn(
                            "h-3 w-3",
                            active ? "text-foreground" : "text-muted-foreground",
                          )}
                          aria-hidden
                        />
                      </button>
                    ) : (
                      col.header
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={columns.length} className="py-8 text-center text-sm leading-6 text-muted-foreground">
                  {emptyState ?? (query ? "No rows match the filter." : "No rows.")}
                </TableCell>
              </TableRow>
            ) : (
              visible.map((row) => {
                const key = rowKey(row);
                const selected = selectedKey === key;
                return (
                  <TableRow
                    key={key}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    data-selected={selected || undefined}
                    tabIndex={onRowClick ? 0 : undefined}
                    onKeyDown={
                      onRowClick
                        ? (e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onRowClick(row);
                            }
                          }
                        : undefined
                    }
                    className={cn(
                      onRowClick && "cursor-pointer focus:outline-none focus-visible:bg-accent",
                      selected && "bg-accent/60 hover:bg-accent/60"
                    )}
                  >
                    {columns.map((col) => (
                      <TableCell
                        key={col.key}
                        className={cn(
                          rowPad,
                          "text-xs",
                          col.mono && "font-mono text-[11px]",
                          col.align === "right" && "text-right tabular-nums"
                        )}
                      >
                        {col.render ? col.render(row) : String(valueOf(row, col) ?? "")}
                      </TableCell>
                    ))}
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
