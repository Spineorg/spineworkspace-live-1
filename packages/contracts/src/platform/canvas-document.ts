/**
 * Canvas Document Contract — Coda / Superhuman Docs-inspired Architecture
 *
 * Defines the document-first, block-based collaborative workspace model for Spine Canvas.
 * Unifies interactive documents, live Spine Fabric projections, dynamic views,
 * and Twin AI collaboration under governed business context.
 */

export type CanvasViewMode = "document" | "database" | "graph";

export type CanvasCollaborationMode = "human" | "twin" | "collaborative";

export type CanvasBlockType =
  | "paragraph"
  | "heading"
  | "table"
  | "kpi_strip"
  | "signal_stream"
  | "action_button"
  | "twin_assistant"
  | "twin_work_session"
  | "document_vault"
  | "multimodal_image"
  | "callout"
  | "checklist"
  | "context_graph";

export interface CanvasDataBinding {
  resourceType: string;
  projectionId?: string;
  queryRef?: string;
  liveSync?: boolean;
  reconciledToSpine?: boolean;
}

export interface CanvasBlock {
  id: string;
  type: CanvasBlockType;
  content?: string;
  properties: Record<string, unknown>;
  dataBinding?: CanvasDataBinding;
  children?: CanvasBlock[];
}

export interface CanvasDocument {
  documentId: string;
  workspaceId: string;
  tenantId: string;
  title: string;
  icon?: string;
  coverImage?: string;
  schemaVersion: number;
  blocks: CanvasBlock[];
  permissionsRef?: string;
  contextBindingRefs?: string[];
  activeMode?: CanvasViewMode;
  createdAt: string;
  updatedAt: string;
}

export interface CanvasOperation {
  type: "insert_block" | "update_block" | "delete_block" | "move_block";
  blockId: string;
  targetIndex?: number;
  payload?: Partial<CanvasBlock>;
}

export interface CanvasEditProposal {
  proposalId: string;
  documentId: string;
  baseVersion: number;
  operations: CanvasOperation[];
  evidenceRefs: string[];
  generatedBy: {
    type: "agent" | "human";
    actorId: string;
  };
  approvalPolicyRef?: string;
  status: "draft" | "approved" | "applied" | "rejected";
}
