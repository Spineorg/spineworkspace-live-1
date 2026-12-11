/** Capability grants for an already-authenticated human membership role.
 * Callers must verify identity and current membership before using this mapping.
 */
export function capabilityPermissionsForRole(role: string): string[] {
  const normalized = role.toLowerCase().trim();
  switch (normalized) {
    case "owner":
    case "admin":
    case "role:founder":
    case "role:bizops":
      return [
        "work:read",
        "work:write",
        "spine:store:propose",
        "twin:ask",
        "twin:assign",
        "proposal:approve",
        "platform:governance:read",
        "capability.execute",
        "domain:*",
      ];
    case "manager":
    case "approver":
      return [
        "work:read",
        "work:write",
        "capability.execute",
        "proposal:approve",
        "platform:governance:read",
        "twin:ask",
      ];
    case "member":
    default:
      return [
        "work:read",
        "work:write",
        "twin:ask",
      ];
  }
}
