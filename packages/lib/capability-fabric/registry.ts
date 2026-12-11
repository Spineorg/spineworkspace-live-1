/**
 * Capability Registry
 *
 * Stores and manages all capability definitions.
 * Single source of truth for what the system can do.
 */

import type { CapabilityDefinition, CapabilityInput, CapabilityOutput } from "./types";

export class CapabilityRegistry {
  private capabilities: Map<string, CapabilityDefinition> = new Map();
  private handlers: Map<string, (input: CapabilityInput) => Promise<CapabilityOutput>> = new Map();

  /**
   * Register a capability
   */
  register(definition: CapabilityDefinition): void {
    if (this.capabilities.has(definition.id)) {
      console.warn(`[Capability] Overwriting capability: ${definition.id}`);
    }
    this.capabilities.set(definition.id, definition);
  }

  /**
   * Register a handler for a capability
   */
  registerHandler(
    capabilityId: string,
    handler: (input: CapabilityInput) => Promise<CapabilityOutput>
  ): void {
    this.handlers.set(capabilityId, handler);
  }

  /**
   * Get a capability definition
   */
  get(id: string): CapabilityDefinition | undefined {
    return this.capabilities.get(id);
  }

  /**
   * Get all capabilities
   */
  getAll(): CapabilityDefinition[] {
    return Array.from(this.capabilities.values());
  }

  /**
   * Get capabilities by category
   */
  getByCategory(category: string): CapabilityDefinition[] {
    return Array.from(this.capabilities.values()).filter((c) => c.category === category);
  }

  /**
   * Get handler for a capability
   */
  getHandler(
    capabilityId: string
  ): ((input: CapabilityInput) => Promise<CapabilityOutput>) | undefined {
    return this.handlers.get(capabilityId);
  }

  /**
   * Check if capability exists
   */
  has(id: string): boolean {
    return this.capabilities.has(id);
  }

  /**
   * Get count of registered capabilities
   */
  count(): number {
    return this.capabilities.size;
  }

  /**
   * Search capabilities
   */
  search(query: string): CapabilityDefinition[] {
    const lower = query.toLowerCase();
    return Array.from(this.capabilities.values()).filter(
      (c) =>
        c.name.toLowerCase().includes(lower) ||
        c.description.toLowerCase().includes(lower) ||
        c.id.toLowerCase().includes(lower)
    );
  }

  /**
   * Clear all capabilities
   */
  clear(): void {
    this.capabilities.clear();
    this.handlers.clear();
  }
}

// Global registry instance
export const globalRegistry = new CapabilityRegistry();
