/**
 * SpineWorkspace Normalizer Worker Service
 *
 * Exposes the 6-stage normalization engine (NA0 to NA5) as an HTTP microservice
 * for ingesting, transforming, and persisting raw connector events to the Spine.
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import {
  createNormalizer,
  type NormalizerConfig,
  type NormalizerContext,
} from "@spineworkspace/normalizer";

export interface Env {
  DB?: D1Database;
  ENVIRONMENT?: string;
}

const NormalizePayloadSchema = z.object({
  raw_data: z.record(z.string(), z.any()),
  source: z.string(),
  entity_type: z.string().optional(),
  tenant_id: z.string().optional(),
  category: z.string().optional(),
  user_id: z.string().optional(),
  account_id: z.string().optional(),
});

const ALL_OPERATIONAL_ENTITY_TYPES = [
  "account",
  "contact",
  "user",
  "deal",
  "opportunity",
  "email",
  "chat_message",
  "chat_channel",
  "chat_user",
  "calendar_event",
  "meeting",
  "task",
  "ticket",
  "invoice",
  "campaign",
  "lead",
  "revenue_transaction",
  "tam_account",
  "document",
  "file",
  "page",
  "engagement",
  "activity",
  "metric",
  "signal",
  "event",
];

const app = new Hono<{ Bindings: Env }>();

app.use("*", cors());

app.get("/health", (c) =>
  c.json({
    service: "normalizer",
    status: "healthy",
    stages: [
      "NA0:SchemaDetector",
      "NA1:CanonicalTransformer",
      "NA2:SSOTBinder",
      "NA3:LineageManager",
      "NA4:RelationBinder",
      "NA5:SpinePublisher",
    ],
    environment: c.env?.ENVIRONMENT || "production",
    timestamp: new Date().toISOString(),
  })
);

app.post("/v1/normalize", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const tenantId = c.req.header("x-tenant-id") || body.tenant_id || "default";

  const parsed = NormalizePayloadSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid normalization payload", details: parsed.error.issues }, 400);
  }

  const { raw_data, source, entity_type = "generic", category, user_id, account_id } = parsed.data;

  const config: NormalizerConfig = {
    tenant_id: tenantId,
    schema_version: "1.0",
    allowed_entity_types: ALL_OPERATIONAL_ENTITY_TYPES,
    canonical_fields: {},
  };

  const context: NormalizerContext = {
    tenant_id: tenantId,
    entity_type,
    source,
    category,
    user_id,
    account_id,
  };

  try {
    const normalizer = createNormalizer(config);
    const entity = await normalizer.normalize(raw_data, context);

    // F-V17 convergence: mirror the pipeline validator's strictness — a record
    // with no derivable business name is not silently accepted with an
    // invented placeholder. The Normalizer maps and validates; it does not
    // invent business meaning.
    if (!entity.name || entity.name.trim() === "") {
      return c.json(
        {
          error: "normalization_validation_failed",
          details: [
            {
              code: "missing_name",
              message: `No name-bearing field (name/title/subject/deal_name/company_name/invoice_number) on ${entity_type}; the Normalizer does not invent one`,
            },
          ],
        },
        422
      );
    }

    return c.json({
      success: true,
      data: entity,
      stages_applied: ["NA0", "NA1", "NA2", "NA3", "NA4", "NA5"],
    });
  } catch (err: any) {
    return c.json({ error: "Internal normalization error", message: err.message }, 500);
  }
});

app.post("/v1/normalize/batch", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const tenantId = c.req.header("x-tenant-id") || body.tenant_id || "default";
  const items: any[] = Array.isArray(body.items) ? body.items : [];

  if (items.length === 0) {
    return c.json({ error: "items array required" }, 400);
  }

  const config: NormalizerConfig = {
    tenant_id: tenantId,
    schema_version: "1.0",
    allowed_entity_types: ALL_OPERATIONAL_ENTITY_TYPES,
    canonical_fields: {},
  };

  const normalizer = createNormalizer(config);
  const normalizedItems: any[] = [];

  for (const item of items) {
    try {
      const entity = await normalizer.normalize(item.raw_data || item, {
        tenant_id: tenantId,
        entity_type: item.entity_type || "generic",
        source: item.source || "batch",
        category: item.category,
        user_id: item.user_id,
        account_id: item.account_id,
      });
      normalizedItems.push({ success: true, data: entity });
    } catch (err: any) {
      normalizedItems.push({ success: false, error: err.message });
    }
  }

  return c.json({
    total: items.length,
    processed: normalizedItems.length,
    results: normalizedItems,
  });
});

export default app;
