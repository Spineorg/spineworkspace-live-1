# Google Cloud Terraform foundation

This root declares a bounded execution-runtime substrate. It does not build an application image,
deploy the current Cloudflare estate, create a public endpoint, or change production ownership.

## Resources

- Required Google Cloud APIs for Artifact Registry, Cloud Run, Secret Manager, IAM federation,
  logging, metrics, and traces.
- One regional Docker repository in Artifact Registry.
- Separate runtime and deployment service accounts.
- Project roles limited to the declared runtime and deployment responsibilities.
- Secret Manager secret resources for explicitly supplied names, with no secret versions or values.
- Bitbucket Workload Identity Federation restricted by issuer, audience, workspace UUID, repository
  UUID, and one branch.
- Optional Cloud Run services only for explicitly supplied images. No `allUsers` or
  `allAuthenticatedUsers` invoker binding is created.

Cloud Run Jobs, Cloud Scheduler, Cloud Tasks, Pub/Sub, VPC connectors, custom domains, customer
runtime models, and application migration are intentionally outside this initial root.

## Inputs required before planning

1. An existing Google Cloud project ID and an authorized bootstrap operator.
2. A region decision. The example uses `asia-south1`; review latency, residency, and service
   availability before the first apply.
3. Exact Bitbucket workspace and repository UUID metadata as emitted in the OIDC token. Preserve
   braces when they are part of the value.
4. A remote GCS state bucket and prefix.
5. Secret names only. Secret values continue through the approved secret process.

Do not commit credentials, OIDC tokens, secret values, `.tfvars`, state, plans, or generated
credential configuration. The bootstrap operator identity is deliberately not hard-coded here.

## Static validation

From the repository root:

```sh
node infra/gcp/tests/check-foundation.mjs
```

With Terraform installed, also run:

```sh
terraform -chdir=infra/gcp/terraform fmt -check
terraform -chdir=infra/gcp/terraform init -backend=false
terraform -chdir=infra/gcp/terraform validate
```

Provider installation requires network access. A successful source test or Terraform validate is
not evidence that a project was inspected or that resources can be applied.

## Remote state and plan

Supply real values through an ignored tfvars file or an approved CI variable boundary:

```sh
terraform -chdir=infra/gcp/terraform init \
  -backend-config="bucket=$TF_STATE_BUCKET" \
  -backend-config="prefix=spineworkspace/execution-runtime"

terraform -chdir=infra/gcp/terraform plan \
  -var-file="$GOOGLE_CLOUD_TFVARS" \
  -out="$TF_PLAN_PATH"
```

Review the plan and obtain the required infrastructure approval before `apply`. No apply is part
of the source setup. Remote state access and state locking must be configured by the operator.

## Service declaration contract

`services` defaults to `{}`. A service is created only after its verified image reference is
provided. Prefer an immutable digest. Each declaration supports port, CPU, memory, scaling,
concurrency, timeout, ingress, plain environment variables, secret references, and explicit
invoker members.

Plain environment values are stored in Terraform state and must never contain secret values.
Declare every referenced secret in `secret_names` and populate its versions out of band. Both the
runtime and deployment identities receive accessor only on those declared secrets.

Ingress and authorization are different controls. `INGRESS_TRAFFIC_ALL` does not make a service
public because this module creates no anonymous invoker grant. Add only named invoker principals
required by the verified call path. Cloudflare-to-Cloud Run authentication must be implemented and
tested before a live dispatch path is enabled.

## Bootstrap outputs

The root outputs the Artifact Registry repository, runtime and deployer service-account emails,
Bitbucket workload identity provider name, and any declared Cloud Run URIs. Use the provider output
to configure keyless Bitbucket authentication only after the trust restriction has been reviewed.
Do not introduce a long-lived service-account key.
