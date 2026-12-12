import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { migrationFiles, expectedTables, verifyDatabase, verifyHttp } from './docker-smoke-validation.mjs';

const require = createRequire(new URL('../../packages/database/package.json', import.meta.url));
const { createConnection } = require('mysql2/promise');
const sqlFiles = migrationFiles.map(name => readFileSync(new URL(`../../packages/database/migrations/${name}`, import.meta.url), 'utf8'));
const connection = await createConnection(process.env.DATABASE_URL);
try {
  const [[ping]] = await connection.query('SELECT 1 AS ok');
  const [tableRows] = await connection.query('SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()');
  const [[tenant]] = await connection.execute('SELECT id, profile FROM tenants WHERE id = ?', ['tenant-customer-zero']);
  const [[workspace]] = await connection.execute('SELECT id, tenant_id FROM workspaces WHERE id = ?', ['workspace-customer-zero']);
  const [[principal]] = await connection.execute('SELECT tenant_id, profile_verified FROM principals WHERE id = ?', ['principal-customer-zero']);
  const database = verifyDatabase({ ping: ping.ok, expected: expectedTables(sqlFiles), tables: tableRows.map(row => row.name), tenant, workspace, principal });
  const livenessResponse = await fetch('http://platform:3000/api/health', { signal: AbortSignal.timeout(5000), redirect: 'error' });
  const readinessResponse = await fetch('http://platform:3000/api/health/ready', { signal: AbortSignal.timeout(5000), redirect: 'error' });
  const protectedResponse = await fetch('http://platform:3000/api/governed-execution/plans', { signal: AbortSignal.timeout(5000), redirect: 'error' });
  const http = verifyHttp({ livenessStatus: livenessResponse.status, liveness: await livenessResponse.json(), readinessStatus: readinessResponse.status, readiness: await readinessResponse.json(), protectedStatus: protectedResponse.status, protectedBody: await protectedResponse.json() });
  console.log(JSON.stringify({ type: 'docker-smoke-proof', database, http, migrations: migrationFiles.map((file, index) => ({ file, sha256: createHash('sha256').update(sqlFiles[index]).digest('hex') })) }));
} finally {
  await connection.end();
}
