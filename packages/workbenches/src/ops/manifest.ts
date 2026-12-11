import type { DomainManifest } from "../types";

export const opsManifest: DomainManifest = {
  id: "ops",
  title: "Ops Workbench",
  subdomain: "ops.spineworkspace.com",
  icon: "server",
  color: { hex: "#475569", cssVar: "--iw-ops" },
  canonicalDepartmentKey: "OPS",
  description:
    "IT systems management, incident response, security, device management, and infrastructure operations.",
};
