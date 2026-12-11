import type { SchemaVersion } from './schema-registry'

const versions: SchemaVersion[] = [
  {
    version: '1.0.0',
    checksum: 'sample:sha256:0a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef',
    fields: [
      { name: 'tenantId', type: 'string', required: true, description: 'Verified organization tenant boundary.' },
      { name: 'workspaceId', type: 'string', required: true, description: 'Verified workspace boundary inside the tenant.' },
      { name: 'organization', type: 'string', required: true, description: 'Organization display name.' },
      { name: 'businessModel', type: 'enum', required: true, description: 'product, service, or hybrid operating model.' },
      { name: 'industry', type: 'string', required: true, description: 'Organization industry classification.' },
      { name: 'role', type: 'string', required: true, description: 'Role used to select authorized Workbench domains.' },
      { name: 'objectives', type: 'object[]', required: true, description: 'Business objectives with id, label, and target.' },
      { name: 'applications', type: 'string[]', required: true, description: 'Initially connected application identifiers.' },
    ],
    compatibility: 'full',
    createdAt: '2026-12-10T12:00:00Z',
    changeSummary: 'Organization identity, operating context, and Workbench objectives.',
  },
  {
    version: '1.1.0',
    checksum: 'sample:sha256:1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef01',
    fields: [
      { name: 'tenantId', type: 'string', required: true, description: 'Verified organization tenant boundary.' },
      { name: 'workspaceId', type: 'string', required: true, description: 'Verified workspace boundary inside the tenant.' },
      { name: 'organization', type: 'string', required: true, description: 'Organization display name.' },
      { name: 'businessModel', type: 'enum', required: true, description: 'product, service, or hybrid operating model.' },
      { name: 'role', type: 'string', required: true, description: 'Role used to select authorized Workbench domains.' },
      { name: 'objectives', type: 'object[]', required: true, description: 'Business objectives with id, label, and target.' },
      { name: 'revision', type: 'integer', required: true, description: 'Monotonic organization memory revision.' },
      { name: 'connectors', type: 'object[]', required: true, description: 'Connector proposals, authorization states, and readback evidence.' },
      { name: 'recentEvents', type: 'object[]', required: true, description: 'Append-only organization and connector memory events.' },
    ],
    compatibility: 'backward',
    createdAt: '2026-12-10T12:20:00Z',
    changeSummary: 'Added living connector projections, monotonic revisions, and recent memory events.',
  },
]

export const organizationLivingMemorySchema = {
  schemaId: 'schema.organization-living-memory',
  name: 'Organization Living Memory',
  description: 'Versioned organization profile and append-only connector memory events projected into Workbench.',
  domain: 'Platform',
  owner: 'Context Platform',
  versions,
}
