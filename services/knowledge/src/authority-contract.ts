/** Shared Knowledge authority data; no Worker or database bindings. */
export interface KnowledgeAuthority {
  tenantId: string;
  userId: string;
  workspaceId: string;
  role: string;
}

export const SOURCE_REVIEW_ROLES = [
  "owner",
  "admin",
  "administrator",
  "tenant-admin",
  "tenant_admin",
  "member",
  "editor",
  "operator",
  "manager",
  "contributor",
  "analyst",
  "approver",
] as const;
