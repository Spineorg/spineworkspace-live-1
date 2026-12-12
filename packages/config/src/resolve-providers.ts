import { getConfigPath, getConfigString } from "./config-path.ts";
import type { PlatformConfigDocument } from "./platform-config.ts";
import {
  isSecurePropertyPointer,
  resolveSecurePropertyBinding,
  secretsAccessPrefix,
  secretsBootstrapKeyEnv,
} from "./secure-properties.ts";

type SecretEntry = { id?: string; secretRef?: string };
type ConnectorEntry = { id?: string; adapter?: string };

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function secretEntries(cfg: PlatformConfigDocument): SecretEntry[] {
  const entries = getConfigPath(cfg, "secrets.entries");
  return Array.isArray(entries) ? (entries as SecretEntry[]) : [];
}

/** Resolve `env.logical_name` → process env / vault secret name from environmental_variables. */
export function resolveEnvLogicalName(cfg: PlatformConfigDocument, logical: string): string | undefined {
  return getConfigString(cfg, `environmental_variables.${logical}`);
}

/** Resolve `secure::`, `secrets.<id>`, `env.*`, or vault key name — never a secret value. */
export function resolveSecretPointer(cfg: PlatformConfigDocument, pointer: string): string | undefined {
  const trimmed = pointer.trim();
  if (isSecurePropertyPointer(trimmed)) {
    const binding = resolveSecurePropertyBinding(cfg, trimmed);
    if (!binding) return undefined;
    return resolveSecretPointer(cfg, binding);
  }
  if (trimmed.startsWith("secrets.")) {
    const id = trimmed.slice("secrets.".length);
    const entry = secretEntries(cfg).find((e) => e.id === id);
    if (!entry?.secretRef) return undefined;
    return resolveSecretPointer(cfg, entry.secretRef);
  }
  if (trimmed.startsWith("env.")) {
    return resolveEnvLogicalName(cfg, trimmed.slice(4));
  }
  if (trimmed.length > 0) return trimmed;
  return undefined;
}

/** Resolve `${ENV_VAR}` or literal project id from YAML. The cfg argument is kept for call-site symmetry. */
export function resolveConfigValue(_cfg: PlatformConfigDocument, value: string | undefined): string | undefined {
  if (!value?.trim()) return undefined;
  const v = value.trim();
  const m = v.match(/^\$\{([A-Z][A-Z0-9_]*)\}$/);
  if (m) {
    const fromProcess = process.env[m[1]]?.trim();
    return fromProcess && fromProcess.length > 0 ? fromProcess : undefined;
  }
  return v;
}

class AuthProviderView {
  constructor(private readonly cfg: PlatformConfigDocument) {}

  get adapter(): string | undefined {
    return getConfigString(this.cfg, "infra_tool_wiring.identity.adapter");
  }

  get baseUrl(): string | undefined {
    return (
      getConfigString(this.cfg, "infra_tool_wiring.identity.baseUrl") ??
      getConfigString(this.cfg, "identity.descope.baseUrl") ??
      "https://api.descope.com"
    );
  }

  get hostTenant(): string | undefined {
    const value = getConfigString(this.cfg, "identity.descope.hostTenant")?.trim();
    if (!value) return undefined;
    // Customer Zero / demo slugs are tenants, not host-key defaults.
    if (
      value === "iw-customer-zero" ||
      value === "tenant-demo" ||
      value === "tenant_demo" ||
      value === "tenant-a"
    ) {
      return undefined;
    }
    return value;
  }

  get projectId(): string {
    const wired = resolveConfigValue(this.cfg, getConfigString(this.cfg, "infra_tool_wiring.identity.projectId"));
    if (wired) return wired;
    const legacy = getConfigString(this.cfg, "identity.descope.projectId");
    if (legacy) return legacy;
    throw new Error("auth provider projectId missing — set infra_tool_wiring.identity.projectId in environment YAML");
  }

  /** Resolved vault/process secret **name** for identity management key (after `secure::` chain). */
  get managementKeyVaultSecretName(): string {
    const wired = getConfigString(this.cfg, "infra_tool_wiring.identity.managementKey");
    if (wired) {
      const resolved = resolveSecretPointer(this.cfg, wired);
      if (resolved) return resolved;
    }
    const legacy = getConfigString(this.cfg, "identity.descope.managementKey.secretRef");
    if (legacy) return legacy;
    throw new Error("identity management key secret missing — set infra_tool_wiring.identity.managementKey in config");
  }

  get projectIdEnvName(): string | undefined {
    return resolveEnvLogicalName(this.cfg, "auth_provider_project_id");
  }

  get managementKeyEnvName(): string | undefined {
    return resolveEnvLogicalName(this.cfg, "auth_provider_management_key");
  }
}

class VaultView {
  constructor(private readonly cfg: PlatformConfigDocument) {}

  get adapter(): string | undefined {
    return getConfigString(this.cfg, "infra_tool_wiring.vault.adapter");
  }

  get site(): string | undefined {
    return getConfigString(this.cfg, "infra_tool_wiring.vault.site");
  }

  /** Infisical environment overlay (`prod` | `test` | …). Lane YAML owns this. */
  get projectEnv(): string | undefined {
    return getConfigString(this.cfg, "infra_tool_wiring.vault.project_env");
  }

