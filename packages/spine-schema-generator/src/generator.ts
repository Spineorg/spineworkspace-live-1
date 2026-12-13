/**
 * Spine Schema Generator.
 *
 * Provider-driven artifact generator for the Adaptive Spine.
 *
 * Given provider registrations, it produces:
 * - canonical Spine entity types
 * - D1 migration fragments
 * - validation/registry metadata for MCP Pool capability contracts
 *
 * This separates SpineWorkspace from a generic ETL tool:
 * providers declare schema shape up front, and the Spine/materializers
 * are derived from that contract instead of being bolted on afterwards.
 */

import type {
  Provider,
  ProviderEntitySchema,
  ProviderRegistration,
  ProviderCapability,
} from "@spineworkspace/provider-base";

export interface GeneratedEntityFile {
  fileName: string;
  content: string;
}

export interface GeneratedMigration {
  fileName: string;
  sql: string;
}

export interface SchemaGenerationResult {
  entities: GeneratedEntityFile[];
  migrations: GeneratedMigration[];
  capabilities: ProviderCapability[];
  registry: {
    providers: string[];
    entities: string[];
    totalFields: number;
  };
}

export class SpineSchemaGenerator {
  async generate(registrations: ProviderRegistration[]): Promise<SchemaGenerationResult> {
    const entities: GeneratedEntityFile[] = [];
    const migrations: GeneratedMigration[] = [];
    const capabilities: ProviderCapability[] = [];
    const providers: string[] = [];
    const entityNames = new Set<string>();
    let totalFields = 0;

    for (const { provider } of registrations) {
      providers.push(provider.id);
      capabilities.push(...provider.capabilities);

      const normalizedId = provider.id.toLowerCase().replace(/[^a-z0-9]+/g, "_");

      for (const schema of this.loadSchemas(provider)) {
        const entityKey = `${normalizedId}__${schema.entity}`.toLowerCase();
        entities.push({
          fileName: `entities/${entityKey}.ts`,
          content: this.renderEntity(schema, provider.id),
        });

        migrations.push({
          fileName: `migrations/0000_${provider.version.replace(/\./g, "_")}_${entityKey}.sql`,
          sql: this.renderMigration(schema, entityKey),
        });

        totalFields += schema.fields.length;
        entityNames.add(entityKey);
      }
    }

    return {
      entities,
      migrations,
      capabilities,
      registry: {
        providers,
        entities: Array.from(entityNames),
        totalFields,
      },
    };
  }

  private loadSchemas(provider: Provider): ProviderEntitySchema[] {
    const capabilities = provider.capabilities as unknown as Array<{
      schema?: ProviderEntitySchema[];
    }>;

    const explicit: ProviderEntitySchema[] = [];
    for (const capability of capabilities || []) {
      if (capability.schema) {
        explicit.push(...capability.schema);
      }
    }

    return explicit.length > 0 ? explicit : [];
  }

  private renderEntity(schema: ProviderEntitySchema, providerId: string): string {
    const fields = schema.fields.map((field) => `  ${field.name}: ${field.spineType};`).join("\n");

    return `/** Auto-generated from provider ${providerId}. */\nexport interface ${this.pascalCase(schema.entity)}Entity {\n${fields}\n}\n`;
  }

  private renderMigration(schema: ProviderEntitySchema, tableName: string): string {
    const columns = schema.fields
      .map((field) => {
        const notNull = field.required ? " NOT NULL" : "";
        const unique = field.unique ? " UNIQUE" : "";
        return `    ${field.name} ${this.mapSqlType(field.spineType)}${notNull}${unique}`;
      })
      .join(",\n");

    const pk = schema.primaryKey?.length
      ? `,\n    PRIMARY KEY (${schema.primaryKey.join(", ")})`
      : "";

    return `-- Auto-generated migration for ${tableName}\nCREATE TABLE IF NOT EXISTS ${tableName} (\n${columns}${pk}\n);\n`;
  }

  private mapSqlType(spineType: ProviderEntitySchema["fields"][number]["spineType"]): string {
    switch (spineType) {
      case "text":
        return "TEXT";
      case "integer":
        return "INTEGER";
      case "real":
        return "REAL";
      case "blob":
        return "BLOB";
      case "timestamp":
        return "TEXT";
      case "json":
        return "JSON";
      default:
        return "TEXT";
    }
  }

  private pascalCase(value: string): string {
    return value
      .replace(/[^a-zA-Z0-9]+/g, " ")
      .split(" ")
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
      .join("");
  }
}
