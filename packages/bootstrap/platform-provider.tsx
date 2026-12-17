"use client";

import { useState, useEffect, ReactNode } from "react";
import { PlatformContext } from "./platform-context";
import type { WorkspaceContext, BootstrapFlow } from "./types";

interface PlatformProviderProps {
  children: ReactNode;
}

export function PlatformProvider({ children }: PlatformProviderProps) {
  const [workspace, setWorkspace] = useState<WorkspaceContext | null>(null);
  const [bootstrap, setBootstrap] = useState<BootstrapFlow>({
    stage: "idle",
    progress: 0,
  });
  const [error, setError] = useState<string>();

  const initialize = async () => {
    try {
      setBootstrap({ stage: "authenticating", progress: 10 });

      // Step 1: Resolve identity (already done by Stack Auth middleware)
      setBootstrap({ stage: "resolving-org", progress: 25 });
      const user = await resolveUser();

      // Step 2: Resolve organization
      setBootstrap({ stage: "resolving-org", progress: 40, message: "Loading organization..." });
      const org = await resolveOrganization(user.id);

      // Step 3: Resolve role and permissions
      setBootstrap({ stage: "resolving-role", progress: 55, message: "Resolving permissions..." });
      const roleData = await resolveUserRole(user.id, org.id);

      // Step 4: Load connected apps
      setBootstrap({
        stage: "loading-apps",
        progress: 70,
        message: "Loading connected applications...",
      });
      const apps = await loadConnectedApps(org.id);

      // Step 5: Hydrate Entity360
      setBootstrap({
        stage: "hydrating-entity",
        progress: 85,
        message: "Syncing workspace data...",
      });
      await hydrateEntity360(user.id, org.id);

      // Step 6: Ready
      setBootstrap({ stage: "ready", progress: 100 });
      setWorkspace({
        user,
        organization: org,
        team: roleData.team,
        role: roleData.role,
        permissions: roleData.permissions,
        connectedApps: apps,
        entity360Loaded: true,
        isInitializing: false,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to initialize platform";
      setBootstrap({ stage: "error", progress: 0, error: message });
      setError(message);
    }
  };

  const refresh = async () => {
    setWorkspace(null);
    setBootstrap({ stage: "idle", progress: 0 });
    await initialize();
  };

  useEffect(() => {
    initialize();
  }, []);

  return (
    <PlatformContext.Provider
      value={{
        workspace,
        bootstrap,
        isReady: bootstrap.stage === "ready",
        error,
        initialize,
        refresh,
      }}
    >
      {children}
    </PlatformContext.Provider>
  );
}

// Minimal gateway SDK methods
async function resolveUser() {
  const res = await fetch("/api/gateway/user", { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to resolve user");
  return res.json();
}

async function resolveOrganization(userId: string) {
  const res = await fetch(`/api/gateway/organization?userId=${userId}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to resolve organization");
  return res.json();
}

async function resolveUserRole(userId: string, orgId: string) {
  const res = await fetch(`/api/gateway/user-role?userId=${userId}&orgId=${orgId}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to resolve role");
  return res.json();
}

async function loadConnectedApps(orgId: string) {
  const res = await fetch(`/api/gateway/connected-apps?orgId=${orgId}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load connected apps");
  return res.json();
}

async function hydrateEntity360(userId: string, orgId: string) {
  const res = await fetch(`/api/gateway/entity360?userId=${userId}&orgId=${orgId}`, {
    method: "POST",
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to hydrate entity360");
  return res.json();
}