  /** Secure-properties access prefix (Mule `secure::` module). */
  get accessPrefix(): string | undefined {
    return secretsAccessPrefix(this.cfg);
  }

  /** Process env name for deploy-time secure-properties bootstrap key. */
  get bootstrapKeyEnv(): string | undefined {
    return secretsBootstrapKeyEnv(this.cfg);
  }
}

class RelationalView {
  constructor(private readonly cfg: PlatformConfigDocument) {}

  get adapter(): string | undefined {
    return getConfigString(this.cfg, "infra_tool_wiring.relational.adapter");
  }

  get branch(): string | undefined {
    return getConfigString(this.cfg, "infra_tool_wiring.relational.branch");
  }

  /** Vault/process secret **name** for the Neon connection (`secrets.database` → `DATABASE_URL`). */
  get connectionSecretName(): string | undefined {
    const pointer = getConfigString(this.cfg, "infra_tool_wiring.relational.connection");
    return pointer ? resolveSecretPointer(this.cfg, pointer) : undefined;
  }
}

/** Cloudflare-native runtime primitive — binding name only, not a swappable provider adapter. */
class RuntimeBindingView {
  constructor(
    private readonly cfg: PlatformConfigDocument,
    private readonly slot: "cache" | "blob" | "queue",
  ) {}

  get binding(): string | undefined {
    return getConfigString(this.cfg, `infra_tool_wiring.${this.slot}.binding`);
  }
}

class InfraView {
  constructor(private readonly cfg: PlatformConfigDocument) {}

  get identity(): AuthProviderView {
    return new AuthProviderView(this.cfg);
  }

  get vault(): VaultView {
    return new VaultView(this.cfg);
  }

  get relational(): RelationalView {
    return new RelationalView(this.cfg);
  }

  get cache(): RuntimeBindingView {
    return new RuntimeBindingView(this.cfg, "cache");
  }

  get blob(): RuntimeBindingView {
    return new RuntimeBindingView(this.cfg, "blob");
  }

  get queue(): RuntimeBindingView {
    return new RuntimeBindingView(this.cfg, "queue");
  }

  /** @deprecated use `relational.adapter` */
  get relationalAdapter(): string | undefined {
    return this.relational.adapter;
  }

  /** @deprecated use `cache.binding` */
  cacheBinding(): string | undefined {
    return this.cache.binding;
  }

  /** @deprecated use `blob.binding` */
  blobBinding(): string | undefined {
    return this.blob.binding;
  }

  /** @deprecated use `queue.binding` */
  queueBinding(): string | undefined {
    return this.queue.binding;
  }
}

class ConnectorView {
  constructor(
    private readonly cfg: PlatformConfigDocument,
    private readonly id: string,
  ) {}

  get adapter(): string | undefined {
    const connectors = getConfigPath(this.cfg, "connectors");
    if (!Array.isArray(connectors)) return undefined;
    const row = (connectors as ConnectorEntry[]).find((c) => c.id === this.id);
    return row?.adapter;
  }
}

class ModelView {
  constructor(
    private readonly cfg: PlatformConfigDocument,
    private readonly alias: string,
  ) {}

  get provider(): string | undefined {
    return getConfigString(this.cfg, `models.aliases.${this.alias}.provider`);
  }

  get model(): string | undefined {
    return getConfigString(this.cfg, `models.aliases.${this.alias}.model`);
  }
}

class WorkerView {
  constructor(
    private readonly cfg: PlatformConfigDocument,
    private readonly id: string,
  ) {}

  private workerRow(): Record<string, unknown> | null {
    const workers = asRecord(getConfigPath(this.cfg, "workers"));
    const raw = workers?.[this.id];
    if (typeof raw === "string") {
      return { deployment: raw };
    }
    return asRecord(raw);
  }

  /** Wrangler / service binding name (firm runtime contract). */
  get binding(): string | undefined {
    return readString(this.workerRow(), "binding");
  }

  /** Compiled deployment target (config-driven, not hardcoded in orchestration). */
  get deployment(): string | undefined {
    const row = this.workerRow();
    const d = readString(row, "deployment");
    return d && d !== "null" ? d : undefined;
  }
}

function readString(obj: Record<string, unknown> | null | undefined, key: string): string | undefined {
  const v = obj?.[key];
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
}

export type ProviderResolver = {
  infra: InfraView;
  connector: (id: string) => ConnectorView;
  model: (alias?: string) => ModelView;
  worker: (id: string) => WorkerView;
  /** @deprecated use `infra.identity` */
  authProvider: AuthProviderView;
  /** @deprecated use `infra.vault` */
  vault: VaultView;
};

function defaultModelAlias(cfg: PlatformConfigDocument): string {
  return getConfigString(cfg, "models.default") ?? "fast";
}

/** Read infra slots from merged effective config — adapter ids are YAML values, not code imports. */
export function resolve(cfg: PlatformConfigDocument): ProviderResolver {
  const infra = new InfraView(cfg);
  return {
    infra,
    connector: (id: string) => new ConnectorView(cfg, id),
    model: (alias?: string) => new ModelView(cfg, alias ?? defaultModelAlias(cfg)),
    worker: (id: string) => new WorkerView(cfg, id),
    authProvider: infra.identity,
    vault: infra.vault,
  };
}
