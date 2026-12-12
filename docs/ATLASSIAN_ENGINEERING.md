# Atlassian engineering setup

## Scope

This repository now includes the repository-side setup for an Atlassian-centered engineering operating model:

- Jira manages engineering work items.
- Confluence maintains architecture and operational knowledge.
- Bitbucket maintains source, branches, commits, and pull requests.
- Bitbucket Pipelines validates build, tests, dependency security, agent skills, release evidence, Replit configuration, and deployment dry-runs.
- GitHub remains a manually reconciled distribution mirror.
- Jira Coding Agent and external coding runtimes remain separately authorized execution surfaces.

The supplied Atlassian environment brief is treated as environment context, not as independently observed evidence from this repository. No Jira issue, agent session, provider OAuth grant, or live synchronization was created during this setup.

## Category and object discovery

The Mapping Studio category registry now declares:

| Provider | Category | Resource types |
| --- | --- | --- |
| Jira | Project Management | Task, Epic, Story, Defect, Sprint, Project |
| Jira Product Discovery | Project Management | Idea, Opportunity, Priority, Roadmap |
| Bitbucket | Engineering | Repository, Branch, Commit, Pull Request, Release |
| Bitbucket Pipelines | CI/CD | Pipeline, Build, Test, Deployment, Execution |
| Confluence | Knowledge Management | Page, Document, Decision, Specification |
| Rovo | AI Hosts | Agent Session, Proposal, Outcome |

Declared bindings expose Jira `key`, `summary`, `status.name`, `assignee.accountId`, `updated`, Bitbucket `hash`, `message`, `author.raw`, `date`, `repository.full_name`, Pipeline `uuid`, `build_number`, `state.result.name`, `target.hash`, Confluence `id`, `title`, `status`, `version.number`, `space.key`, and Product Discovery idea metadata. These are repository declarations, not live provider schema readback.

Rovo and Jira Coding Agent have no provider binding. `agent_session`, `proposal`, and `outcome` remain `metadata_required` until entitlement, Rovo credit availability, repository connection, and invocation capabilities are verified.

## Bitbucket Pipelines

`bitbucket-pipelines.yml` defines two parallel validation steps:

1. Install, build, and run the full workspace test suite.
2. Audit dependencies and validate agent skills, release drift, SBOM, Replit configuration, and deployment dry-run state.

`RUN_SECRET_BIND=1` enables the existing Infisical resolver when configured. No credentials are stored in the pipeline file. The pipeline does not claim that any previous gate failure is resolved; a green pipeline must be observed independently.

## GitHub Actions and Docker runtime validation

`.github/workflows/ci.yml` now installs from the frozen lockfile, runs the moderate-or-higher dependency audit, builds and tests the workspace, validates skill bindings, release drift, SBOM, deployment flows, Replit contracts, and the GCP foundation. A separate `docker-smoke` job builds a disposable production-like MySQL/Platform Compose stack, runs migrations inside the runtime, verifies liveness and the expected unauthenticated-readiness refusal, checks migrated tables, uploads sanitized runtime logs, and removes containers and volumes.

`docker-smoke` is also available as a manual Bitbucket Pipelines step. It uses only `infra/docker/.env.ci.example` synthetic values and never reads `infra/docker/.env.production`. The current sandbox has no Docker CLI, so local validation is limited to YAML, CI contract tests, build, tests, and migration bundle checks. Actual GitHub-hosted or Bitbucket runner execution is not claimed until independently observed.

The runtime image now includes `packages/database/dist/migrate.js`, allowing `RUN_DB_MIGRATE=1 RUNTIME_PROFILE=development node packages/database/dist/migrate.js` to execute inside the container. The manual `buildx-cloud` publication step uses `infra/docker/Dockerfile.node` rather than the development root Dockerfile and keeps registry publication separate from deployment.

## Manual GitHub reconciliation

The `mirror-github` custom pipeline is manual and represents the release approval boundary. It:

1. Fetches GitHub `main`.
2. Merges remote ancestry with `--allow-unrelated-histories -s ours`, retaining the verified Bitbucket tree and preserving history.
3. Pushes with an authorization header rather than credentials in the repository URL.

The manual mirror step does not deploy applications, activate production infrastructure, grant agent authority, or imply provider reconciliation. `GITHUB_TOKEN` must have Contents Read and Write for the target repository and must never be printed.

## Multi-platform Buildx Cloud publication

The manual `buildx-cloud` pipeline builds `linux/amd64` and `linux/arm64` images using Docker Build Cloud and pushes the resulting image tag. Required deployment variables are `DOCKER_ACCOUNT`, `CLOUD_BUILDER_NAME`, `DOCKER_ACCESS_TOKEN`, and the built-in `BITBUCKET_REPO_SLUG`. The access token is read through `--password-stdin` and is never printed or committed.

The pipeline uses `BITBUCKET_REPO_SLUG` as the default image name. Set `DOCKER_IMAGE_NAME` when a fully qualified registry path is required. The cloud builder is created only when missing; an existing builder is selected with `docker buildx use`.

This is a registry publication step, not application deployment. It requires a manual trigger and does not start containers, activate production infrastructure, or establish provider reconciliation. Docker CLI and Buildx are unavailable in this sandbox, so no builder login, image build, or registry push was executed here.

### Docker Build Cloud callback allowlist

`infra/atlassian/integrations.json` allowlists `https://gateway.docker.com/callback` for `https://spineworkspace.atlassian.net` under the Docker Build Cloud integration. Use this exact callback URL in the corresponding Docker/Bitbucket OAuth configuration. The declaration allows admin configuration only: `oauthCompleted` is `false`, the connection state is `not_connected`, and readback remains `not_observed`. No OAuth session, token exchange, or successful callback was verified.

## Customer Zero — Engineering & Delivery

The initial Engineering & Delivery discovery contract connects:

- Jira work items to engineering tasks and objectives.
- Bitbucket commits and pull requests to implementation evidence.
- Pipeline executions to validation and release-readiness evidence.
- Confluence pages to architecture and decision context.
- Product Discovery ideas to priorities and roadmap context.
- Rovo sessions to proposals only after entitlement and invocation verification.

Eligible future KPI definitions include deployment frequency, build success rate, pull request cycle time, engineering lead time, change failure rate, release readiness, and repository synchronization lag. Each KPI remains `mapping_required` until authorized records, historical coverage, formulas, freshness, and lineage are available.

A governed loop may later connect a Jira work item to a coding-agent proposal, Bitbucket pull request, pipeline observation, Jira status update, independent readback, and KPI refresh. No part of that loop is currently executed.
