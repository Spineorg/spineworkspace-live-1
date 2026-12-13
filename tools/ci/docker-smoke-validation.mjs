import assert from 'node:assert/strict';

export const migrationFiles = [
  '0001_initial.sql', '0002_seed.sql', '0003_living_memory.sql',
  '0004_governed_execution.sql', '0005_marketplace_onboarding.sql',
  '0006_billing.sql', '0007_fabric.sql', '0008_governed_execution_receipts.sql', '0009_knowledge.sql',
];

export function expectedTables(sqlFiles) {
  return [...new Set(sqlFiles.flatMap(sql => [...sql.matchAll(/CREATE TABLE IF NOT EXISTS\s+(\w+)/gi)].map(match => match[1])))].sort();
}

export function verifyDatabase({ ping, expected, tables, tenant, workspace, principal }) {
  assert.equal(ping, 1, 'database query did not return 1');
  assert(expected.length >= 20, 'migration table inventory is incomplete');
  const missing = expected.filter(table => !tables.includes(table));
  assert.deepEqual(missing, [], `missing migrated tables: ${missing.join(', ')}`);
  assert.equal(tenant?.id, 'tenant-customer-zero');
  assert.equal(tenant?.profile, 'customer_zero');
  assert.equal(workspace?.tenant_id, tenant.id);
  assert.equal(workspace?.id, 'workspace-customer-zero');
  assert.equal(principal?.tenant_id, tenant.id);
  assert.equal(Number(principal?.profile_verified), 0, 'fixture must not claim verified identity');
  return { query: 'SELECT 1', queryResult: ping, tableCount: expected.length, tables: expected, customerZero: { tenantId: tenant.id, workspaceId: workspace.id, identityVerified: false } };
}

export function verifyHttp({ livenessStatus, liveness, readinessStatus, readiness, protectedStatus, protectedBody }) {
  assert.equal(livenessStatus, 200);
  assert.equal(liveness.service, 'platform');
  assert.equal(liveness.evidence, 'process_observation');
  assert.equal(readinessStatus, 503, 'unconfigured identity must refuse readiness');
  assert.equal(readiness.ready, false);
  assert.equal(readiness.evidence, 'configuration_observation');
  assert.equal(readiness.checks?.find(check => check.id === 'identity')?.state, 'configuration_required');
  assert.equal(protectedStatus, 503, 'protected API must reject absent identity configuration');
  assert.equal(protectedBody?.reason, 'one_auth_not_configured');
  return { livenessStatus, liveness, readinessStatus, readiness, protectedStatus, protectedBody, readinessMeaning: 'Expected refusal: identity is absent. Database connectivity is proven separately; live identity/provider readiness is not verified.' };
}

export function verifyCleanup(resources) {
  for (const [kind, ids] of Object.entries(resources)) {
    assert.equal(ids.trim(), '', `smoke ${kind} remain after cleanup: ${ids.trim()}`);
  }
  return { verified: true, remaining: resources };
}

export async function withCleanup(task, cleanup) {
  let taskError;
  try { return await task(); }
  catch (error) { taskError = error; throw error; }
  finally {
    try { await cleanup(); }
    catch (error) {
      if (taskError) throw new AggregateError([taskError, error], 'smoke and cleanup both failed');
      throw error;
    }
  }
}
