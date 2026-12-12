/**
 * Provider Connector Factory — runtime instantiation boundary.
 *
 * The SYNC_REGISTRY in sync-adapters.ts knows how to normalize provider
 * records; this factory knows how to construct the concrete adapter classes
 * those sync functions call. Loaders resolve a tenant's connection binding
 * (access token + connection metadata) and instantiate the registered
 * adapter here — never a silent credential-less stub.
 *
 * Fail-closed rule: a registered provider whose binding lacks required
 * material throws ConnectorBindingError naming the missing fields. An
 * unregistered provider returns null so the caller can fall back to its
 * own method-surface path (github, google-*) or report the provider as
 * unsupported.
 */

import { BaseConnector } from "@spineworkspace/connector-contracts";
import { HubSpotConnector } from "./crm/hubspot";
import { SalesforceConnector } from "./crm/salesforce";
import { PipedriveConnector } from "./crm/pipedrive";
import { ZohoCRMConnector } from "./crm/zoho-crm";
import { FreshsalesConnector } from "./crm/freshsales";
import { CloseConnector } from "./crm/close";
import { ZendeskConnector } from "./support/zendesk";
import { FreshdeskConnector } from "./support/freshdesk";
import { FreshworksConnector } from "./support/freshworks";
import { FrontConnector } from "./support/front";
import { HelpScoutConnector } from "./support/helpscout";
import { KustomerConnector } from "./support/kustomer";
import { WhatsAppBusinessConnector } from "./support/whatsapp-business";
import { IntercomConnector } from "./communication/intercom";
import { routeThroughTransport, type ProviderTransport } from "./provider-transport";

export interface ProviderBinding {
  /** Bearer/OAuth token resolved from the connection store (Nango or legacy). */
  accessToken?: string | null;
  /** Provider-specific connection metadata (instance_url, subdomain, …). */
  metadata?: Record<string, unknown>;
  /**
   * A managed broker that holds the credential and executes each request. With
   * a transport the adapter needs no token: credential fields are satisfied by
   * the broker, while non-credential metadata (instance URL, subdomain) is still
   * required to build provider URLs.
   */
  transport?: ProviderTransport;
}

export class ConnectorBindingError extends Error {
  constructor(
    public readonly provider: string,
    public readonly missing: string[]
  ) {
    super(
      `Connector '${provider}' cannot be constructed — missing binding: ${missing.join(", ")}`
    );
    this.name = "ConnectorBindingError";
  }
}

/** Canonical catalog class for each registered provider. */
export const PROVIDER_CLASS: Record<string, "crm" | "support"> = {
  hubspot: "crm",
  salesforce: "crm",
  pipedrive: "crm",
  "zoho-crm": "crm",
  freshsales: "crm",
  close: "crm",
  zendesk: "support",
  freshdesk: "support",
  freshworks: "support",
  front: "support",
  helpscout: "support",
  kustomer: "support",
  "whatsapp-business": "support",
  intercom: "support",
};

type Builder = (b: ProviderBinding) => BaseConnector;

function meta(b: ProviderBinding, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = b.metadata?.[k];
    if (typeof v === "string" && v.length > 0) return v;
  }
  return undefined;
}

/** Resolve a credential from metadata first, then the OAuth token. */
function credential(b: ProviderBinding, keys: string[]): string | undefined {
  return meta(b, keys) ?? (b.accessToken || undefined);
}

/** Fields that only make up a credential. A broker transport supplies the credential itself. */
const TRANSPORT_SUPPLIED = new Set([
  "access_token",
  "api_token",
  "api_key",
  "email",
  "client_id",
  "client_secret",
]);

function requireFields(b: ProviderBinding, provider: string, required: string[]): void {
  const missing = required.filter((k) => {
    if (b.transport && TRANSPORT_SUPPLIED.has(k)) return false;
    if (k === "access_token") return !b.accessToken;
    // Credential-shaped fields are satisfied by metadata credential,
    // an alias metadata credential, OR the OAuth access token —
    // matching what the adapters' credential() fallback accepts.
    const aliases = CREDENTIAL_ALIAS[k];
    if (aliases) {
      return !credential(b, [k, ...aliases]);
    }
    return !meta(b, [k]);
  });
  if (missing.length > 0) throw new ConnectorBindingError(provider, missing);
}

/**
 * Providers that accept EITHER the OAuth token OR a metadata credential.
 * Both absent → ConnectorBindingError before any HTTP request is possible.
 */
function requireAnyCredential(
  b: ProviderBinding,
  provider: string,
  alternates: string[]
): void {
  if (b.accessToken || b.transport) return;
  if (alternates.some((k) => meta(b, [k]))) return;
  throw new ConnectorBindingError(provider, [`access_token OR ${alternates.join(" OR ")}`]);
}

// Metadata keys that may satisfy a credential-shaped requirement.
const CREDENTIAL_ALIAS: Record<string, string[]> = {
  api_token: ["api_token", "api_key"],
  api_key: ["api_key", "api_token"],
};

