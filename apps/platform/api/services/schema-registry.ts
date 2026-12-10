import { organizationLivingMemorySchema } from './organization-profile-schema'

export type SchemaField = {
  name: string;
  type: string;
  required: boolean;
  description: string;
};

export type SchemaVersion = {
  version: string;
  checksum: string;
  fields: SchemaField[];
  compatibility: "backward" | "forward" | "full" | "none";
  createdAt: string;
  changeSummary: string;
};

export type SchemaSummary = {
  schemaId: string;
  name: string;
  description: string;
  domain: string;
  owner: string;
  latestVersion: string;
  versionCount: number;
  evidence: "sample_registry";
  observed: false;
};

export type SchemaVersionDetail = SchemaVersion & {
  schemaId: string;
  name: string;
  sampleJson: string;
};

const schemas: Record<
  string,
  {
    schemaId: string;
    name: string;
    description: string;
    domain: string;
    owner: string;
    versions: SchemaVersion[];
  }
> = {
  "schema.organization-living-memory": organizationLivingMemorySchema,
  "schema.account": {
    schemaId: "schema.account",
    name: "Account",
    description:
      "Canonical customer account record for CRM synchronization and revenue operations.",
    domain: "CRM",
    owner: "Revenue Operations",
    versions: [
      {
        version: "1.0.0",
        checksum:
          "sample:sha256:a1b2c3d4e5f6789012345678901234567890abcdef1234567890abcdef123456",
        fields: [
          {
            name: "id",
            type: "string",
            required: true,
            description: "Unique account identifier (UUID v4).",
          },
          {
            name: "name",
            type: "string",
            required: true,
            description: "Legal or trade name of the account.",
          },
          {
            name: "createdAt",
            type: "ISO8601",
            required: true,
            description: "Timestamp when the record was created.",
          },
        ],
        compatibility: "full",
        createdAt: "2026-01-15T00:00:00Z",
        changeSummary: "Initial account schema.",
      },
      {
        version: "1.1.0",
        checksum:
          "sample:sha256:b2c3d4e5f6789012345678901234567890abcdef1234567890abcdef12345678",
        fields: [
          {
            name: "id",
            type: "string",
            required: true,
            description: "Unique account identifier (UUID v4).",
          },
          {
            name: "name",
            type: "string",
            required: true,
            description: "Legal or trade name of the account.",
          },
          {
            name: "industry",
            type: "string",
            required: false,
            description: "Standard industry classification code.",
          },
          {
            name: "territory",
            type: "string",
            required: false,
            description: "Sales territory assignment.",
          },
          {
            name: "createdAt",
            type: "ISO8601",
            required: true,
            description: "Timestamp when the record was created.",
          },
        ],
        compatibility: "backward",
        createdAt: "2026-03-22T00:00:00Z",
        changeSummary: "Added optional industry and territory fields.",
      },
      {
        version: "2.0.0",
        checksum:
          "sample:sha256:c3d4e5f6789012345678901234567890abcdef1234567890abcdef1234567890",
        fields: [
          {
            name: "id",
            type: "string",
            required: true,
            description: "Unique account identifier (UUID v4).",
          },
          {
            name: "name",
            type: "string",
            required: true,
            description: "Legal or trade name of the account.",
          },
          {
            name: "industry",
            type: "string",
            required: false,
            description: "Standard industry classification code.",
          },
          {
            name: "territory",
            type: "string",
            required: false,
            description: "Sales territory assignment.",
          },
          {
            name: "parentAccountId",
            type: "string",
            required: false,
            description: "Reference to parent account for hierarchy.",
          },
          {
            name: "validationRules",
            type: "string[]",
            required: false,
            description: "Active validation rule identifiers.",
          },
          {
            name: "createdAt",
            type: "ISO8601",
            required: true,
            description: "Timestamp when the record was created.",
          },
          {
            name: "updatedAt",
            type: "ISO8601",
            required: true,
            description: "Timestamp of last modification.",
          },
        ],
        compatibility: "none",
        createdAt: "2026-06-10T00:00:00Z",
        changeSummary:
          "Added parent account hierarchy, validation rules, and required updatedAt.",
      },
    ],
  },
  "schema.contact": {
    schemaId: "schema.contact",
    name: "Contact",
    description:
      "Individual contact record linked to accounts for outreach and relationship tracking.",
    domain: "CRM",
    owner: "Customer Success",
    versions: [
      {
        version: "1.0.0",
        checksum:
          "sample:sha256:d4e5f6789012345678901234567890abcdef1234567890abcdef123456789012",
        fields: [
          {
            name: "id",
            type: "string",
            required: true,
            description: "Unique contact identifier (UUID v4).",
          },
          {
            name: "accountId",
            type: "string",
            required: true,
            description: "Reference to the parent account.",
          },
          {
            name: "email",
            type: "email",
            required: true,
            description: "Primary email address.",
          },
          {
            name: "fullName",
            type: "string",
            required: true,
            description: "Display name of the contact.",
          },
        ],
        compatibility: "full",
        createdAt: "2026-02-01T00:00:00Z",
        changeSummary: "Initial contact schema.",
      },
      {
        version: "1.1.0",
        checksum:
          "sample:sha256:e5f6789012345678901234567890abcdef1234567890abcdef12345678901234",
        fields: [
          {
            name: "id",
            type: "string",
            required: true,
            description: "Unique contact identifier (UUID v4).",
          },
          {
            name: "accountId",
            type: "string",
            required: true,
            description: "Reference to the parent account.",
          },
          {
            name: "email",
            type: "email",
            required: true,
            description: "Primary email address.",
          },
          {
            name: "fullName",
            type: "string",
            required: true,
            description: "Display name of the contact.",
          },
          {
            name: "consentStatus",
            type: "enum",
            required: false,
            description: "GDPR consent status: granted, withdrawn, pending.",
          },
          {
            name: "consentUpdatedAt",
            type: "ISO8601",
            required: false,
            description: "Timestamp of last consent change.",
          },
        ],
        compatibility: "backward",
        createdAt: "2026-04-18T00:00:00Z",
        changeSummary: "Added consent tracking for GDPR compliance.",
      },
      {
        version: "1.2.0",
        checksum:
          "sample:sha256:f6789012345678901234567890abcdef1234567890abcdef1234567890123456",
        fields: [
          {
            name: "id",
            type: "string",
            required: true,
            description: "Unique contact identifier (UUID v4).",
          },
          {
            name: "accountId",
            type: "string",
            required: true,
            description: "Reference to the parent account.",
          },
          {
            name: "email",
            type: "email",
            required: true,
            description: "Primary email address.",
          },
          {
            name: "fullName",
            type: "string",
            required: true,
            description: "Display name of the contact.",
          },
          {
            name: "consentStatus",
            type: "enum",
            required: false,
            description: "GDPR consent status: granted, withdrawn, pending.",
          },
          {
            name: "consentUpdatedAt",
            type: "ISO8601",
            required: false,
            description: "Timestamp of last consent change.",
          },
          {
            name: "enrichmentSource",
            type: "string",
            required: false,
            description: "External enrichment provider identifier.",
          },
          {
            name: "enrichmentScore",
            type: "number",
            required: false,
            description: "Confidence score for enriched data (0.0–1.0).",
          },
        ],
        compatibility: "backward",
        createdAt: "2026-08-05T00:00:00Z",
        changeSummary: "Added enrichment source and score fields.",
      },
    ],
  },
  "schema.renewal-signal": {
    schemaId: "schema.renewal-signal",
    name: "Renewal Signal",
    description:
      "Predictive signal indicating likelihood of account renewal, used by revenue teams.",
    domain: "Revenue",
    owner: "Data Science",
    versions: [
      {
        version: "1.0.0",
        checksum:
          "sample:sha256:6789012345678901234567890abcdef1234567890abcdef12345678901234567",
        fields: [
          {
            name: "accountId",
            type: "string",
            required: true,
            description: "Target account identifier.",
          },
          {
            name: "signalType",
            type: "enum",
            required: true,
            description: "Signal category: expansion, contraction, churn, renewal.",
          },
          {
            name: "score",
            type: "number",
            required: true,
            description: "Model-generated probability (0.0–1.0).",
          },
          {
            name: "generatedAt",
            type: "ISO8601",
            required: true,
            description: "Timestamp when the signal was generated.",
          },
        ],
        compatibility: "full",
        createdAt: "2026-03-01T00:00:00Z",
        changeSummary: "Initial renewal signal schema.",
      },
      {
        version: "1.1.0",
        checksum:
          "sample:sha256:789012345678901234567890abcdef1234567890abcdef123456789012345678",
        fields: [
          {
            name: "accountId",
            type: "string",
            required: true,
            description: "Target account identifier.",
          },
          {
            name: "signalType",
            type: "enum",
            required: true,
            description: "Signal category: expansion, contraction, churn, renewal.",
          },
          {
            name: "score",
            type: "number",
            required: true,
            description: "Model-generated probability (0.0–1.0).",
          },
          {
            name: "confidenceInterval",
            type: "number",
            required: false,
            description: "95% confidence interval width.",
          },
          {
            name: "modelVersion",
            type: "string",
            required: false,
            description: "Identifier of the model that produced the signal.",
          },
          {
            name: "generatedAt",
            type: "ISO8601",
            required: true,
            description: "Timestamp when the signal was generated.",
          },
        ],
        compatibility: "backward",
        createdAt: "2026-05-20T00:00:00Z",
        changeSummary: "Added confidence interval and model version fields.",
      },
      {
        version: "2.0.0",
        checksum:
          "sample:sha256:89012345678901234567890abcdef1234567890abcdef12345678901234567890",
        fields: [
          {
            name: "accountId",
            type: "string",
            required: true,
            description: "Target account identifier.",
          },
          {
            name: "signalType",
            type: "enum",
            required: true,
            description: "Signal category: expansion, contraction, churn, renewal.",
          },
          {
            name: "score",
            type: "number",
            required: true,
            description: "Model-generated probability (0.0–1.0).",
          },
          {
            name: "confidenceInterval",
            type: "number",
            required: false,
            description: "95% confidence interval width.",
          },
          {
            name: "modelVersion",
            type: "string",
            required: false,
            description: "Identifier of the model that produced the signal.",
          },
          {
            name: "sources",
            type: "string[]",
            required: false,
            description: "Upstream data sources contributing to the signal.",
          },
          {
            name: "aggregationMethod",
            type: "enum",
            required: false,
            description: "Method used to combine sources: weighted, ensemble, stack.",
          },
          {
            name: "generatedAt",
            type: "ISO8601",
            required: true,
            description: "Timestamp when the signal was generated.",
          },
        ],
        compatibility: "none",
        createdAt: "2026-09-12T00:00:00Z",
        changeSummary:
          "Introduced multi-source aggregation with source provenance tracking.",
      },
    ],
  },
  "schema.execution-receipt": {
    schemaId: "schema.execution-receipt",
    name: "Execution Receipt",
    description:
      "Immutable record of a governed execution, including plan hash and readback evidence.",
    domain: "Platform",
    owner: "Platform Engineering",
    versions: [
      {
        version: "1.0.0",
        checksum:
          "sample:sha256:9012345678901234567890abcdef1234567890abcdef123456789012345678901",
        fields: [
          {
            name: "executionId",
            type: "string",
            required: true,
            description: "Unique execution identifier.",
          },
          {
            name: "planHash",
            type: "string",
            required: true,
            description: "SHA-256 hash of the frozen execution plan.",
          },
          {
            name: "status",
            type: "enum",
            required: true,
            description: "Execution status: pending, executing, verified, failed.",
          },
          {
            name: "executedAt",
            type: "ISO8601",
            required: true,
            description: "Timestamp when execution began.",
          },
        ],
        compatibility: "full",
        createdAt: "2026-04-01T00:00:00Z",
        changeSummary: "Initial execution receipt schema.",
      },
      {
        version: "1.1.0",
        checksum:
          "sample:sha256:012345678901234567890abcdef1234567890abcdef1234567890123456789012",
        fields: [
          {
            name: "executionId",
            type: "string",
            required: true,
            description: "Unique execution identifier.",
          },
          {
            name: "planHash",
            type: "string",
            required: true,
            description: "SHA-256 hash of the frozen execution plan.",
          },
          {
            name: "status",
            type: "enum",
            required: true,
            description: "Execution status: pending, executing, verified, failed.",
          },
          {
            name: "correlationId",
            type: "string",
            required: false,
            description: "End-to-end correlation identifier for tracing.",
          },
          {
            name: "policySnapshot",
            type: "string",
            required: false,
            description: "Reference to the policy version active at execution time.",
          },
          {
            name: "executedAt",
            type: "ISO8601",
            required: true,
            description: "Timestamp when execution began.",
          },
        ],
        compatibility: "backward",
        createdAt: "2026-07-15T00:00:00Z",
        changeSummary:
          "Added correlation ID and policy snapshot for audit traceability.",
      },
    ],
  },
};

