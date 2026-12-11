CREATE TABLE "organization_memory_events" (
	"id" varchar(96) PRIMARY KEY NOT NULL,
	"tenant_id" varchar(64) NOT NULL,
	"workspace_id" varchar(64) NOT NULL,
	"revision" integer NOT NULL,
	"event_type" varchar(48) NOT NULL,
	"provider_id" varchar(80) NOT NULL,
	"connection_id" varchar(96) NOT NULL,
	"evidence" varchar(32) NOT NULL,
	"correlation_id" varchar(96) NOT NULL,
	"plan_hash" varchar(96) NOT NULL,
	"payload" jsonb NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization_profiles" (
	"id" varchar(160) PRIMARY KEY NOT NULL,
	"tenant_id" varchar(64) NOT NULL,
	"workspace_id" varchar(64) NOT NULL,
	"organization" varchar(160) NOT NULL,
	"business_model" varchar(16) NOT NULL,
	"industry" varchar(120) NOT NULL,
	"role" varchar(96) NOT NULL,
	"objectives" jsonb NOT NULL,
	"applications" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "organization_memory_scope_revision" ON "organization_memory_events" USING btree ("tenant_id","workspace_id","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "organization_memory_scope_provider" ON "organization_memory_events" USING btree ("tenant_id","workspace_id","provider_id","revision");