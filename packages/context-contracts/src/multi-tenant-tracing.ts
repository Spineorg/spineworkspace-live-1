/**
 * Multi-Tenant Distributed Tracing & W3C Baggage Context Propagation.
 *
 * Implements OpenTelemetry & W3C Trace Context / Baggage standards for
 * multi-tenant SaaS environments:
 *
 * Correlation hierarchy (canonical order):
 *   1. trace_id     (W3C traceparent header: 32 hex chars)
 *   2. tenant.id    (Top-level customer / organization boundary)
 *   3. workspace.id (Sub-tenant / workspace boundary)
 *   4. user.id      (Principal / authenticated user performing the action)
 *   5. connector.id (External integration adapter / binding, e.g. 'hubspot')
 *   6. account.id   (Domain record anchor, e.g. CRM account ID 'CRMA12345')
 *
 * Mandatory log correlation string:
 *   `trace_id=... tenant.id=... workspace.id=... user.id=... connector.id=... account.id=...`
 */

export interface TraceparentComponents {
  version: string;
  traceId: string;
  spanId: string;
  sampled: boolean;
  raw: string;
}

export interface MultiTenantTraceContext {
  traceId: string;
  spanId: string;
  parentId?: string;
  sampled?: boolean;
  tenantId: string;
  workspaceId?: string;
  principalId?: string;
  connectorId?: string;
  accountId?: string;
  customBaggage?: Record<string, string>;
}

export interface StructuredTraceLog {
  trace_id: string;
  span_id: string;
  parent_id?: string;
  sampled: boolean;
  tenant_id: string;
  workspace_id?: string;
  user_id?: string;
  principal_id?: string;
  connector_id?: string;
  account_id?: string;
  "tenant.id": string;
  "workspace.id"?: string;
  "user.id"?: string;
  "principal.id"?: string;
  "connector.id"?: string;
  "account.id"?: string;
  message?: string;
  [key: string]: unknown;
}

// ── Cryptographic ID Generation ──────────────────────────────────────────────

/**
 * Generate a random 32-character hexadecimal trace ID (16 bytes, 128 bits).
 * Guaranteed to be non-zero per W3C specification.
 */
