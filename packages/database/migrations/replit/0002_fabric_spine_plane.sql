CREATE TABLE "fabric_records" (
	"id" varchar(96) NOT NULL,
	"tenant_id" varchar(64) NOT NULL,
	"workspace_id" varchar(64) NOT NULL,
	"schema_version" varchar(32) NOT NULL,
	"entity_type" varchar(80) NOT NULL,
	"canonical_id" varchar(96) NOT NULL,
	"account_id" varchar(96),
	"provider_id" varchar(80) NOT NULL,
	"connection_id" varchar(96) NOT NULL,
	"external_record_id" varchar(160) NOT NULL,
	"evidence" varchar(32) NOT NULL,
	"observed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"sync_state" varchar(32) NOT NULL,
	"classification" varchar(32) NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fabric_records_pk" PRIMARY KEY("tenant_id","workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE "fabric_artifacts" (
	"artifact_id" varchar(96) NOT NULL,
	"tenant_id" varchar(64) NOT NULL,
	"workspace_id" varchar(64) NOT NULL,
	"canonical_id" varchar(96) NOT NULL,
	"kind" varchar(24) NOT NULL,
	"storage_class" varchar(24) NOT NULL,
	"uri" text NOT NULL,
	"bucket_name" varchar(160),
	"object_key" varchar(512),
	"mime_type" varchar(120) NOT NULL,
	"byte_length" bigint DEFAULT 0 NOT NULL,
	"checksum" varchar(96) NOT NULL,
	"checksum_basis" varchar(32) NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"evidence" varchar(32) NOT NULL,
	"availability" varchar(32) NOT NULL,
	"readback" varchar(32) DEFAULT 'not_observed' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fabric_artifacts_pk" PRIMARY KEY("tenant_id","workspace_id","artifact_id")
);
--> statement-breakpoint
CREATE TABLE "fabric_relationships" (
	"id" varchar(96) NOT NULL,
	"tenant_id" varchar(64) NOT NULL,
	"workspace_id" varchar(64) NOT NULL,
	"from_canonical_id" varchar(96) NOT NULL,
	"to_canonical_id" varchar(96) NOT NULL,
	"relationship_type" varchar(80) NOT NULL,
	"evidence" varchar(32) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fabric_relationships_pk" PRIMARY KEY("tenant_id","workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE "fabric_revisions" (
	"id" varchar(96) NOT NULL,
	"tenant_id" varchar(64) NOT NULL,
	"workspace_id" varchar(64) NOT NULL,
	"revision" integer NOT NULL,
	"event_type" varchar(48) NOT NULL,
	"evidence" varchar(32) NOT NULL,
	"provider_dispatched" boolean DEFAULT false NOT NULL,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fabric_revisions_pk" PRIMARY KEY("tenant_id","workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE "fabric_projection_indexes" (
	"id" varchar(96) NOT NULL,
	"tenant_id" varchar(64) NOT NULL,
	"workspace_id" varchar(64) NOT NULL,
	"projection_type" varchar(120) NOT NULL,
	"projection_key" varchar(160) NOT NULL,
	"revision" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fabric_projection_indexes_pk" PRIMARY KEY("tenant_id","workspace_id","id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "fabric_records_scope_canonical" ON "fabric_records" USING btree ("tenant_id","workspace_id","canonical_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fabric_records_scope_external" ON "fabric_records" USING btree ("tenant_id","workspace_id","provider_id","external_record_id");--> statement-breakpoint
CREATE INDEX "fabric_records_scope_list" ON "fabric_records" USING btree ("tenant_id","workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "fabric_records_scope_entity" ON "fabric_records" USING btree ("tenant_id","workspace_id","entity_type");--> statement-breakpoint
CREATE UNIQUE INDEX "fabric_artifacts_scope_artifact" ON "fabric_artifacts" USING btree ("tenant_id","workspace_id","artifact_id");--> statement-breakpoint
CREATE INDEX "fabric_artifacts_scope_list" ON "fabric_artifacts" USING btree ("tenant_id","workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "fabric_artifacts_scope_canonical" ON "fabric_artifacts" USING btree ("tenant_id","workspace_id","canonical_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fabric_relationships_scope_relation" ON "fabric_relationships" USING btree ("tenant_id","workspace_id","from_canonical_id","to_canonical_id","relationship_type");--> statement-breakpoint
CREATE INDEX "fabric_relationships_scope_from" ON "fabric_relationships" USING btree ("tenant_id","workspace_id","from_canonical_id");--> statement-breakpoint
CREATE INDEX "fabric_relationships_scope_to" ON "fabric_relationships" USING btree ("tenant_id","workspace_id","to_canonical_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fabric_revisions_scope_revision" ON "fabric_revisions" USING btree ("tenant_id","workspace_id","revision");--> statement-breakpoint
CREATE INDEX "fabric_revisions_scope_list" ON "fabric_revisions" USING btree ("tenant_id","workspace_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "fabric_projection_scope" ON "fabric_projection_indexes" USING btree ("tenant_id","workspace_id","projection_type","projection_key");--> statement-breakpoint
CREATE INDEX "fabric_projection_scope_list" ON "fabric_projection_indexes" USING btree ("tenant_id","workspace_id","updated_at");
