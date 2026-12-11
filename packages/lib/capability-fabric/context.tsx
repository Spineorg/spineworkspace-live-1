/**
 * Capability Context Provider
 *
 * Provides capability engine, registry, and utilities to the entire app.
 */

"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import type {
  CapabilityContext as CapabilityContextType,
  CapabilityInput,
  CapabilityOutput,
} from "./types";
import { CapabilityRegistry } from "./registry";
import { CapabilityEngine } from "./engine";

interface CapabilityProviderContextType {
  registry: CapabilityRegistry;
  engine: CapabilityEngine;
  execute: (capabilityId: string, input: CapabilityInput) => Promise<CapabilityOutput>;
  detect: (context: CapabilityContextType) => any;
  isLoading: boolean;
  error: string | null;
}

const CapabilityContext = createContext<CapabilityProviderContextType | undefined>(undefined);

export interface CapabilityProviderProps {
  children: React.ReactNode;
  initialRegistry?: CapabilityRegistry;
}

export function CapabilityProvider({ children, initialRegistry }: CapabilityProviderProps) {
  const [registry] = useState(() => initialRegistry || new CapabilityRegistry());
  const [engine] = useState(() => new CapabilityEngine(registry));
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const execute = async (
    capabilityId: string,
    input: CapabilityInput
  ): Promise<CapabilityOutput> => {
    setIsLoading(true);
    setError(null);

    try {
      const result = await engine.execute(capabilityId, input);
      if (!result.success) {
        setError(result.error || "Execution failed");
      }
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      setError(message);
      return { success: false, error: message };
    } finally {
      setIsLoading(false);
    }
  };

  const detect = (context: CapabilityContextType) => {
    return engine.detect(context);
  };

  const value: CapabilityProviderContextType = {
    registry,
    engine,
    execute,
    detect,
    isLoading,
    error,
  };

  return <CapabilityContext.Provider value={value}>{children}</CapabilityContext.Provider>;
}

/**
 * Hook to use capability provider
 */
export function useCapabilities() {
  const context = useContext(CapabilityContext);
  if (!context) {
    throw new Error("useCapabilities must be used within CapabilityProvider");
  }
  return context;
}

/**
 * Hook to execute a capability
 */
export function useExecuteCapability(capabilityId: string) {
  const { execute, isLoading, error } = useCapabilities();

  const run = async (input: CapabilityInput) => {
    return execute(capabilityId, input);
  };

  return { run, isLoading, error };
}
