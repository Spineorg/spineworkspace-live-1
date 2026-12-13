CREATE UNIQUE INDEX "governed_plan_scope_hash_unique" ON "governed_action_plans" USING btree ("tenant_id","workspace_id","plan_hash");
--> statement-breakpoint
CREATE TABLE "governed_execution_receipts" (
	"id" varchar(96) PRIMARY KEY NOT NULL,
	"tenant_id" varchar(64) NOT NULL,
	"workspace_id" varchar(64) NOT NULL,
	"plan_hash" varchar(96) NOT NULL,
	"provider" varchar(80) NOT NULL,
	"idempotency_key" varchar(120) NOT NULL,
	"stage" varchar(32) DEFAULT 'executing' NOT NULL,
	"evidence" varchar(32) DEFAULT 'development_sample' NOT NULL,
	"provider_receipt" jsonb,
	"independent_readback" jsonb,
	"canonical_version" varchar(96),
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "governed_execution_receipts" ADD CONSTRAINT "governed_receipt_plan_fk" FOREIGN KEY ("tenant_id","workspace_id","plan_hash") REFERENCES "public"."governed_action_plans"("tenant_id","workspace_id","plan_hash") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE UNIQUE INDEX "governed_receipt_scope_plan_unique" ON "governed_execution_receipts" USING btree ("tenant_id","workspace_id","plan_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "governed_receipt_scope_idempotency_unique" ON "governed_execution_receipts" USING btree ("tenant_id","workspace_id","idempotency_key");
