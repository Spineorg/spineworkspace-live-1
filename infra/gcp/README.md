# Google Cloud runtime foundation

This root declares an **opt-in Google Cloud execution substrate** for the Spine platform. It does not deploy the platform, change DNS, migrate the canonical database, or make any Worker portable.

## Runtime boundaries

- **Cloudflare** is the primary target runtime for the Platform and backend services, with an edge and control-plane role.
- **Google Cloud** is a deferred, opt-in execution foundation, not the primary execution plan. This root provisions nothing by default.
- **Neon PostgreSQL** remains canonical business truth.
- **Clerk** is the customer-facing sign-in provider; **One Auth / One Access** remains tenant, workspace, role, and capability authorization.
- Existing production infrastructure is unchanged until authenticated acceptance, independent readback, and rollback checks pass.

The root contains no service images, service account keys, secret versions, secret values, default application service, or anonymous Cloud Run access. `cloud_run_services` defaults to `{}`.

## Declared resources

- Required API declarations for Cloud Run, Cloud Build, Artifact Registry, Secret Manager, and IAM Credentials.
- Artifact Registry repository for the selected runtime profile.
- Runtime and deployer service accounts with bounded IAM roles.
- Secret identifiers only; applications read them through approved secret references.
- Optional Cloud Run services only when an image map is supplied.
- Bitbucket OIDC workload identity pool/provider for keyless CI federation.

## Inputs

- `project_id` — approved Google Cloud project identifier.
- `region` — defaults to `asia-south1`.
- `runtime_profile` — `development`, `customer_zero`, or `external`.
- `cloud_run_services` — optional map of service names to verified image URLs.
- `allow_unauthenticated` — defaults to `false`.
- `secret_names` — identifiers only, not secret values.
- `bitbucket_workspace` — defaults to `iworg`.
- `bitbucket_workspace_uuid` — OIDC audience for the workspace.
- `bitbucket_repository_uuid` — repository UUID used to scope the deployment identity.

## Approval flow

1. Validate source and plan without Google credentials: `node tools/gcp-validate.mjs`.
2. Supply approved inputs through deployment variables or an untracked tfvars file.
3. Run formatting, initialization, and `terraform validate` in the approved environment.
4. Review the plan with least-privilege and no-public-access checks.
5. Apply only after explicit approval, then independently verify service health, IAM, secret access, and rollback readiness.

Do not commit tfvars, Terraform state, plans, provider credentials, or production secret values.
