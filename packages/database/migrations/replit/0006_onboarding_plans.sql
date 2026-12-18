CREATE TABLE "onboarding_plans" (
	"plan_hash" varchar(96) PRIMARY KEY NOT NULL,
	"tenant_id" varchar(64) NOT NULL,
	"workspace_id" varchar(64) NOT NULL,
	"state" varchar(32) DEFAULT 'plan_frozen' NOT NULL,
	"plan" jsonb NOT NULL,
	"provisioned" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "onboarding_plan_scope" ON "onboarding_plans" USING btree ("tenant_id","workspace_id");