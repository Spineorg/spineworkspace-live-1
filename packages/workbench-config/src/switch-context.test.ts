import { describe, expect, it } from "vitest";

import { resolveSwitchContext, switchTargetsForActor, SwitchContextError } from "./switch-context";

const actor = {
  actor_id: "u_1",
  actor_type: "human",
  tenant_id: "t_acme",
  workspace_id: "ws_1",
  roles: ["lead"],
  entitlements: ["spine-fabric", "ai-workbench"],
};

describe("switch context", () => {
  it("resolves a verified actor into a switchable context", () => {
    const context = resolveSwitchContext(actor);
    expect(context).toEqual({
      userId: "u_1",
      tenantId: "t_acme",
      role: "lead",
      entitlements: ["spine-fabric", "ai-workbench"],
      isOperator: false,
    });
  });

  it("refuses an actor with no subject, no tenant, or a non-human credential", () => {
    expect(() => resolveSwitchContext({ actor_id: "" })).toThrow(/verified session/);
    expect(() => resolveSwitchContext({ actor_id: "u_1" })).toThrow(/no tenant/);
    expect(() => resolveSwitchContext({ actor_id: "u_1", tenant_id: null })).toThrow(SwitchContextError);
    expect(() => resolveSwitchContext({ actor_id: "svc", actor_type: "host", tenant_id: "t", roles: ["member"] })).toThrow(/cannot hold a workspace session/);
  });

  it("refuses a tenant the actor does not belong to", () => {
    expect(() => resolveSwitchContext(actor, { requestedTenantId: "t_other" })).toThrow(/does not match/);
    expect(() => resolveSwitchContext(actor, { requestedTenantId: "t_acme" })).not.toThrow();
  });

  it("refuses an unknown role or entitlement instead of defaulting", () => {
    expect(() => resolveSwitchContext({ ...actor, roles: ["superuser"] })).toThrow(/Unknown role/);
    expect(() => resolveSwitchContext({ ...actor, roles: [] })).toThrow(/Unknown role/);
    expect(() => resolveSwitchContext({ ...actor, entitlements: ["spine-frabric"] })).toThrow(/Unknown entitlement/);
    expect(() => resolveSwitchContext({ ...actor, entitlements: ["SPINE-FABRIC"] })).not.toThrow();
  });

  it("takes the highest granted role, not the first one listed", () => {
    expect(resolveSwitchContext({ ...actor, roles: ["member", "admin", "lead"] }).role).toBe("admin");
    expect(resolveSwitchContext({ ...actor, roles: ["lead", "member"] }).role).toBe("lead");
    expect(resolveSwitchContext({ ...actor, roles: ["viewer", "owner"] }).role).toBe("owner");
  });

  it("keeps operator as a separate axis from the tenant role", () => {
    const context = resolveSwitchContext({ ...actor, roles: ["member", "operator"] });
    expect(context.role).toBe("member");
    expect(context.isOperator).toBe(true);
    const plainAdmin = resolveSwitchContext({ ...actor, roles: ["admin"] });
    expect(plainAdmin.isOperator).toBe(false);
  });

  it("gives an operator the admin console and a lead without entitlements nothing extra", () => {
    const { targets } = switchTargetsForActor({ ...actor, roles: ["operator"] }, { current: "human-workbench" });
    expect(targets.find((t) => t.id === "admin")!.href).toBe("https://admin.spineworkspace.com/");
    const lead = switchTargetsForActor({ ...actor, entitlements: [] }, { current: "human-workbench" });
    expect(lead.targets.find((t) => t.id === "spine-fabric")!.blockedBy).toBe("entitlement");
    expect(lead.targets.find((t) => t.id === "admin")!.blockedBy).toBe("operator");
  });

});
