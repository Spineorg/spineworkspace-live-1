import {
  digestContextRequestBody,
  signContextGatewayAssertion,
} from "@spineworkspace/context-contracts";
import {
  registryDigest,
  registrySnapshotSchema,
  registryReviewCommandSchema,
  readRegistryCommand,
  RegistryCommandReadError,
  parseRegistryConsole,
  parseRegistryReviewRead,
  type RegistrySnapshot,
  type RegistryEntry,
  type RegistryScope,
  type RegistryReviewRead,
  type RegistryReviewCommand,
} from "@spineworkspace/contracts";
import type { ApprovalReviewScope } from "./workspace-approval-review";
import type { EffectiveConfigBootState } from "./effective-config-boot";

type Service = { fetch(request: Request): Promise<Response> };
type Dependencies = {
  tenants?: Service;
  integrationManagement?: Service;
  assertionSecret?: string;
  serviceSecret?: string;
  boot: EffectiveConfigBootState | null;
};
const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
class RegistryError extends Error {
  constructor(readonly status: number) {
    super("registry_owner_unavailable");
  }
}
const object = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
function text(v: unknown): string {
  if (typeof v !== "string" || !v.trim() || v.length > 240) throw new RegistryError(503);
  return v;
}
const nullable = (v: unknown) => (v === undefined || v === null ? null : text(v));
function entries(v: unknown): Record<string, unknown>[] {
  if (!Array.isArray(v) || v.length > 1000 || v.some((x) => !object(x)))
    throw new RegistryError(503);
  return v as Record<string, unknown>[];
}
function unique(rows: RegistryEntry[]): RegistryEntry[] {
  if (new Set(rows.map((r) => `${r.kind}:${r.id}`)).size !== rows.length)
    throw new RegistryError(503);
  return rows.sort((a, b) => `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`));
}
function row(
  id: unknown,
  kind: string,
  state: string,
  value: Record<string, unknown>
): RegistryEntry {
  return {
    id: text(id),
    kind,
    state,
    version: nullable(value.version ?? value.capabilityVersion),
    capabilityId: nullable(value.capabilityId),
    bindingId: nullable(value.connectionBindingId),
    transport: nullable(value.transport),
  };
}
async function ownerRequest(
  scope: ApprovalReviewScope,
  deps: Dependencies,
  path: string,
  body?: unknown
): Promise<Response> {
  if (!deps.tenants || !deps.assertionSecret) throw new RegistryError(503);
  const content = body === undefined ? "" : JSON.stringify(body),
    now = Math.floor(Date.now() / 1000),
    method = body === undefined ? "GET" : "POST";
  const assertion = await signContextGatewayAssertion(deps.assertionSecret, {
    version: "context-gateway.v1",
    nonce: crypto.randomUUID(),
    issuedAt: now,
    expiresAt: now + 30,
    method,
    path,
    bodyDigest: await digestContextRequestBody(content),
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    principalId: scope.actorId,
    sessionId: `verified-product:${crypto.randomUUID()}`,
    roles: [scope.membershipRole],
    permissions: [],
  });
  return deps.tenants.fetch(
    new Request(`https://tenants${path}`, {
      method,
      body: content || undefined,
      headers: {
        "x-iw-gateway-assertion": assertion,
        "x-tenant-id": scope.tenantId,
        "content-type": "application/json",
      },
      redirect: "manual",
      signal: AbortSignal.timeout(12_000),
    })
  );
}
function status(response: Response): never {
  throw new RegistryError(
    [400, 401, 403, 404, 409, 413].includes(response.status) ? response.status : 503
  );
}
async function readReviews(
  scope: ApprovalReviewScope,
  expected: RegistryScope,
  deps: Dependencies,
  key?: string
): Promise<RegistryReviewRead | null> {
  const response = await ownerRequest(
    scope,
    deps,
    `/internal/registry-reviews${key ? `/${key}` : ""}`
  );
  if (key && response.status === 404) return null;
  if (!response.ok) status(response);
  const data = parseRegistryReviewRead(await response.json(), expected);
  if (
    !data ||
    (key &&
      (data.records.length !== 1 ||
        data.records[0].requestKey !== key ||
        data.records[0].actorId !== scope.actorId))
  )
    throw new RegistryError(503);
  return data;
}
/** Reads metadata owners only. It does not certify provider access or execute a route. */
export async function collectRegistrySnapshot(
  scope: RegistryScope,
  deps: Dependencies
): Promise<RegistrySnapshot> {
  const boot = deps.boot;
  if (
    !boot ||
    boot.status !== "loaded" ||
    !boot.bundle ||
    !deps.integrationManagement ||
    !deps.serviceSecret
  )
    throw new RegistryError(503);
  const authorityResponse = await deps.integrationManagement.fetch(
    new Request("https://integration-management/api/v1/capability-registry/authority", {
      headers: {
        "x-service-secret": deps.serviceSecret,
        "x-tenant-id": scope.tenantId,
        "x-workspace-id": scope.workspaceId,
      },
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    })
  );
  if (!authorityResponse.ok) throw new RegistryError(503);
  const authority = object(await authorityResponse.json());
  if (
    !authority ||
    authority.owner !== "integration-management" ||
    authority.version !== "registry-authority.v1" ||
    typeof authority.declarationHash !== "string" ||
    !/^[a-f0-9]{64}$/.test(authority.declarationHash) ||
    typeof authority.capabilityVersion !== "string" ||
    typeof authority.integrationVersion !== "string" ||
    authority.runtimeAuthorization !== "tenant_binding_and_governance" ||
    authority.snapshotReviewsAuthorizeExecution !== false
  )
    throw new RegistryError(503);
  const paths = ["semantics", "tools", "routes", "bindings", "host-inventory"] as const;
  const values = await Promise.all(
    paths.map(async (name) => {
      const response = await deps.integrationManagement!.fetch(
        new Request(`https://integration-management/api/v1/capability-registry/${name}`, {
          headers: {
            "x-service-secret": deps.serviceSecret!,
            "x-tenant-id": scope.tenantId,
            "x-workspace-id": scope.workspaceId,
          },
          redirect: "manual",
          signal: AbortSignal.timeout(10_000),
        })
      );
      if (!response.ok) throw new RegistryError(503);
      const value = object(await response.json());
      if (!value) throw new RegistryError(503);
      return entries(value[name === "host-inventory" ? "assets" : name]);
    })
  );
  const [semantics, tools, routes, bindings, assets] = values;
  if (bindings.some((b) => b.tenantId !== scope.tenantId || b.workspaceId !== scope.workspaceId))
    throw new RegistryError(503);
  const effective = boot.bundle.config.effective,
    definitions: RegistryEntry[] = [];
  for (const definition of boot.bundle.config.sourceDefinitions ?? [])
    definitions.push(row(definition.id, `manifest:${definition.kind}`, "declared", definition));
  for (const name of [
    "capabilities",
    "tools",
    "agents",
    "workflows",
    "hosts",
    "mcp",
    "projections",
  ] as const) {
    const value = effective[name];
    if (Array.isArray(value)) {
      for (const item of entries(value))
        if (typeof item.id === "string")
          definitions.push(
            row(item.id, name, item.enabled === false ? "disabled declaration" : "declared", item)
          );
    } else if (object(value)) {
      for (const [id, item] of Object.entries(value as Record<string, unknown>)) {
        if (object(item))
          definitions.push(
            row(
              id,
              name,
              object(item)?.enabled === false ? "disabled declaration" : "declared",
              object(item)!
            )
          );
      }
    }
  }
  for (const [id, lens] of Object.entries(boot.bundle.config.lenses ?? {}))
    definitions.push(
      row(id, "projection-lens", "declared", {
        capabilityVersion: lens.projectionId,
      })
    );
  const snapshot: RegistrySnapshot = {
    version: "registry-snapshot.v1",
    scope,
    compiled: {
      owner: "configuration-compiler",
      authority: boot.authority,
      environment: boot.bundle.provenance.environment,
      envConfigSha: boot.bundle.provenance.envConfigSha,
      effectiveConfigSha: boot.bundle.provenance.effectiveConfigSha,
      compilerVersion: boot.bundle.provenance.compilerVersion,
      layers: [...boot.bundle.config.layers],
      definitions: unique(definitions),
    },
    runtime: {
      owner: "integration-management",
      sourceHash: await registryDigest([authority, ...values]),
      semantics: unique(semantics.map((v) => row(v.id, "semantic", "active metadata", v))),
      tools: unique(
        tools.map((v) => {
          if (typeof v.enabled !== "boolean") throw new RegistryError(503);
          return row(v.id, "tool", v.enabled ? "enabled metadata" : "disabled metadata", v);
        })
      ),
      routes: unique(routes.map((v) => row(v.routeId, "route", "enabled metadata", v))),
      bindings: unique(bindings.map((v) => row(v.id, "binding", text(v.authorizationStatus), v))),
      assets: unique(assets.map((v) => row(v.id, text(v.assetKind), text(v.lifecycleState), v))),
    },
    checks: [
      {
        code: "l1_registry_authority",
        target: authority.declarationHash,
        result: "consistent",
        message: `Runtime metadata is constrained by canonical L1 ${authority.capabilityVersion} / ${authority.integrationVersion}. Snapshot review does not authorize execution.`,
      },
    ],
  };
  const semanticsById = new Set(snapshot.runtime.semantics.map((v) => v.id));
  const bindingsById = new Map(bindings.map((v) => [text(v.id), v]));
  const add = (code: string, target: string, consistent: boolean, message: string) =>
    snapshot.checks.push({
      code,
      target,
      result: consistent ? "consistent" : "attention",
      message,
    });
  add(
    "compiled_authority",
    "configuration-compiler",
    boot.authority === "compiled",
    boot.authority === "compiled"
      ? "Runtime uses compiled authority."
      : "Loaded declarations are shadow configuration; runtime authority remains legacy."
  );
  for (const definition of snapshot.compiled.definitions.filter(
    (v) => v.kind === "manifest:Capability" || v.kind === "capabilities"
  ))
    add(
      "declared_semantic",
      definition.id,
      semanticsById.has(definition.id),
      "Compiled capability declaration has an active runtime semantic definition."
    );
  for (const tool of snapshot.runtime.tools)
    add(
      "tool_semantic",
      tool.id,
      !!tool.capabilityId && semanticsById.has(tool.capabilityId),
      "Tool references an active semantic definition."
    );
  for (const route of snapshot.runtime.routes) {
    add(
      "route_semantic",
      route.id,
      !!route.capabilityId && semanticsById.has(route.capabilityId),
      "Enabled route references an active semantic definition."
    );
    const binding = route.bindingId ? bindingsById.get(route.bindingId) : null;
    add(
      "route_binding",
      route.id,
      !!binding &&
        binding.authorizationStatus === "active" &&
        binding.transport === route.transport &&
        (!binding.expiresAt || Date.parse(String(binding.expiresAt)) > Date.now()),
      "Enabled route requires a matching current workspace binding and transport."
    );
  }
  const result = registrySnapshotSchema.safeParse(snapshot);
  if (!result.success) throw new RegistryError(503);
  return result.data;
}
function sameCommand(command: RegistryReviewCommand, saved: RegistryReviewRead): boolean {
  const row = saved.records[0];
  return (
    !!row &&
    row.requestKey === command.requestKey &&
    row.snapshotHash === command.snapshotHash &&
    row.verdict === command.verdict &&
    row.reason === command.reason
  );
}
export async function handleRegistryConsoleGateway(
  request: Request,
  scope: ApprovalReviewScope,
  deps: Dependencies
): Promise<Response> {
  if (!scope.productSessionVerified || !scope.actorId || !scope.tenantId || !scope.workspaceId)
    return reply({ error: "product_session_required" }, 401);
  if (!["owner", "admin"].includes(scope.membershipRole.toLowerCase()))
    return reply({ error: "platform_operator_required" }, 403);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId)
    return reply({ error: "workspace_changed" }, 409);
  const url = new URL(request.url),
    match = /^\/api\/v1\/control-registries(?:\/reviews\/([a-f0-9-]{36}))?$/.exec(url.pathname);
  if (!match || url.search) return reply({ error: "route_not_found" }, 404);
  if (request.method !== "GET" && !(request.method === "POST" && !match[1]))
    return reply({ error: "method_not_allowed" }, 405);
  const expected: RegistryScope = {
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    principalId: scope.actorId,
  };
  try {
    if (match[1]) {
      const review = await readReviews(scope, expected, deps, match[1]);
      return review ? reply(review) : reply({ error: "registry_review_missing" }, 404);
    }
    const reviews = await readReviews(scope, expected, deps);
    if (!reviews) throw new RegistryError(503);
    let command: RegistryReviewCommand | null = null;
    if (request.method === "POST") {
      if (reviews.authority.role !== "operator") throw new RegistryError(403);
      const parsed = registryReviewCommandSchema.safeParse(await readRegistryCommand(request));
      if (!parsed.success) return reply({ error: "invalid_registry_review" }, 400);
      command = parsed.data;
      const saved = await readReviews(scope, expected, deps, command.requestKey);
      if (saved && saved.authority.role !== "operator") throw new RegistryError(403);
      if (saved)
        return sameCommand(command, saved)
          ? reply({
              accepted: true,
              reviewId: saved.records[0].id,
              requestKey: command.requestKey,
            })
          : reply({ error: "registry_review_conflict" }, 409);
    }
    const snapshot = await collectRegistrySnapshot(expected, deps),
      snapshotHash = await registryDigest(snapshot),
      observedAt = new Date().toISOString();
    if (!command) {
      // Recheck current operator grant after all registry reads.
      const current = await readReviews(scope, expected, deps);
      const data =
        current &&
        parseRegistryConsole(
          {
            version: "registry-console.v1",
            scope: expected,
            authority: current.authority,
            snapshot,
            snapshotHash,
            observedAt,
            reviews: current.records,
            truncated: current.truncated,
          },
          expected
        );
      return data ? reply(data) : reply({ error: "registry_evidence_invalid" }, 503);
    }
    if (command.snapshotHash !== snapshotHash)
      return reply({ error: "registry_snapshot_changed" }, 409);
    const evidence = {
      snapshotHash,
      compiledHash: snapshot.compiled.effectiveConfigSha,
      runtimeHash: snapshot.runtime.sourceHash,
      validationHash: await registryDigest(snapshot.checks),
      observedAt,
      environment: snapshot.compiled.environment,
      attentionCount: snapshot.checks.filter((c) => c.result === "attention").length,
    };
    const response = await ownerRequest(scope, deps, "/internal/registry-reviews", {
      command,
      evidence,
    });
    if (!response.ok) status(response);
    const ack = object(await response.json());
    if (
      ack?.accepted !== true ||
      typeof ack.reviewId !== "string" ||
      !/^pcr_[a-f0-9-]{36}$/.test(ack.reviewId) ||
      ack.requestKey !== command.requestKey
    )
      throw new RegistryError(503);
    return reply({
      accepted: true,
      reviewId: ack.reviewId,
      requestKey: command.requestKey,
    });
  } catch (error) {
    const code =
      error instanceof RegistryCommandReadError || error instanceof RegistryError
        ? error.status
        : error instanceof SyntaxError
          ? 400
          : 503;
    return reply(
      {
        error:
          code === 409
            ? "registry_snapshot_changed"
            : code === 403
              ? "platform_operator_required"
              : code === 400
                ? "invalid_registry_review"
                : "registry_console_unavailable",
      },
      code
    );
  }
}
