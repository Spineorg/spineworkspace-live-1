// packages/spine-schema/src/field-semantics.ts

import type { RootConcept } from "./entities.js";
import type { WorkbenchId } from "./workbenches.js";

export type StorageType = "text" | "number" | "boolean" | "date" | "json" | "uuid" | "enum";

export type ControlType =
  | "text"
  | "textarea"
  | "number"
  | "boolean"
  | "date"
  | "select"
  | "multiselect"
  | "autocomplete"
  | "currency"
  | "percent"
  | "email"
  | "phone";

export type DataClassification = "public" | "private" | "tenant" | "sensitive";
export type EmbeddingScope = DataClassification;

export interface StorageSemantics {
  type: StorageType;
  column?: string;
  nullable?: boolean;
  default?: unknown;
}

export interface ValidationSemantics {
  required?: boolean;
  min?: number;
  max?: number;
  pattern?: string;
  enumValues?: string[];
}

export interface UiSemantics {
  label: string;
  placeholder?: string;
  helpText?: string;
  control: ControlType;
  required?: boolean;
  section?: string;
  order?: number;
}

export interface SearchSemantics {
  indexed?: boolean;
  fulltext?: boolean;
  filterable?: boolean;
  sortable?: boolean;
}

export interface EmbeddingSemantics {
  include: boolean;
  scope: EmbeddingScope;
  model?: string;
  update?: "on_write" | "on_read" | "scheduled";
}

export interface PermissionRule {
  read?: string[];
  write?: string[];
  admin?: string[];
}

export interface WorkbenchFieldVisibility {
  visible: boolean;
  section?: string;
  order?: number;
  readOnly?: boolean;
}

export interface CapabilityBinding {
  requires?: string[];
  provides?: string[];
}

export interface FieldSemantics {
  id: string;
  type: string;
  storage: StorageSemantics;
  validation?: ValidationSemantics;
  ui: UiSemantics;
  search?: SearchSemantics;
  embedding?: EmbeddingSemantics;
  permissions?: PermissionRule;
  workbenches?: Partial<Record<WorkbenchId, WorkbenchFieldVisibility>>;
  capabilities?: CapabilityBinding;
  events?: string[];
}

export interface FieldDefinition {
  id: string;
  entity_type: RootConcept;
  field: FieldSemantics;
}
