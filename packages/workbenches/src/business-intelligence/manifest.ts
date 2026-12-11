import type { DomainManifest } from "../types";

export const businessIntelligenceManifest: DomainManifest = {
  id: "business-intelligence",
  title: "Business Intelligence Workbench",
  subdomain: "business-intelligence.spineworkspace.com",
  icon: "bar-chart-3",
  color: { hex: "#7C3AED", cssVar: "--iw-business-intelligence" },
  canonicalDepartmentKey: "BUSINESS_INTELLIGENCE",
  internal: true,
  description:
    "Cross-functional reporting, data source management, visualization, and data quality monitoring.",
};
