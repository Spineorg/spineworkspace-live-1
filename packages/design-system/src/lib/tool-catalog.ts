export interface ToolSelection {
  ai: string[];
  messaging: string[];
  payments: string[];
  data: string[];
  platform: string[];
}

export const TOOL_CATALOG: Record<string, any[]> = {
  ai: [],
  messaging: [],
  payments: [],
  data: [],
  platform: [],
};

export function getSelectedTools(): ToolSelection | null {
  return null;
}

export function persistSelectedTools(_selection: ToolSelection): void {
  // No-op stub
}
