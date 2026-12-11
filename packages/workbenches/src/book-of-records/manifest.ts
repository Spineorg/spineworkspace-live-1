import type { DomainManifest } from "../types";

export const bookOfRecordsManifest: DomainManifest = {
  id: "book-of-records",
  title: "Org Memory Workbench",
  subdomain: "book-of-records.spineworkspace.com",
  icon: "archive",
  color: { hex: "#64748B", cssVar: "--iw-book-of-records" },
  canonicalDepartmentKey: "BOOK_OF_RECORDS",
  internal: true,
  description:
    "Organizational memory, decision records, audit trail, entity lineage, and compliance reconciliation.",
};
