import { describe, it, expect } from "vitest";
import {
  CanonicalRoleIdSchema,
  TwinPersonaIdSchema,
  ApprovalBoundarySchema,
  WorkflowDagStepSchema,
  WorkflowDagDefinitionSchema,
  RoleTwinPairingSchema,
  CANONICAL_ROLE_TWIN_MATRIX,
  assertRoleTwinPairing,
  isAuthorizedRoleSpecialist,
  getRolePrimaryTwin,
  getRoleSpecialistTwins,
  type CanonicalRoleId,
  type TwinPersonaId,
} from "./role-twin-pairing";

describe("Role-to-Twin Capability Pairing Contract (@spineworkspace/contracts)", () => {
  describe("CanonicalRoleIdSchema", () => {
    const ALL_13_ROLES: CanonicalRoleId[] = [
      "founder",
      "customer-success",
      "sales",
      "support",
      "project-management",
      "marketing",
      "business-operations",
      "technology",
      "human-resources",
      "finance",
      "legal",
      "personal",
      "revops",
    ];

    it("accepts all 13 canonical roles", () => {
      for (const role of ALL_13_ROLES) {
        expect(CanonicalRoleIdSchema.parse(role)).toBe(role);
      }
    });

    it("rejects non-canonical or legacy roles", () => {
      const invalidRoles = [
        "admin",
        "superadmin",
        "coworker",
        "engineer",
        "dev",
        "salesperson",
        "",
        null,
        undefined,
      ];

      for (const invalid of invalidRoles) {
        expect(() => CanonicalRoleIdSchema.parse(invalid)).toThrow();
      }
    });
  });

  describe("TwinPersonaIdSchema", () => {
    const ALL_19_TWINS: TwinPersonaId[] = [
      "founder-twin",
      "cs-twin",
      "renewal-forecaster",
      "account-success-twin",
      "sales-twin",
      "deal-sentinel",
      "revops-twin",
      "engineering-twin",
      "product-twin",
      "bug-triage",
      "support-twin",
      "marketing-twin",
      "content-twin",
      "finance-twin",
      "operations-twin",
      "hr-twin",
      "legal-twin",
      "personal-twin",
      "business-intelligence-twin",
    ];

    it("accepts all 19 canonical twin personas", () => {
      for (const twin of ALL_19_TWINS) {
        expect(TwinPersonaIdSchema.parse(twin)).toBe(twin);
      }
    });

    it("rejects non-canonical twin persona identifiers", () => {
      expect(() => TwinPersonaIdSchema.parse("general-agent")).toThrow();
      expect(() => TwinPersonaIdSchema.parse("chatgpt")).toThrow();
      expect(() => TwinPersonaIdSchema.parse("claude")).toThrow();
      expect(() => TwinPersonaIdSchema.parse("")).toThrow();
    });
  });

  describe("ApprovalBoundarySchema", () => {
    it("accepts all 4 approval boundary types", () => {
      expect(ApprovalBoundarySchema.parse("human_signoff")).toBe("human_signoff");
      expect(ApprovalBoundarySchema.parse("peer_review")).toBe("peer_review");
      expect(ApprovalBoundarySchema.parse("automated_governance")).toBe("automated_governance");
      expect(ApprovalBoundarySchema.parse("none")).toBe("none");
    });

    it("rejects invalid approval boundaries", () => {
      expect(() => ApprovalBoundarySchema.parse("auto_approve")).toThrow();
      expect(() => ApprovalBoundarySchema.parse("unrestricted")).toThrow();
    });
  });

  describe("CANONICAL_ROLE_TWIN_MATRIX", () => {
    it("contains an entry for every one of the 13 canonical roles", () => {
      const roles = CanonicalRoleIdSchema.options;
      for (const role of roles) {
        const entry = CANONICAL_ROLE_TWIN_MATRIX[role];
        expect(entry).toBeDefined();
        expect(entry.domain).toBeTruthy();
        expect(TwinPersonaIdSchema.parse(entry.primary)).toBe(entry.primary);
        for (const specialist of entry.specialists) {
          expect(TwinPersonaIdSchema.parse(specialist)).toBe(specialist);
        }
      }
    });

    it("returns correct primary twins via getRolePrimaryTwin", () => {
      expect(getRolePrimaryTwin("customer-success")).toBe("cs-twin");
      expect(getRolePrimaryTwin("sales")).toBe("sales-twin");
      expect(getRolePrimaryTwin("technology")).toBe("engineering-twin");
      expect(getRolePrimaryTwin("founder")).toBe("founder-twin");
      expect(getRolePrimaryTwin("finance")).toBe("finance-twin");
    });

    it("returns correct specialist twins via getRoleSpecialistTwins", () => {
      expect(getRoleSpecialistTwins("customer-success")).toEqual([
        "account-success-twin",
        "renewal-forecaster",
      ]);
      expect(getRoleSpecialistTwins("sales")).toEqual(["deal-sentinel"]);
      expect(getRoleSpecialistTwins("technology")).toEqual(["product-twin", "bug-triage"]);
      expect(getRoleSpecialistTwins("legal")).toEqual([]);
    });
  });

  describe("Zero Cross-Department Leakage (isAuthorizedRoleSpecialist)", () => {
    it("permits authorized primary twins and domain specialists", () => {
      // Customer Success
      expect(isAuthorizedRoleSpecialist("customer-success", "cs-twin")).toBe(true);
      expect(isAuthorizedRoleSpecialist("customer-success", "renewal-forecaster")).toBe(true);
      expect(isAuthorizedRoleSpecialist("customer-success", "account-success-twin")).toBe(true);

      // Sales
      expect(isAuthorizedRoleSpecialist("sales", "sales-twin")).toBe(true);
      expect(isAuthorizedRoleSpecialist("sales", "deal-sentinel")).toBe(true);

      // Technology
      expect(isAuthorizedRoleSpecialist("technology", "engineering-twin")).toBe(true);
      expect(isAuthorizedRoleSpecialist("technology", "bug-triage")).toBe(true);
      expect(isAuthorizedRoleSpecialist("technology", "product-twin")).toBe(true);

      // Founder
      expect(isAuthorizedRoleSpecialist("founder", "founder-twin")).toBe(true);
      expect(isAuthorizedRoleSpecialist("founder", "business-intelligence-twin")).toBe(true);
    });

    it("strictly rejects cross-department specialist access", () => {
      // Sales cannot invoke CS or Engineering specialists
      expect(isAuthorizedRoleSpecialist("sales", "renewal-forecaster")).toBe(false);
      expect(isAuthorizedRoleSpecialist("sales", "bug-triage")).toBe(false);
      expect(isAuthorizedRoleSpecialist("sales", "cs-twin")).toBe(false);

      // CS cannot invoke Sales or Engineering specialists
      expect(isAuthorizedRoleSpecialist("customer-success", "deal-sentinel")).toBe(false);
      expect(isAuthorizedRoleSpecialist("customer-success", "sales-twin")).toBe(false);
      expect(isAuthorizedRoleSpecialist("customer-success", "engineering-twin")).toBe(false);

      // Engineering cannot invoke Sales or Finance specialists
      expect(isAuthorizedRoleSpecialist("technology", "deal-sentinel")).toBe(false);
      expect(isAuthorizedRoleSpecialist("technology", "finance-twin")).toBe(false);

      // Legal cannot invoke CS or Sales specialists
      expect(isAuthorizedRoleSpecialist("legal", "deal-sentinel")).toBe(false);
      expect(isAuthorizedRoleSpecialist("legal", "renewal-forecaster")).toBe(false);

      // Personal cannot invoke Engineering or RevOps specialists
      expect(isAuthorizedRoleSpecialist("personal", "engineering-twin")).toBe(false);
      expect(isAuthorizedRoleSpecialist("personal", "revops-twin")).toBe(false);
    });
  });

  describe("Workflow DAG Validation", () => {
    it("validates compliant WorkflowDagDefinition", () => {
      const qbrWorkflow = {
        id: "wf-cs-qbr-assembly",
        name: "Quarterly Business Review Generation",
        domain: "customer-success",
        description: "Autonomous synthesis of account KPIs, ticket trends, and renewal status into a QBR deck.",
        trigger: "manual",
        targetRole: "customer-success",
        steps: [
          {
            id: "step-1",
            name: "Aggregate Account Metrics",
            description: "Fetches historical KPI trends and health metrics from Spine.",
            role: "customer-success",
            tool: "get_business_context",
            requiresApproval: false,
            approvalBoundary: "none" as const,
            status: "completed" as const,
          },
          {
            id: "step-2",
            name: "Synthesize Executive Deck",
            description: "Compiles slides with renewal forecasts and recommended actions.",
            role: "customer-success",
            tools: ["get_goals", "get_impact_summary"],
            requiresApproval: true,
            approvalBoundary: "human_signoff" as const,
            dependsOn: ["step-1"],
            status: "waiting_approval" as const,
          },
        ],
        estimatedDurationMs: 45000,
      };

      const parsed = WorkflowDagDefinitionSchema.parse(qbrWorkflow);
      expect(parsed.id).toBe("wf-cs-qbr-assembly");
      expect(parsed.steps).toHaveLength(2);
      expect(parsed.steps[1].requiresApproval).toBe(true);
      expect(parsed.steps[1].approvalBoundary).toBe("human_signoff");
    });

    it("rejects invalid DAG steps", () => {
      const invalidStep = {
        id: "",
        name: "Missing role and invalid requiresApproval",
        description: "Test",
        requiresApproval: "not-a-boolean",
      };

      expect(() => WorkflowDagStepSchema.parse(invalidStep)).toThrow();
    });
  });

  describe("RoleTwinPairingSchema & assertRoleTwinPairing", () => {
    it("validates a compliant Customer Success pairing", () => {
      const csPairing = {
        role: "customer-success",
        domain: "customer-success",
        primaryTwinId: "cs-twin",
        specialistTwinIds: ["renewal-forecaster", "account-success-twin"],
        authorizedSkillPacks: ["customer-success-ops", "churn-recovery"],
        authorizedMcpTools: [
          "get_account_health",
          "get_risk_register",
          "get_upcoming_renewals",
        ],
        workflows: [
          {
            id: "wf-red-account-recovery",
            name: "Red Account Churn Recovery",
            domain: "customer-success",
            description: "Intervention protocol for accounts with declining health scores.",
            steps: [
              {
                id: "step-1",
                name: "Analyze Risk Root Cause",
                description: "Correlate support tickets and usage metrics.",
                role: "customer-success",
                requiresApproval: false,
              },
              {
                id: "step-2",
                name: "Generate Executive Escalation",
                description: "Propose recovery plan for human sign-off.",
                role: "customer-success",
                requiresApproval: true,
                approvalBoundary: "human_signoff" as const,
                dependsOn: ["step-1"],
              },
            ],
          },
        ],
      };

      expect(() => assertRoleTwinPairing(csPairing)).not.toThrow();
      const parsed = RoleTwinPairingSchema.parse(csPairing);
      expect(parsed.role).toBe("customer-success");
      expect(parsed.primaryTwinId).toBe("cs-twin");
      expect(parsed.specialistTwinIds).toContain("renewal-forecaster");
    });

    it("rejects pairings with unauthorized role or invalid twin ID", () => {
      const invalidPairing = {
        role: "unauthorized_role",
        domain: "sales",
        primaryTwinId: "fake-twin",
        specialistTwinIds: [],
        authorizedSkillPacks: [],
        authorizedMcpTools: [],
        workflows: [],
      };

      expect(() => assertRoleTwinPairing(invalidPairing)).toThrow();
    });
  });
});