const FACTORY: Record<string, Builder> = {
  // ── CRM class ────────────────────────────────────────────────────────────
  hubspot: (b) => {
    requireFields(b, "hubspot", ["access_token"]);
    return new HubSpotConnector({ accessToken: b.accessToken! });
  },
  salesforce: (b) => {
    // instance_url is required — the adapter's placeholder default would
    // silently target a nonexistent org.
    requireFields(b, "salesforce", ["access_token", "instance_url"]);
    return new SalesforceConnector({
      accessToken: b.accessToken!,
      instanceUrl: meta(b, ["instance_url", "instanceUrl"])!,
      organizationId: meta(b, ["organization_id", "org_id"]),
    });
  },
  pipedrive: (b) => {
    requireAnyCredential(b, "pipedrive", ["api_token"]);
    return new PipedriveConnector({
      accessToken: b.accessToken ?? undefined,
      apiToken: meta(b, ["api_token"]),
      companyDomain: meta(b, ["company_domain", "domain"]),
    });
  },
  "zoho-crm": (b) => {
    requireFields(b, "zoho-crm", ["access_token"]);
    return new ZohoCRMConnector({
      accessToken: b.accessToken!,
      apiDomain: meta(b, ["api_domain"]),
    });
  },
  freshsales: (b) => {
    requireAnyCredential(b, "freshsales", ["api_key"]);
    return new FreshsalesConnector({
      accessToken: b.accessToken ?? undefined,
      apiKey: meta(b, ["api_key"]),
      domain: meta(b, ["domain"]),
    });
  },
  close: (b) => {
    requireAnyCredential(b, "close", ["api_key"]);
    return new CloseConnector({
      accessToken: b.accessToken ?? undefined,
      apiKey: meta(b, ["api_key"]),
    });
  },

  // ── Support class ────────────────────────────────────────────────────────
  zendesk: (b) => {
    requireFields(b, "zendesk", ["subdomain", "email", "api_token"]);
    return new ZendeskConnector({
      subdomain: meta(b, ["subdomain"])!,
      email: meta(b, ["email"])!,
      apiToken: credential(b, ["api_token", "api_key"])!,
    });
  },
  freshdesk: (b) => {
    requireFields(b, "freshdesk", ["domain", "api_key"]);
    return new FreshdeskConnector({
      domain: meta(b, ["domain"])!,
      apiKey: credential(b, ["api_key", "api_token"])!,
    });
  },
  freshworks: (b) => {
    requireFields(b, "freshworks", ["domain", "api_key"]);
    return new FreshworksConnector({
      domain: meta(b, ["domain"])!,
      apiKey: credential(b, ["api_key", "api_token"])!,
      product: (meta(b, ["product"]) as "freshdesk" | "freshsales" | "freshservice") ?? "freshdesk",
    });
  },
  front: (b) => {
    requireFields(b, "front", ["access_token"]);
    return new FrontConnector({ accessToken: b.accessToken! });
  },
  helpscout: (b) => {
    requireFields(b, "helpscout", ["client_id", "client_secret"]);
    return new HelpScoutConnector({
      clientId: meta(b, ["client_id"])!,
      clientSecret: meta(b, ["client_secret"])!,
      accessToken: b.accessToken ?? undefined,
      refreshToken: meta(b, ["refresh_token"]),
    });
  },
  kustomer: (b) => {
    requireFields(b, "kustomer", ["access_token"]);
    return new KustomerConnector({ accessToken: b.accessToken! });
  },
  "whatsapp-business": (b) => {
    requireFields(b, "whatsapp-business", ["access_token", "phone_number_id"]);
    return new WhatsAppBusinessConnector({
      accessToken: b.accessToken!,
      phoneNumberId: meta(b, ["phone_number_id"])!,
      businessAccountId: meta(b, ["business_account_id"]),
    });
  },
  intercom: (b) => {
    requireFields(b, "intercom", ["access_token"]);
    return new IntercomConnector({ accessToken: b.accessToken! });
  },
};

/** Whether a concrete adapter class is registered for this provider. */
export function hasProviderAdapter(provider: string): boolean {
  return provider.toLowerCase() in FACTORY;
}

/**
 * Instantiate the registered adapter for a provider from its runtime
 * binding. Returns null for providers outside the factory catalog (callers
 * keep their own method surfaces). Throws ConnectorBindingError — never a
 * silent stub — when a registered provider's binding is incomplete.
 */
export function createProviderConnector(
  provider: string,
  binding: ProviderBinding
): BaseConnector | null {
  const build = FACTORY[provider.toLowerCase()];
  if (!build) return null;
  const connector = build(binding);
  if (binding.transport) {
    try {
      routeThroughTransport(connector, binding.transport);
    } catch {
      throw new ConnectorBindingError(provider, ["transport-capable client"]);
    }
  }
  return connector;
}
