import { describe, expect, it } from 'vitest'
import { ChainDb, TENANT, WORKSPACE, ACTOR } from './chain-harness'

describe('conformance chain harness', () => {
  it('seeds explicit human membership separately from connection records', () => {
    const db = new ChainDb()
    db.seedHumanAuthority(TENANT, WORKSPACE, [ACTOR])
    db.seedConnection({ id: 'con_test', tenant_id: TENANT })
    expect(db.tables.tenant_users).toHaveLength(1)
    expect(db.tables.tenant_users[0]).toMatchObject({ principal_id: ACTOR, status: 'active' })
    expect(db.tables.tenant_connections).toHaveLength(1)
    expect(db.tables.workspaces).toHaveLength(1)
  })

  it('provides a D1-compatible statement boundary', async () => {
    const db = new ChainDb()
    const statement = db.prepare('SELECT 1')
    expect(statement).toBeDefined()
    expect(statement.bind).toBeDefined()
  })
})
