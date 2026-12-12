import { DONOR_VIEW_CATALOG, PROJECTION_DONORS } from "./donor-catalog";
import { workbookRuntimeViewsForProjection } from "./workbook-runtime-views";
import type { ProjectionManifest, ViewManifest } from "./types";

function enrichBaseView(
  view: ViewManifest,
  donorView: ViewManifest | undefined,
  projection: ProjectionManifest
): ViewManifest {
  const donors = PROJECTION_DONORS[projection.id] ?? [];
  const isUnmatched = view.id === "opportunities" && projection.id === "sales";
  const source =
    view.source ??
    donorView?.source ??
    (isUnmatched
      ? undefined
      : donors[0]
        ? { ...donors[0], sourceView: view.path, mode: "derived" as const }
        : undefined);

  return {
    ...donorView,
    ...view,
    group: view.group ?? donorView?.group ?? "Work",
    source,
    metrics: view.metrics ?? donorView?.metrics,
    fields: view.fields ?? donorView?.fields,
    actions: view.actions ?? donorView?.actions,
    signals: view.signals ?? donorView?.signals,
    canvas: view.canvas ?? donorView?.canvas,
  };
}

export function completeProjectionManifest(base: ProjectionManifest): ProjectionManifest {
  const donorViews = DONOR_VIEW_CATALOG[base.id] ?? [];
  const donorByPath = new Map(donorViews.map((view) => [view.path, view]));

  const baseViews = base.views.map((view) =>
    enrichBaseView(view, donorByPath.get(view.path), base)
  );

  const existingPaths = new Set(baseViews.map((view) => view.path));
  const appendedViews = donorViews.filter((view) => !existingPaths.has(view.path));
  // An explicit activation contract is required before any workbook candidate
  // is promoted into the real manifest. A catalog declaration alone is not a
  // route, nor is it permission to read the tenant's Spine.
  const workbookViews = workbookRuntimeViewsForProjection(base.id);
  const allExistingPaths = new Set([...baseViews, ...appendedViews].map((view) => view.path));
  for (const view of workbookViews) {
    if (allExistingPaths.has(view.path)) {
      throw new Error(`Duplicate workbook Workbench view path: ${base.id}/${view.path}`);
    }
    allExistingPaths.add(view.path);
  }
  const views = [...baseViews, ...appendedViews, ...workbookViews];

  const homeView =
    base.homeView ??
    views.find((view) => view.path === "dashboard")?.path ??
    views.find((view) => view.kind === "dashboard")?.path ??
    views[0]?.path;

  return {
    ...base,
    views,
    donors: PROJECTION_DONORS[base.id],
    homeView,
  };
}
