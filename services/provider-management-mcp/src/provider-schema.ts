export interface ProviderSchemaField {
  name: string;
  spineType: string;
  providerType: string;
  required: boolean;
}

export interface ProviderSchema {
  entity: string;
  fields: ProviderSchemaField[];
}
