"use client";

import { useMemo, useState } from "react";
import { Input, Panel, PlatformBadge } from "@spineworkspace/design-system/primitives";
import type { ScreenRegistryEntry } from "@/lib/spine-screen-catalog/types";
import {
  owningHref,
  owningLabel,
  owningLede,
  resolveOwningSurface,
} from "@/lib/spine-screen-catalog/owning-surface";
import registry from "@/lib/spine-screen-catalog/screen-registry.json";
import { consoleOrAbsoluteHref } from "@/lib/app-origins";

const entries = registry as ScreenRegistryEntry[];

/** Browse the 400-screen design registry (S001–S400). HTML fixtures ship separately. */
export function ScreenCatalogBrowser({ initialQuery = "" }: { initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery);
  const [app, setApp] = useState<string>("all");

  const apps = useMemo(() => [...new Set(entries.map((e) => e.application))].sort(), []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((row) => {
      if (app !== "all" && row.application !== app) return false;
      if (!q) return true;
      return (
        row.screen_id.toLowerCase().includes(q) ||
        row.screen_name.toLowerCase().includes(q) ||
        row.navigation_group.toLowerCase().includes(q)
      );
    });
  }, [app, query]);

  return (
    <div className="space-y-4 p-4 md:p-6 lg:p-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Screen catalog</h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Registry of {entries.length} Spine Intelligence Platform screens. A numbered screen opens
          the surface that already owns it. A missing service stays missing. A catalog row is not a
          connection, and nothing on this page grants access.
        </p>
      </header>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by id, name, or navigation group"
          aria-label="Search screens"
          className="max-w-md"
        />
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          Application
          <select
            className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground"
            value={app}
            onChange={(e) => setApp(e.target.value)}
          >
            <option value="all">All</option>
            {apps.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <PlatformBadge tone="info">{filtered.length} shown</PlatformBadge>
      </div>

      <Panel title="Screens">
        <ul className="max-h-[70vh] divide-y divide-border overflow-y-auto text-sm">
          {filtered.map((row) => {
            const surface = resolveOwningSurface(row.screen_id);
            const href = owningHref(surface);
            return (
              <li key={row.screen_id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-medium text-foreground">
                    <span className="font-mono text-xs text-muted-foreground">{row.screen_id}</span>{" "}
                    {row.screen_name}
                  </p>
                  <p className="text-xs text-muted-foreground">{row.navigation_group}</p>
                  {filtered.length === 1 ? (
                    <p className="mt-1 max-w-xl text-xs leading-5 text-muted-foreground">{owningLede(surface)}</p>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <PlatformBadge tone={surface.kind === "missing" ? "warning" : "neutral"}>
                    {owningLabel(surface)}
                  </PlatformBadge>
                  {href ? (
                    <a href={consoleOrAbsoluteHref(href)} className="text-link hover:underline">
                      Open owning route
                    </a>
                  ) : (
                    <span>Missing service</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}