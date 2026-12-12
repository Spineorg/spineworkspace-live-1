# Google Cloud execution-runtime foundation evidence

Date: 2026-12-11
Scope: source-controlled architecture, Terraform foundation, and non-publishing CI validation only.

## Decision and boundary

The founder directed Google Cloud to be the project runtime and supplied the more precise target
allocation: Google Cloud is the primary execution runtime; Cloudflare remains edge and control
plane; Neon PostgreSQL remains canonical business truth. The repository's existing identity ADR is
preserved: Clerk is the canonical customer-facing identity provider, Neon Auth is transitional
compatibility, One Auth is the Gateway capability, and One Access remains authorization authority.

The supplied bootstrap operator email is intentionally absent from source. It is not proof of an
authenticated Google Cloud session and is not an infrastructure input.

## Source changes

- `infra/gcp/terraform/`: remote-state-ready Google Cloud root with explicit project, region,
  Bitbucket metadata, secret names, and optional service images.
- `infra/gcp/README.md`: workload allocation, runtime invariants, and first-workload activation gate.
- `docs/canonical/adr/ADR-2026-12-11-01-google-cloud-execution-runtime.md`: target decision,
  amendments, preserved authority, and non-goals.
- `infra/gcp/tests/check-foundation.mjs`: 31 source assertions covering IAM, OIDC, secret, service,
  documentation, identity, and ignore-file boundaries.
- `bitbucket-pipelines.yml`: adds the source check to the existing required non-publishing gates.
- `.gitignore`: excludes Terraform state, plans, local variables, and generated Google Cloud
  credential configuration.
- `docs/CHANGELOG.md`: records proof and the unresolved boundary.

## Verification performed

### Source safety gate

Command:

```sh
node infra/gcp/tests/check-foundation.mjs
```

Result: passed, 31 checks.

The assertions verify the presence of the bounded resources and trust restrictions, empty default
services, required placeholders, and the ADR's identity/data/runtime boundaries. They reject
anonymous invokers, broad Owner/Editor roles, service-account keys, secret versions and values, a
hard-coded bootstrap email, and missing Terraform ignore patterns.

### Terraform syntax

All six `.tf` files were parsed independently with `python-hcl2` 8.2.0:

- `cloud_run.tf`
- `iam.tf`
- `main.tf`
- `outputs.tf`
- `variables.tf`
- `versions.tf`

Result: six files parsed without a syntax error.

This is parser evidence only. It does not replace `terraform fmt`, provider installation,
`terraform validate`, plan review, or Google Cloud API verification.

## Verification not performed

- No Terraform CLI was available. `terraform fmt`, `init`, `validate`, `plan`, and `apply` were not
  run.
- No complete repository checkout was available during source preparation. The full pnpm build,
  test, architecture, deployment-policy, deployment-ownership, and evidence gates were not run
  locally; the existing Bitbucket pipeline remains responsible for them.
- No Google Cloud project, organization, billing, IAM, quota, region, network, or API state was
  inspected.
- No Bitbucket workspace or repository UUID was available, so federation was not tested against a
  real OIDC token.
- No application image was built, scanned, pushed, or deployed.
- No authenticated Cloudflare-to-Cloud Run dispatch, tenant-isolation test, business execution,
  readback, reconciliation, E2E journey, or rollback exercise was run.

## Security and release review

- Secret values, OIDC tokens, service-account keys, state files, plans, and generated credential
  configuration are excluded from source.
- Secret Manager resources contain names and IAM only. Secret versions are populated out of band.
- Runtime and deployment identities are separate. Deployer access is limited to Artifact Registry
  write, Cloud Run administration, use of the runtime identity, and declared secret access.
- The Bitbucket provider restricts issuer, audience, workspace UUID, repository UUID, and branch.
- No anonymous Cloud Run invoker binding is present.
- No production deployer or second production primary was added to deployment ownership.
- The Bitbucket change adds validation only. It does not add a publish step or credential.

## Rollback

Before any apply, rollback is a revert of the source PR. No cloud resources, state, DNS records,
secret versions, application revisions, or database changes were created by this change.

If an operator later applies the root, that separate operation needs its own plan, approval,
evidence, state backup/recovery procedure, and resource-specific rollback. Reverting source alone
will not undo provisioned infrastructure.

## Next gated step

Select one bounded execution workload and provide its real project/region and Bitbucket metadata
through the operator boundary. Validate and plan the foundation without applying application
services. Then implement that workload's deterministic image, binding adapters, authenticated
dispatch, authorization denial tests, acceptance journey, rollback evidence, and deployment
ownership update in a separately reviewed change.

## Amendment, 2026-12-12

Neon Auth is retired. Clerk is the only identity provider, for people and AI hosts alike (founder decision, 12 December 2026), so the "transitional compatibility path" for Neon Auth described above no longer applies.