function compareSemanticVersion(a: string, b: string): number {
  const parse = (v: string) => v.split(".").map((n) => parseInt(n, 10));
  const av = parse(a);
  const bv = parse(b);
  for (let i = 0; i < 3; i++) {
    const diff = (av[i] ?? 0) - (bv[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function buildSampleJson(schemaName: string, fields: SchemaField[]): string {
  const obj: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.type === "string") {
      obj[field.name] = field.required
        ? `sample-${field.name}`
        : `sample-${field.name}`;
    } else if (field.type === "email") {
      obj[field.name] = field.required
        ? `sample.${field.name}@example.com`
        : `sample.${field.name}@example.com`;
    } else if (field.type === "number") {
      obj[field.name] = field.required ? 0.87 : 0.87;
    } else if (field.type === "ISO8601") {
      obj[field.name] = "2026-12-01T00:00:00Z";
    } else if (field.type === "enum") {
      obj[field.name] = "sample_value";
    } else if (field.type === "string[]") {
      obj[field.name] = ["sample-item-1", "sample-item-2"];
    } else {
      obj[field.name] = "sample";
    }
  }
  return JSON.stringify({ _schema: schemaName, ...obj }, null, 2);
}

export function listSchemas(options?: {
  query?: string;
  domain?: string;
}): SchemaSummary[] {
  const query = (options?.query ?? "").trim().toLowerCase();
  const domain = (options?.domain ?? "").trim();

  const results: SchemaSummary[] = [];
  for (const key of Object.keys(schemas).sort()) {
    const s = schemas[key];
    if (domain && s.domain !== domain) continue;
    if (query) {
      const inMeta =
        s.name.toLowerCase().includes(query) ||
        s.description.toLowerCase().includes(query) ||
        s.schemaId.toLowerCase().includes(query);
      const inFields = s.versions.some((v) =>
        v.fields.some(
          (f) =>
            f.name.toLowerCase().includes(query) ||
            f.description.toLowerCase().includes(query)
        )
      );
      if (!inMeta && !inFields) continue;
    }

    const latest = [...s.versions].sort((a, b) =>
      compareSemanticVersion(b.version, a.version)
    )[0];

    results.push({
      schemaId: s.schemaId,
      name: s.name,
      description: s.description,
      domain: s.domain,
      owner: s.owner,
      latestVersion: latest.version,
      versionCount: s.versions.length,
      evidence: "sample_registry",
      observed: false,
    });
  }
  return results;
}

export function getSchemaVersions(
  schemaId: string
): SchemaVersionDetail[] | null {
  const s = schemas[schemaId];
  if (!s) return null;

  const sorted = [...s.versions].sort((a, b) =>
    compareSemanticVersion(b.version, a.version)
  );

  return sorted.map((v) => ({
    ...v,
    schemaId: s.schemaId,
    name: s.name,
    sampleJson: buildSampleJson(s.name, v.fields),
  }));
}
