import type { DomainManifest } from "../types";

export const engineeringManifest: DomainManifest = {
  id: "engineering",
  title: "Engineering Workbench",
  subdomain: "engineering.spineworkspace.com",
  icon: "code-2",
  color: { hex: "#14B8A6", cssVar: "--iw-engineering" },
  canonicalDepartmentKey: "ENGINEERING",
  description:
    "Sprint management, bug tracking, code reviews, deployments, architecture, and incident response.",
};
