import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { expect, it } from "vitest";
import { routeWorkbenchCapabilityRequest, __test__ } from "./workbench-capabilities";
import {
  buildGovernedChainServices,
  buildGovernedSalesforceProposal,
  createGovernedApproveDb,
  governedActor,
  hyperdrive,
} from "./test/governed-workbench-harness";
import { SERVICE_SECRET } from "../../conformance/src/lib/chain-harness";

it.each(["downgrade", "context-switch", "personal-context-switch", "unrecognized-plan-route"])(
  "rechecks %s after approval is claimed and before any governed provider dispatch",
  async (race) => {
    const { execution, ...proposal } = await buildGovernedSalesforceProposal("wcp-domain-race");
    if (race === "personal-context-switch" || race === "unrecognized-plan-route") {
      execution.activeContext.route =
        race === "personal-context-switch"
          ? "/workspace/personal/tasks"
          : "/workspace/legacy/dashboard";
      proposal.parameters = JSON.stringify({
        execution,
        signature: await __test__.planSignature(SERVICE_SECRET, execution),
      });
    }
    const retained = createGovernedApproveDb(proposal),
      chain = buildGovernedChainServices();
    const raw = new DatabaseSync(":memory:");
    try {
      raw.exec(`CREATE TABLE tenant_users(id TEXT,tenant_id TEXT,principal_id TEXT,role TEXT,status TEXT,metadata TEXT);
      CREATE TABLE tenants(id TEXT,status TEXT);CREATE TABLE workspaces(id TEXT,tenant_id TEXT);
      CREATE TABLE active_work_context(tenant_id TEXT,user_id TEXT,route TEXT,department TEXT,expires_at TEXT);`);
      raw.prepare("INSERT INTO tenants VALUES(?,'active')").run(governedActor.tenantId);
      raw
        .prepare("INSERT INTO workspaces VALUES(?,?)")
        .run(governedActor.workspaceId, governedActor.tenantId);
      const policy = (role: string) =>
        JSON.stringify({
          domain_roles: {
            version: 1,
            grants: {
              sales: {
                role,
                decisionId: "decision-race",
                changedAt: "2026-11-11T09:00:00Z",
                changedBy: "admin-fixture",
              },
            },
          },
        });
      raw
        .prepare("INSERT INTO tenant_users VALUES('membership',?,?,'manager','active',?)")
        .run(governedActor.tenantId, governedActor.userId, policy("contributor"));
      raw
        .prepare(
          "INSERT INTO active_work_context VALUES(?,?,'/workspace/work/sales/accounts/spine-acme','sales','2099-01-01T00:00:00Z')"
        )
        .run(governedActor.tenantId, governedActor.userId);
      if (race === "personal-context-switch")
        raw.exec(
          "UPDATE active_work_context SET route='/workspace/personal/tasks',department='personal'"
        );
      let claimed = false;
      const db = {
        prepare(sql: string) {
          if (
            sql.includes("SELECT m.role,m.metadata FROM tenant_users") ||
            sql.includes("SELECT route,department FROM active_work_context")
          ) {
            return {
              bind(...args: SQLInputValue[]) {
                return {
                  async first() {
                    return raw.prepare(sql).get(...args) ?? null;
                  },
                };
              },
            };
          }
          const statement = retained.db.prepare(sql);
          if (!sql.includes("INSERT INTO action_runs")) return statement;
          return {
            bind(...args: unknown[]) {
              const bound = statement.bind(...args);
              return {
                ...bound,
                async run() {
                  const result = await bound.run();
                  claimed = true;
                  if (race === "downgrade")
                    raw.prepare("UPDATE tenant_users SET metadata=?").run(policy("viewer"));
                  else if (race === "personal-context-switch" || race === "unrecognized-plan-route")
                    raw.exec(
                      "UPDATE active_work_context SET route='/workspace/work/sales/dashboard',department='sales'"
                    );
                  else
                    raw.exec(
                      "UPDATE active_work_context SET route='/workspace/work/finance/dashboard',department='finance'"
                    );
                  return result;
                },
              };
            },
          };
        },
      };
      const response = await routeWorkbenchCapabilityRequest(
        new Request("https://gateway/api/v1/workbench/capability-plans/wcp-domain-race/approve", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirmation: "approve" }),
        }),
        {
          DB: db as unknown as D1Database,
          SERVICE_SECRET,
          GOVERN: chain.govern as never,
          HERMES: chain.hermes as never,
          HYPERDRIVE: hyperdrive as never,
        },
        governedActor
      );
      expect(claimed).toBe(true);
      expect(response?.status).toBe(
        race === "downgrade" || race === "unrecognized-plan-route" ? 403 : 409
      );
      expect(await response?.json()).toMatchObject({
        error:
          race === "downgrade"
            ? "domain_contributor_required"
            : race === "unrecognized-plan-route"
              ? "domain_not_authorized"
              : "domain_context_changed",
      });
      expect(chain.provider.dispatches).toHaveLength(0);
    } finally {
      raw.close();
    }
  }
);
