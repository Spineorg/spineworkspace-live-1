export interface SchemaField {
  name: string;
  spineType: string;
  providerType: string;
  required: boolean;
}

export interface ProviderSchema {
  entity: string;
  fields: SchemaField[];
}

export interface SchemaGeneratorResult {
  entities: Array<{ fileName: string; content: string }>;
  migrations: Array<{ fileName: string; sql: string }>;
  capabilities: Array<{ id: string; name: string; version: string; summary: string }>;
  registry: {
    providers: string[];
    entities: string[];
    totalFields: number;
  };
}

export interface SchemaValidator {
  validate(schema: ProviderSchema): boolean;
}

export interface SchemaDiff {
  added: string[];
  removed: string[];
  changed: Array<{ field: string; from: string; to: string }>;
}

export interface GeneratedFile {
  fileName: string;
  content: string;
}
