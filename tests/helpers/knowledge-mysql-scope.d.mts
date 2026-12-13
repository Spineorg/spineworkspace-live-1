export type KnowledgeMysqlManifest = {
  version: 1
  purpose: 'knowledge-authority-v1'
  runId: string
  database: string
  host: '127.0.0.1'
  port: number
  user: string
  serverPublicKeySha256: string
  tenantId: string
  workspaceId: string
  otherTenantId: string
  otherWorkspaceId: string
  sourceId: string
  actorId: string
  approverActorId: string
  deniedActorId: string
  bindingId: string
  guardToken: string
}
export function readKnowledgeMysqlScope(): { manifest: KnowledgeMysqlManifest; url: string }
