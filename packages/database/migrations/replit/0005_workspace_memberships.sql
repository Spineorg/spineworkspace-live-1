CREATE TABLE "workspace_memberships" (
	"id" varchar(96) PRIMARY KEY NOT NULL,
	"tenant_id" varchar(64) NOT NULL,
	"workspace_id" varchar(64) NOT NULL,
	"principal_id" varchar(128) NOT NULL,
	"email" varchar(320) NOT NULL,
	"role" varchar(16) NOT NULL,
	"business_role" varchar(96),
	"status" varchar(16) NOT NULL,
	"policy_version" varchar(64) NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_membership_role_check" CHECK (role in ('owner', 'admin', 'manager', 'approver', 'member')),
	CONSTRAINT "workspace_membership_status_check" CHECK (status in ('active', 'invited', 'suspended', 'revoked'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_membership_scope_principal_unique" ON "workspace_memberships" USING btree ("tenant_id","workspace_id","principal_id");--> statement-breakpoint
CREATE INDEX "workspace_membership_principal_status" ON "workspace_memberships" USING btree ("principal_id","status");