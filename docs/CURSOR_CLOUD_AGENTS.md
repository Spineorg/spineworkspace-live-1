# Cursor Cloud Agent setup

## Repository role

Cursor Cloud Agents may execute isolated engineering tasks in cloud VMs, while Bitbucket Cloud remains the authoritative engineering repository and Bitbucket Pipelines remains the validation gate. Cursor Origin and GitHub are distribution/synchronization surfaces where explicitly configured; they are not additional authoritative copies.

The supplied Cursor capability brief is environment context, not account verification. No Cursor repository, subscription limit, connected Bitbucket workspace, Jira integration, or active agent session has been observed from this setup.

## Environment contract

`.cursor/environment.json` uses Cursor's published environment schema:

- `.cursor/Dockerfile` builds the Node.js 22 workspace and installs Playwright Chromium.
- `install` installs workspace dependencies and builds all targets.
- `start` opens the Platform Console on port 3000.
- `agentCanUpdateSnapshot` is `false`, keeping the base environment version-controlled.

Default execution uses development-only memory stores and synthetic previews. No production database URL, OAuth grant, customer record, SSH key, administrative cloud credential, or payment credential is included.

`.cursor/docker-compose.yml` defines optional `persistent-preview` services for PostgreSQL, MySQL, and S3-compatible MinIO. These services are not started by the default environment. Local development passwords must be supplied through the agent environment's secret configuration, never committed. The MinIO image tag is pinned; registry availability was not verified during this setup.

## Initial agent assignments

Start with three logical concurrent assignments to establish branch isolation, usage limits, and merge behavior:

| Assignment | Responsibility | Expected output |
| --- | --- | --- |
| Fabric and Mapping Studio | Persistent registry configuration and migration previews | One scoped pull request |
| Workspace and Agentic Home | Workbench, Twin interactions, and accessible UX | One scoped pull request |
| Integration and QA | Category bindings, tenant isolation, security, and end-to-end verification | One scoped pull request |

These are proposed assignments only. No branch, agent session, or pull request was created by this configuration.

## Validation and approval flow

1. A Jira work item defines the task and authorized repository.
2. A Cursor Cloud Agent creates an isolated branch and implementation proposal.
3. The agent runs build, tests, browser checks, dependency audit, and evidence generation.
4. Bitbucket Pipelines repeats runtime and release-evidence validation.
5. When Verify SpineWorkspace succeeds on the pull request head, a GitHub App approves that pull request and enables squash auto-merge. Drafts, merge conflicts, and any pull request that changes `.github/workflows/` stay open for a person.
6. A merged pull request still follows the existing deployment plan and readback flow. Merging is not deployment approval.

Agent execution is not release approval, a pull request is not production evidence, and a successful cloud build is not provider reconciliation.

## Repository reconciliation

Bitbucket remains authoritative. The existing manual `mirror-github` pipeline can reconcile the verified tree into GitHub with remote ancestry preserved. Cursor Origin synchronization must not silently overwrite Bitbucket, GitHub, or Replit state. Any future Cursor-to-Bitbucket synchronization requires an explicit authority and conflict-resolution contract before activation.
