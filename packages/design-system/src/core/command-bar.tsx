"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { cn } from "../lib/utils";

export interface CommandItem {
  id: string;
  label: string;
  hint?: string;
  group?: string;
  onSelect?: () => void;
}

function matches(item: CommandItem, needle: string) {
  return `${item.label} ${item.hint ?? ""} ${item.group ?? ""}`.toLowerCase().includes(needle);
}

export function CommandBar({
  items,
  placeholder = "Search…",
  emptyMessage = "No results.",
  className,
}: {
  items: CommandItem[];
  placeholder?: string;
  emptyMessage?: string;
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  const needle = query.trim().toLowerCase();
  const visible = useMemo(
    () => (needle ? items.filter((item) => matches(item, needle)) : items),
    [items, needle],
  );
  const selected = visible[Math.min(active, Math.max(visible.length - 1, 0))];

  function move(next: number) {
    if (visible.length === 0) return;
    setActive((next + visible.length) % visible.length);
  }

  return (
    <div
      className={cn("rounded-lg border bg-popover text-popover-foreground shadow-md", className)}
    >
      <div className="flex items-center gap-2 border-b px-3">
        <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded="true"
          aria-controls="iw-command-list"
          aria-activedescendant={selected ? `iw-command-${selected.id}` : undefined}
          placeholder={placeholder}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              move(active + 1);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              move(active - 1);
            } else if (event.key === "Enter" && selected) {
              event.preventDefault();
              selected.onSelect?.();
            }
          }}
          className="flex h-10 w-full bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>
      <div id="iw-command-list" role="listbox" className="max-h-72 overflow-y-auto p-1.5">
        {visible.length === 0 ? (
          <p className="px-2.5 py-4 text-center text-sm text-muted-foreground">{emptyMessage}</p>
        ) : (
          visible.map((item, index) => {
            const showGroup = Boolean(item.group) && item.group !== visible[index - 1]?.group;
            return (
              <div key={item.id}>
                {showGroup ? (
                  <p className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {item.group}
                  </p>
                ) : null}
                <button
                  id={`iw-command-${item.id}`}
                  role="option"
                  aria-selected={item.id === selected?.id}
                  type="button"
                  onMouseEnter={() => setActive(index)}
                  onClick={item.onSelect}
                  className={cn(
                    "flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left text-sm hover:bg-accent hover:text-accent-foreground",
                    item.id === selected?.id && "bg-accent text-accent-foreground",
                  )}
                >
                  <span className="truncate">{item.label}</span>
                  {item.hint ? (
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {item.hint}
                    </span>
                  ) : null}
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export function CommandGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <p className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        {label}
      </p>
      {children}
    </div>
  );
}
