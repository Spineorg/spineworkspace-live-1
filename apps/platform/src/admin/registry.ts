export type AdminSurfaceLink = {
  id: string;
  routeId: string;
  title: string;
  group: string;
  scope: string;
};

/** One registration source for recovered operator surfaces and navigation. */
export const adminSurfaceLinks: AdminSurfaceLink[] = [
  { id: "overview", routeId: "admin-overview", title: "Estate overview", group: "Estate", scope: "estate:read" },
  { id: "services", routeId: "services", title: "Service Management", group: "Estate", scope: "services:read" },
  { id: "estate", routeId: "estate", title: "Resource estate", group: "Estate", scope: "estate:read" },
  { id: "incidents", routeId: "incidents", title: "Incidents & Change", group: "Operations", scope: "incidents:read" },
  { id: "environment", routeId: "environment", title: "Environment & Deployment", group: "Operations", scope: "environment:read" },
  { id: "access", routeId: "access", title: "Members & One Access", group: "Operations", scope: "identity:read" },
  { id: "architecture-decisions", routeId: "architecture-decisions", title: "Architecture Decisions", group: "Monitor", scope: "decisions:read" },
];

export const adminOverviewRegistration = adminSurfaceLinks[0];
