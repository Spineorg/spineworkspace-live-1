import type { ProviderBinding } from '../../../contracts/mapping-studio'

const binding = (providerId: string, category: string, resourceType: string, fields: ProviderBinding['fields']): ProviderBinding => ({
  providerId,
  category,
  resourceType,
  version: 'atlassian-declared.v1',
  fields,
})

export const atlassianProviderBindings: ProviderBinding[] = [
  binding('jira', 'project-management', 'task', [
    { canonicalProperty: 'source_record_id', sourceField: 'key', type: 'Jira issue key', sample: 'SPIN-101', description: 'Declared Jira work item key' },
    { canonicalProperty: 'title', sourceField: 'summary', type: 'Text', sample: 'Implement category-driven Mapping Studio' },
    { canonicalProperty: 'lifecycle_stage', sourceField: 'status.name', type: 'Nested status', sample: 'In Progress' },
    { canonicalProperty: 'owner_id', sourceField: 'assignee.accountId', type: 'Nested principal', sample: 'engineering-owner' },
    { canonicalProperty: 'updated_at', sourceField: 'updated', type: 'Timestamp', sample: '2026-12-11T10:00:00.000Z' },
    { canonicalProperty: 'project_id', sourceField: 'project.key', type: 'Nested project key', sample: 'SPIN' },
    { canonicalProperty: 'priority', sourceField: 'priority.name', type: 'Nested priority', sample: 'High' },
    { canonicalProperty: 'due_date', sourceField: 'duedate', type: 'Date', sample: '2026-12-18' },
  ]),
  binding('bitbucket', 'engineering', 'commit', [
    { canonicalProperty: 'canonical_id', sourceField: 'hash', type: 'Commit SHA', sample: 'ac7c06a', description: 'Declared Bitbucket commit identity' },
    { canonicalProperty: 'message', sourceField: 'message', type: 'Text', sample: 'Add category-driven Mapping Studio' },
    { canonicalProperty: 'author_id', sourceField: 'author.raw', type: 'Nested author', sample: 'engineering-owner' },
    { canonicalProperty: 'committed_at', sourceField: 'date', type: 'Timestamp', sample: '2026-12-11T10:00:00.000Z' },
    { canonicalProperty: 'repository_id', sourceField: 'repository.full_name', type: 'Nested repository', sample: 'iworg/spineworkspace-live' },
    { canonicalProperty: 'parent_ids', sourceField: 'parents', type: 'Commit[]', sample: [] },
  ]),
  binding('bitbucket-pipelines', 'ci-cd', 'build', [
    { canonicalProperty: 'canonical_id', sourceField: 'uuid', type: 'Pipeline UUID', sample: 'pipeline-145', description: 'Declared pipeline execution identity' },
    { canonicalProperty: 'build_number', sourceField: 'build_number', type: 'Integer', sample: 145 },
    { canonicalProperty: 'state', sourceField: 'state.name', type: 'Nested state', sample: 'COMPLETED' },
    { canonicalProperty: 'result', sourceField: 'state.result.name', type: 'Nested result', sample: 'FAILED' },
    { canonicalProperty: 'created_at', sourceField: 'created_on', type: 'Timestamp', sample: '2026-12-11T09:00:00.000Z' },
    { canonicalProperty: 'completed_at', sourceField: 'completed_on', type: 'Timestamp', sample: '2026-12-11T09:05:00.000Z' },
    { canonicalProperty: 'commit_id', sourceField: 'target.hash', type: 'Nested commit', sample: 'ac7c06a' },
  ]),
  binding('confluence', 'knowledge', 'page', [
    { canonicalProperty: 'canonical_id', sourceField: 'id', type: 'Content ID', sample: 'ENG-MAPPING-STUDIO', description: 'Declared Confluence content identity' },
    { canonicalProperty: 'title', sourceField: 'title', type: 'Text', sample: 'Mapping Studio architecture' },
    { canonicalProperty: 'lifecycle_stage', sourceField: 'status', type: 'Enum', sample: 'current' },
    { canonicalProperty: 'version', sourceField: 'version.number', type: 'Integer', sample: 1 },
    { canonicalProperty: 'space_id', sourceField: 'space.key', type: 'Nested space', sample: 'ENG' },
    { canonicalProperty: 'uri', sourceField: '_links.webui', type: 'Relative URI', sample: '/spaces/ENG/pages/mapping-studio' },
  ]),
  binding('jira-product-discovery', 'project-management', 'idea', [
    { canonicalProperty: 'source_record_id', sourceField: 'id', type: 'Idea ID', sample: 'PD-MAPPING-STUDIO', description: 'Declared Product Discovery idea identity' },
    { canonicalProperty: 'title', sourceField: 'summary', type: 'Text', sample: 'Category-driven business context' },
    { canonicalProperty: 'lifecycle_stage', sourceField: 'status', type: 'Enum', sample: 'In discovery' },
    { canonicalProperty: 'priority', sourceField: 'priority', type: 'Enum', sample: 'High' },
    { canonicalProperty: 'updated_at', sourceField: 'updated', type: 'Timestamp', sample: '2026-12-11T10:00:00.000Z' },
  ]),
]
