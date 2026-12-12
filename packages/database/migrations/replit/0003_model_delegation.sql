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

CREATE INDEX IF NOT EXISTS "agent_runs_scope_created_idx"
  ON "agent_runs" ("tenant_id", "workspace_id", "created_at");
