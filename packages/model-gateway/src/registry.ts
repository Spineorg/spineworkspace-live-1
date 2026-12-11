/**
 * Model Registry — Manages provider and model registrations
 */

import type { ModelProviderConfig, ModelEntry, ModelRegistry, ModelCapability } from "./types";

export class ModelRegistryImpl implements ModelRegistry {
  providers = new Map<string, ModelProviderConfig>();
  models = new Map<string, ModelEntry>();

  // ─── Provider Management ────────────────────────────────────────────────

  registerProvider(config: ModelProviderConfig): void {
    this.providers.set(config.id, config);
  }

  unregisterProvider(providerId: string): boolean {
    // Also remove all models from this provider
    for (const [modelId, model] of this.models.entries()) {
      if (model.providerId === providerId) {
        this.models.delete(modelId);
      }
    }
    return this.providers.delete(providerId);
  }

  getProvider(providerId: string): ModelProviderConfig | undefined {
    return this.providers.get(providerId);
  }

  listProviders(): ModelProviderConfig[] {
    return Array.from(this.providers.values()).sort(
      (a, b) => (a.displayOrder || 999) - (b.displayOrder || 999)
    );
  }

  listEnabledProviders(): ModelProviderConfig[] {
    return this.listProviders().filter((p) => p.enabled);
  }

  // ─── Model Management ──────────────────────────────────────────────────

  registerModel(model: ModelEntry): void {
    const provider = this.providers.get(model.providerId);
    if (!provider) {
      throw new Error(`Provider ${model.providerId} not registered`);
    }
    this.models.set(model.id, model);
  }

  unregisterModel(modelId: string): boolean {
    return this.models.delete(modelId);
  }

  getModel(modelId: string): ModelEntry | undefined {
    return this.models.get(modelId);
  }

  listModels(): ModelEntry[] {
    return Array.from(this.models.values());
  }

  listModelsByProvider(providerId: string): ModelEntry[] {
    return Array.from(this.models.values()).filter((m) => m.providerId === providerId);
  }

  listModelsByCapability(capability: ModelCapability): ModelEntry[] {
    return Array.from(this.models.values()).filter((m) => m.capabilities.includes(capability));
  }

  // ─── Helper Methods ────────────────────────────────────────────────────

  /** Get all models with their provider info */
  getModelsWithProviders(): Array<ModelEntry & { provider: ModelProviderConfig }> {
    return Array.from(this.models.values())
      .map((model) => ({
        ...model,
        provider: this.providers.get(model.providerId)!,
      }))
      .filter((m) => m.provider);
  }

  /** Find model by provider model ID */
  findModelByProviderModelId(providerId: string, providerModelId: string): ModelEntry | undefined {
    return Array.from(this.models.values()).find(
      (m) => m.providerId === providerId && m.providerModelId === providerModelId
    );
  }

  /** Get default model (first enabled provider's first model) */
  getDefaultModel(): ModelEntry | undefined {
    const enabledProviders = this.listEnabledProviders();
    if (enabledProviders.length === 0) return undefined;

    const defaultProvider = enabledProviders[0];
    const models = this.listModelsByProvider(defaultProvider.id);
    return models[0];
  }

  /** Validate that a model exists and is available */
  validateModel(modelId: string): { valid: boolean; error?: string } {
    const model = this.models.get(modelId);
    if (!model) {
      return { valid: false, error: `Model ${modelId} not found` };
    }
    const provider = this.providers.get(model.providerId);
    if (!provider || !provider.enabled) {
      return { valid: false, error: `Provider ${model.providerId} not enabled` };
    }
    return { valid: true };
  }
}

/** Default registry instance */
export const modelRegistry = new ModelRegistryImpl();
