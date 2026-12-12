-- Service Management control-plane tables on the Spine Fabric SQL plane (Neon Postgres).
-- These are the canonical tables, defined in packages/database/migrations/replit/0001_petite_jasper_sitwell.sql
-- and 0003_model_delegation.sql; every statement here is idempotent, so applying it where they already exist
-- changes nothing. Statements are separated by statement-breakpoint markers.
CREATE TABLE IF NOT EXISTS "tenant_connector_bindings" (
	"id" varchar(96) PRIMARY KEY NOT NULL,
	"tenant_id" varchar(64) NOT NULL,
	"workspace_id" varchar(64) NOT NULL,
	"provider_id" varchar(80) NOT NULL,
	"subject_type" varchar(16) NOT NULL,
	"subject_id" varchar(96) NOT NULL,
	"transport" varchar(32) NOT NULL,
	"capability_id" varchar(120) NOT NULL,
	"lifecycle_stage" varchar(32) NOT NULL,
	"oauth_custody" varchar(48) NOT NULL,
	"credential_ref" varchar(240) NOT NULL,
	"readback_state" varchar(32) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "governed_action_plans" (
	"plan_hash" varchar(96) PRIMARY KEY NOT NULL,
	"tenant_id" varchar(64) NOT NULL,
	"workspace_id" varchar(64) NOT NULL,
	"binding_id" varchar(96) NOT NULL,
	"capability_id" varchar(120) NOT NULL,
	"operation" varchar(120) NOT NULL,
	"payload" jsonb NOT NULL,
	"expected_state" jsonb NOT NULL,
	"state" varchar(32) NOT NULL,
	"correlation_id" varchar(96) NOT NULL,
	"created_by" varchar(96) NOT NULL,
	"approved_by" varchar(96),
	"audit_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "execution_receipts" (
	"id" varchar(96) PRIMARY KEY NOT NULL,
	"plan_hash" varchar(96) NOT NULL,
	"provider" varchar(80) NOT NULL,
	"idempotency_key" varchar(120) NOT NULL,
	"stage" varchar(32) DEFAULT 'executing' NOT NULL,
	"evidence" varchar(32) DEFAULT 'development_sample' NOT NULL,
	"provider_receipt" jsonb,
	"independent_readback" jsonb,
	"canonical_version" varchar(96),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "execution_receipts_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sync_journal_events" (
	"id" varchar(96) PRIMARY KEY NOT NULL,
	"origin_event_id" varchar(160) NOT NULL,
	"tenant_id" varchar(64) NOT NULL,
	"workspace_id" varchar(64) NOT NULL,
	"provider_id" varchar(80) NOT NULL,
	"connection_id" varchar(96) NOT NULL,
	"direction" varchar(16) NOT NULL,
	"state" varchar(32) NOT NULL,
	"plan_hash" varchar(96),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sync_journal_origin_unique" ON "sync_journal_events" USING btree ("tenant_id","workspace_id","provider_id","connection_id","origin_event_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "agent_runs" (
	"id" varchar(96) PRIMARY KEY,
	"work_id" varchar(96) NOT NULL,
	"agent_id" varchar(96) NOT NULL,
	"tenant_id" varchar(64) NOT NULL,
	"workspace_id" varchar(64) NOT NULL,
	"model_route_id" varchar(96),
	"context_revision" integer NOT NULL,
	"autonomy" varchar(24) DEFAULT 'read' NOT NULL,
	"state" varchar(32) DEFAULT 'queued' NOT NULL,
	"trace" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_runs_scope_created_idx" ON "agent_runs" ("tenant_id","workspace_id","created_at");
