import type { DomainManifest } from "../types";

export const knowledgeManagementManifest: DomainManifest = {
  id: "knowledge-management",
  title: "Knowledge Management Workbench",
  subdomain: "knowledge-management.spineworkspace.com",
  icon: "book-open",
  color: { hex: "#0D9488", cssVar: "--iw-knowledge-management" },
  canonicalDepartmentKey: "KNOWLEDGE_MANAGEMENT",
  internal: true,
  description:
    "Knowledge base, document management, taxonomy governance, and organizational learning.",
};