export function generateTraceId(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  // Ensure non-zero
  if (bytes.every((b) => b === 0)) {
    bytes[0] = 1;
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Generate a random 16-character hexadecimal span ID (8 bytes, 64 bits).
 * Guaranteed to be non-zero per W3C specification.
 */
export function generateSpanId(): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 8; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  // Ensure non-zero
  if (bytes.every((b) => b === 0)) {
    bytes[0] = 1;
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function isValidTraceId(traceId: string | null | undefined): boolean {
  if (!traceId || typeof traceId !== "string") return false;
  return /^[0-9a-f]{32}$/i.test(traceId) && !/^0{32}$/.test(traceId);
}

export function isValidSpanId(spanId: string | null | undefined): boolean {
  if (!spanId || typeof spanId !== "string") return false;
  return /^[0-9a-f]{16}$/i.test(spanId) && !/^0{16}$/.test(spanId);
}

/**
 * Normalizes an arbitrary string (such as a UUID) into a valid 32-hex trace ID.
 * If the string already is a valid 32-hex, returns it in lower-case.
 * If it's a UUID (36 chars with dashes), strips dashes.
 * Otherwise, falls back to generating a fresh trace ID.
 */
export function normalizeToTraceId(input: string | null | undefined): string {
  if (!input || typeof input !== "string") return generateTraceId();
  const cleaned = input.trim().toLowerCase().replace(/[^0-9a-f]/g, "");
  if (cleaned.length === 32 && !/^0{32}$/.test(cleaned)) {
    return cleaned;
  }
  return generateTraceId();
}

// ── W3C Traceparent ──────────────────────────────────────────────────────────

const TRACEPARENT_REGEX = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;

/**
 * Parse and validate a W3C traceparent header.
 * Format: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
 */
export function parseTraceparent(header: string | null | undefined): TraceparentComponents | null {
  if (!header || typeof header !== "string") return null;
  const trimmed = header.trim();
  const match = TRACEPARENT_REGEX.exec(trimmed);
  if (!match) return null;

  const [, version, traceId, spanId, flags] = match;
  const versionLower = version.toLowerCase();
  const traceIdLower = traceId.toLowerCase();
  const spanIdLower = spanId.toLowerCase();

  // Version 00 rules:
  // - traceId cannot be all zeros
  // - spanId cannot be all zeros
  // - exact length must be 55
  if (versionLower === "00") {
    if (trimmed.length !== 55) return null;
    if (/^0{32}$/.test(traceIdLower)) return null;
    if (/^0{16}$/.test(spanIdLower)) return null;
  } else if (versionLower === "ff") {
    // ff is forbidden in W3C TraceContext
    return null;
  }

  const flagsNum = parseInt(flags, 16);
  const sampled = (flagsNum & 0x01) === 1;

  return {
    version: versionLower,
    traceId: traceIdLower,
    spanId: spanIdLower,
    sampled,
    raw: trimmed,
  };
}

/**
 * Create a W3C traceparent header string.
 */
export function createTraceparent(
  traceId?: string,
  spanId?: string,
  sampled = true
): string {
  const validTraceId = isValidTraceId(traceId) ? (traceId as string).toLowerCase() : generateTraceId();
  const validSpanId = isValidSpanId(spanId) ? (spanId as string).toLowerCase() : generateSpanId();
  const flags = sampled ? "01" : "00";
  return `00-${validTraceId}-${validSpanId}-${flags}`;
}

// ── W3C Baggage ──────────────────────────────────────────────────────────────

/**
 * Parse W3C Baggage header string into key-value pairs.
 * Baggage spec: list of key=value with optional ;property=foo
 */
export function parseBaggage(header: string | null | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header || typeof header !== "string") return result;

  const entries = header.split(",");
  for (const entry of entries) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    // Strip properties after semicolon
    const [keyValue] = trimmed.split(";");
    const equalsIdx = keyValue.indexOf("=");
    if (equalsIdx <= 0) continue;

    const key = keyValue.slice(0, equalsIdx).trim();
    const rawVal = keyValue.slice(equalsIdx + 1).trim();
    if (!key) continue;

    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

/**
 * Serialize key-value pairs into a W3C Baggage header string.
 */
export function serializeBaggage(
  baggage: Record<string, string | number | boolean | null | undefined>
): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(baggage)) {
    if (value === null || value === undefined) continue;
    const trimmedKey = key.trim();
    if (!trimmedKey) continue;
    const strVal = String(value).trim();
    if (!strVal) continue;
    parts.push(`${trimmedKey}=${encodeURIComponent(strVal)}`);
  }
  return parts.join(",");
}

// ── Context Resolution & Extraction ──────────────────────────────────────────

export interface ResolveTraceContextInput {
  headers?: Headers | Record<string, string | string[] | undefined> | null;
  traceId?: string;
  spanId?: string;
  tenantId?: string;
  workspaceId?: string;
  principalId?: string;
  connectorId?: string;
  accountId?: string;
}

/**
 * Get header value case-insensitively from either Fetch Headers or a plain Record.
 */
function getHeader(
  headers: Headers | Record<string, string | string[] | undefined> | null | undefined,
  name: string
): string | null {
  if (!headers) return null;
  if (typeof (headers as Headers).get === "function") {
    return (headers as Headers).get(name);
  }
  const record = headers as Record<string, string | string[] | undefined>;
  const lowerName = name.toLowerCase();
  for (const [k, v] of Object.entries(record)) {
    if (k.toLowerCase() === lowerName) {
      if (Array.isArray(v)) return v[0] || null;
      return typeof v === "string" ? v : null;
    }
  }
  return null;
}

/**
 * Resolves a full MultiTenantTraceContext from inbound request headers and/or explicit values.
 */
export function resolveMultiTenantTraceContext(
  input: ResolveTraceContextInput
): MultiTenantTraceContext {
  const headers = input.headers;
  const traceparentRaw = getHeader(headers, "traceparent");
  const parsedTraceparent = parseTraceparent(traceparentRaw);

  const baggageRaw = getHeader(headers, "baggage");
  const parsedBaggage = parseBaggage(baggageRaw);

  // 1. Trace ID resolution
  const traceId =
    input.traceId ||
    parsedTraceparent?.traceId ||
    normalizeToTraceId(getHeader(headers, "x-correlation-id") || getHeader(headers, "x-request-id"));

  // 2. Span ID resolution (mint new span if not present or create child span)
  const spanId = input.spanId || generateSpanId();
  const parentId = parsedTraceparent?.spanId || undefined;
  const sampled = parsedTraceparent ? parsedTraceparent.sampled : true;

  // 3. Multi-tenant hierarchy resolution:
  // Precedence: explicit input > verified trust headers > baggage
  const tenantId =
    input.tenantId?.trim() ||
    getHeader(headers, "x-tenant-id")?.trim() ||
    parsedBaggage["tenant.id"] ||
    parsedBaggage["tenant_id"] ||
    "unknown-tenant";

  const workspaceId =
    input.workspaceId?.trim() ||
    getHeader(headers, "x-workspace-id")?.trim() ||
    parsedBaggage["workspace.id"] ||
    parsedBaggage["workspace_id"] ||
    undefined;

  const principalId =
    input.principalId?.trim() ||
    getHeader(headers, "x-user-id")?.trim() ||
    getHeader(headers, "x-actor-id")?.trim() ||
    parsedBaggage["user.id"] ||
    parsedBaggage["principal.id"] ||
    parsedBaggage["user_id"] ||
    parsedBaggage["principal_id"] ||
    undefined;

  const connectorId =
    input.connectorId?.trim() ||
    getHeader(headers, "x-connector-id")?.trim() ||
    getHeader(headers, "x-connection-id")?.trim() ||
    parsedBaggage["connector.id"] ||
    parsedBaggage["connector_id"] ||
    parsedBaggage["connection_binding_id"] ||
    undefined;

  const accountId =
    input.accountId?.trim() ||
    getHeader(headers, "x-account-id")?.trim() ||
    getHeader(headers, "x-entity-id")?.trim() ||
    parsedBaggage["account.id"] ||
    parsedBaggage["account_id"] ||
    parsedBaggage["entity.id"] ||
    parsedBaggage["entity_id"] ||
    undefined;

  return {
    traceId,
    spanId,
    parentId,
    sampled,
    tenantId,
    workspaceId,
    principalId,
    connectorId,
    accountId,
    customBaggage: parsedBaggage,
  };
}

/**
 * Create a child trace context for a downstream hop.
 * Retains traceId, tenantId, workspaceId, principalId, connectorId, accountId,
 * updates parentId to current spanId, and mints a new spanId.
 */
export function createChildSpan(
  parent: MultiTenantTraceContext,
  overrides?: Partial<MultiTenantTraceContext>
): MultiTenantTraceContext {
  const newSpanId = generateSpanId();
  return {
    ...parent,
    parentId: parent.spanId,
    spanId: newSpanId,
    ...overrides,
  };
}

/**
 * Inject the multi-tenant trace context into HTTP request headers.
 * Sets:
 *  - `traceparent`: W3C traceparent (using current span or fresh child span)
 *  - `baggage`: W3C baggage containing all present multi-tenant keys
 *  - `x-correlation-id`: traceId (backward compatibility)
 *  - `x-tenant-id`: tenantId
 *  - `x-workspace-id`: if present
 *  - `x-user-id`: if present
 */
export function injectTraceContextToHeaders(
  headers: Headers,
  ctx: MultiTenantTraceContext,
  options?: { asChildSpan?: boolean }
): Headers {
  const effectiveCtx = options?.asChildSpan ? createChildSpan(ctx) : ctx;

  headers.set(
    "traceparent",
    createTraceparent(effectiveCtx.traceId, effectiveCtx.spanId, effectiveCtx.sampled !== false)
  );

  const baggageObj: Record<string, string> = {
    "tenant.id": effectiveCtx.tenantId,
  };
  if (effectiveCtx.workspaceId) baggageObj["workspace.id"] = effectiveCtx.workspaceId;
  if (effectiveCtx.principalId) {
    baggageObj["user.id"] = effectiveCtx.principalId;
    baggageObj["principal.id"] = effectiveCtx.principalId;
  }
  if (effectiveCtx.connectorId) baggageObj["connector.id"] = effectiveCtx.connectorId;
  if (effectiveCtx.accountId) baggageObj["account.id"] = effectiveCtx.accountId;

  // Include custom baggage if present
  if (effectiveCtx.customBaggage) {
    for (const [k, v] of Object.entries(effectiveCtx.customBaggage)) {
      if (!baggageObj[k]) baggageObj[k] = v;
    }
  }

  headers.set("baggage", serializeBaggage(baggageObj));

  // Backwards compatibility trust & correlation headers
  if (!headers.has("x-correlation-id")) {
    headers.set("x-correlation-id", effectiveCtx.traceId);
  }
  if (effectiveCtx.tenantId && !headers.has("x-tenant-id")) {
    headers.set("x-tenant-id", effectiveCtx.tenantId);
  }
  if (effectiveCtx.workspaceId && !headers.has("x-workspace-id")) {
    headers.set("x-workspace-id", effectiveCtx.workspaceId);
  }
  if (effectiveCtx.principalId && !headers.has("x-user-id")) {
    headers.set("x-user-id", effectiveCtx.principalId);
  }

  return headers;
}

// ── Log Formatting ───────────────────────────────────────────────────────────

/**
 * Formats the mandatory canonical log prefix:
 * `trace_id=4bf92f... tenant.id=abc123 workspace.id=xyz789 user.id=user42 connector.id=hubspot account.id=CRMA12345`
 *
 * Missing optional fields are omitted while strictly preserving the canonical order.
 */
export function formatTraceLogPrefix(ctx: MultiTenantTraceContext): string {
  const tokens: string[] = [`trace_id=${ctx.traceId}`, `tenant.id=${ctx.tenantId}`];

  if (ctx.workspaceId) {
    tokens.push(`workspace.id=${ctx.workspaceId}`);
  }
  if (ctx.principalId) {
    tokens.push(`user.id=${ctx.principalId}`);
  }
  if (ctx.connectorId) {
    tokens.push(`connector.id=${ctx.connectorId}`);
  }
  if (ctx.accountId) {
    tokens.push(`account.id=${ctx.accountId}`);
  }

  return tokens.join(" ");
}

/**
 * Formats a log line prefixed with the canonical multi-tenant correlation IDs.
 */
export function formatTraceLog(ctx: MultiTenantTraceContext, message: string): string {
  const prefix = formatTraceLogPrefix(ctx);
  return `${prefix} ${message}`;
}

/**
 * Creates a structured JSON object containing both flat OpenTelemetry semantic attributes
 * and nested fields for modern log collectors.
 */
export function toStructuredTraceLog(
  ctx: MultiTenantTraceContext,
  message?: string,
  extra?: Record<string, unknown>
): StructuredTraceLog {
  const log: StructuredTraceLog = {
    trace_id: ctx.traceId,
    span_id: ctx.spanId,
    parent_id: ctx.parentId,
    sampled: ctx.sampled !== false,
    tenant_id: ctx.tenantId,
    workspace_id: ctx.workspaceId,
    user_id: ctx.principalId,
    principal_id: ctx.principalId,
    connector_id: ctx.connectorId,
    account_id: ctx.accountId,
    "tenant.id": ctx.tenantId,
    "workspace.id": ctx.workspaceId,
    "user.id": ctx.principalId,
    "principal.id": ctx.principalId,
    "connector.id": ctx.connectorId,
    "account.id": ctx.accountId,
    ...(message ? { message } : {}),
    ...(extra || {}),
  };
  return log;
}
