"use client";

import { createContext, useContext, ReactNode } from "react";
import type { WorkspaceContext, BootstrapFlow } from "./types";

interface PlatformContextValue {
  workspace: WorkspaceContext | null;
  bootstrap: BootstrapFlow;
  isReady: boolean;
  error?: string;
  initialize: () => Promise<void>;
  refresh: () => Promise<void>;
}

const PlatformContext = createContext<PlatformContextValue | undefined>(undefined);

export function usePlatform(): PlatformContextValue {
  const context = useContext(PlatformContext);
  if (!context) {
    throw new Error("usePlatform must be used within PlatformProvider");
  }
  return context;
}

export function useWorkspace(): WorkspaceContext {
  const { workspace } = usePlatform();
  if (!workspace) {
    throw new Error("useWorkspace: Workspace not initialized");
  }
  return workspace;
}

export { PlatformContext };
export type { PlatformContextValue };
