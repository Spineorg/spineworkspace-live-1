/**
 * Isolated fixtures for the tenants service tests.
 *
 * The D1 double dispatches on the SQL text so a test can assert which read a
 * route performed. Assertions are signed with a real HMAC secret, so the
 * authority path under test is the production one — only the storage and the
 * identity provider are fixtures.
 */

import {
  digestContextRequestBody,
  signContextGatewayAssertion,
  type ContextGatewayAssertionClaim,
} from "@spineworkspace/context-contracts";

export const TEST_ASSERTION_SECRET = "test-gateway-assertion-secret";

export interface MockState {
  memberships: Array<Record<string, unknown>>;
  invited: Array<Record<string, unknown>>;
  audit: unknown[][];
  consentInserts: unknown[][];
  consentRows: Array<Record<string, unknown>>;
  updates: Array<{ sql: string; args: unknown[] }>;
}

export function createState(overrides: Partial<MockState> = {}): MockState {
  return {
    memberships: [],
    invited: [],
    audit: [],
    consentInserts: [],
    consentRows: [],
    updates: [],
    ...overrides,
  };
}

export function createDb(state: MockState) {
  return {
    prepare(sql: string) {
      const normalized = sql.replace(/\s+/g, " ").trim();

      // D1 supports both `prepare(sql).all()` and `prepare(sql).bind(...).all()`,
      // so the double exposes the same statement surface either way.
      const statement = (args: unknown[]) => ({
        async all() {
          if (normalized.includes("status = 'invited'")) {
            return { results: state.invited };
          }
          if (normalized.includes("COALESCE(principal_id, id)")) {
            const principal = args[0];
            return {
              results: state.memberships.filter(
                (row) => (row.principal_id ?? row.id) === principal
              ),
            };
          }
          if (normalized.includes("FROM tenant_users")) {
            return { results: state.memberships };
          }
          if (normalized.includes("FROM host_consent_records")) {
            return { results: state.consentRows };
          }
          return { results: [] };
        },
        async first() {
          return null;
        },
        async run() {
          if (normalized.startsWith("INSERT INTO membership_audit")) {
            state.audit.push(args);
          } else if (normalized.startsWith("INSERT INTO host_consent_records")) {
            state.consentInserts.push(args);
          } else if (normalized.startsWith("UPDATE host_consent_records")) {
            state.updates.push({ sql: normalized, args });
          } else if (normalized.startsWith("UPDATE tenant_users")) {
            state.updates.push({ sql: normalized, args });
          }
          return { success: true };
        },
      });

      return {
        ...statement([]),
        bind(...args: unknown[]) {
          return statement(args);
        },
      };
    },
  };
}

export async function assertionFor(
  tenantId: string,
  principalId: string,
  overrides: Partial<ContextGatewayAssertionClaim> = {},
  secret: string = TEST_ASSERTION_SECRET
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return signContextGatewayAssertion(secret, {
    version: "context-gateway.v1",
    nonce: crypto.randomUUID(),
    issuedAt: now,
    expiresAt: now + 60,
    method: "GET",
    path: "/",
    bodyDigest: await digestContextRequestBody(""),
    tenantId,
    principalId,
    sessionId: "sess-test",
    roles: ["owner"],
    permissions: [],
    ...overrides,
  });
}

export function envFor(state: MockState, extra: Record<string, unknown> = {}) {
  return {
    DB: createDb(state),
    ENVIRONMENT: "test",
    CONTEXT_GATEWAY_ASSERTION_SECRET: TEST_ASSERTION_SECRET,
    ...extra,
  } as never;
}

export function membershipRow(
  tenantId: string,
  principalId: string,
  role = "owner",
  status = "active"
): Record<string, unknown> {
  return {
    id: `mem-${tenantId}-${principalId}`,
    tenant_id: tenantId,
    principal_id: principalId,
    email: `${principalId}@example.com`,
    role,
    status,
    metadata: "{}",
    created_at: "2026-11-01T00:00:00Z",
  };
}
