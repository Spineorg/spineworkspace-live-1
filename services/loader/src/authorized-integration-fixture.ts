import { z } from "zod";
import type { PipelineQueueMessage } from "@spineworkspace/types";

const CredentialKey =
  /(^|_)(access_?token|refresh_?token|api_?key|client_?secret|password|authorization|cookie)s?$/i;
const Base = z.object({
  tenant_id: z.string().uuid(),
  principal_id: z.string().min(1),
  consent: z.literal("explicit-item-handoff"),
  source_reference: z.string().url(),
  observed_at: z.string().datetime(),
  work_context_id: z.string().uuid(),
});
const Fixture = z.discriminatedUnion("flow", [
  Base.extend({
    flow: z.literal("A"),
    source: z.literal("fixture-crm"),
    external_id: z.string(),
    account_name: z.string(),
    arr: z.number().nonnegative(),
  }).strict(),
  Base.extend({
    flow: z.literal("B"),
    source: z.literal("fixture-document"),
    external_id: z.string(),
    title: z.string(),
    authorized_excerpt: z.string().min(1).max(4000),
  }).strict(),
]);

function rejectCredentials(value: unknown): void {
  if (!value || typeof value !== "object") return;
  for (const [key, nested] of Object.entries(value)) {
    if (CredentialKey.test(key)) throw new Error(`Forbidden credential material: ${key}`);
    rejectCredentials(nested);
  }
}

/** Deterministic, explicit-item A/B Loader adapter used when no live provider is authorized. */
export function loadAuthorizedIntegrationFixture(
  actor: { tenant_id: string; principal_id: string },
  raw: unknown,
  trace_id: string
): PipelineQueueMessage {
  rejectCredentials(raw);
  const item = Fixture.parse(raw);
  if (item.tenant_id !== actor.tenant_id || item.principal_id !== actor.principal_id) {
    throw new Error("Fixture item is not bound to the authenticated tenant and principal");
  }
  const common = {
    tenant_id: item.tenant_id,
    external_id: item.external_id,
    source_system: item.source,
    _source_id: item.external_id,
    _tenant_id: item.tenant_id,
  };
  const payload =
    item.flow === "A"
      ? {
          ...common,
          account_id: crypto.randomUUID(),
          account_name: item.account_name,
          arr: item.arr,
          work_context_id: item.work_context_id,
          _entity_type: "account",
        }
      : {
          ...common,
          event_type: "document.authorized",
          event_category: "activity",
          subject: item.title,
          description: item.authorized_excerpt,
          occurred_at: item.observed_at,
          properties: {
            work_context_id: item.work_context_id,
            source_reference: item.source_reference,
          },
          _entity_type: "event",
        };
  return {
    message_version: 1,
    stage: "analyze",
    source: item.source,
    source_type: item.flow === "A" ? "loader_full" : "loader_delta",
    tenant_id: item.tenant_id,
    payload,
    metadata: {
      trace_id,
      attempt: 0,
      received_at: item.observed_at,
      extracted_at: item.observed_at,
      phase: "creamy",
      consent: item.consent,
      source_reference: item.source_reference,
      work_context_id: item.work_context_id,
    },
  } as PipelineQueueMessage;
}
