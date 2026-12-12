# Spine Dev MCP

Free-model development connector for SpineWorkspace. Registry entry: `dev-mcp` in
`config/capabilities/mcp-global.json` (state `registered`: implemented, not deployed).

## Shape

```
MCP client (Claude Code, Cursor, Lovable, …)
  → authenticated ingress (One Auth session; One Access grants dev:read / dev:write)
  → MCP Pool  (binding DEV_MCP; capability routing)         POST /invoke
  → Spine Dev MCP Worker (this service; no public route)    POST /mcp
       ├─ policy: tenant allowlist, permission tier, repository allowlist,
       │          dev-branch prefix, denied paths, secret scrubbing, audit
       ├─ free models: model-gateway FreeModelRouter (OpenRouter :free, Ollama,
       │          declared-free OpenAI-compatible endpoints; never a paid fallback)
       ├─ read-only deployment state: Cloudflare, Vercel
       └─ sandboxed runner (container)                       POST /v1/<op>
              checkouts, patches, allowlisted checks, dev-branch pushes, pull requests
```

The Worker never runs a shell command. The runner runs fixed command arrays only: no shell,
and never a command a model wrote.

## Tools

| Tool                                                                               | Capability             | Tier   |
| ---------------------------------------------------------------------------------- | ---------------------- | ------ |
| `repo_list`, `repo_branches`, `repo_tree`, `code_search`                           | `dev.repo.discover`    | read   |
| `file_read`                                                                        | `dev.code.read`        | read   |
| `patch_propose` (task → context → free model → diff, checked against the base)     | `dev.code.edit`        | read   |
| `patch_apply`                                                                      | `dev.code.edit`        | write  |
| `branch_create`, `commit_push`                                                     | `dev.git.action`       | write  |
| `pull_request_create` (draft, for human review)                                    | `dev.git.action`       | review |
| `checks_run` (lint, typecheck, test, build of one package)                         | `dev.checks.run`       | write  |
| `model_free_list`, `model_free_chat`                                               | `dev.model.free_infer` | read   |
| `lovable_projects` (Spine's paired Lovable records)                                | `dev.lovable.inspect`  | read   |
| `deploy_status` (Cloudflare, Vercel; Replit and Lovable answer unsupported)        | `dev.deploy.inspect`   | read   |
| `design_read` (packages/design-system, packages/ui; Figma summary when configured) | `dev.design.inspect`   | read   |
| `deploy_manifest_prepare` (manifest and rollback plan; deploys nothing)            | `dev.manifest.prepare` | read   |

`read` needs `dev:read`; `write` and `review` need `dev:write`. No tool merges, deletes a
branch, force-pushes or deploys. Production deployment stays with the release authority after
human approval.

## Security

- **Identity.** Comes only from the ingress (headers on `/mcp`, `context` on `/invoke`).
  `/mcp` also requires `x-dev-mcp-ingress` to equal `DEV_MCP_INGRESS_SECRET`.
- **Tenants.** Isolated by `DEV_ALLOWED_TENANTS`. An empty list means no tenant may use Dev MCP.
- **Repositories.** Limited to `DEV_REPO_ALLOWLIST`. Writes go only to branches starting with
  `DEV_BRANCH_PREFIX`, never to a default branch.
- **Denied paths.** These are never read or changed:
  - `.env*` and `.dev.vars*`
  - keys and certificates
  - `.npmrc` and `.netrc`
  - `.git/`
  - `.github/`, `.husky/` and `.circleci/`
  - anything under `secret/` or `secrets/`
- **Patches.** Binary patches, symbolic links and submodules are refused. A proposed patch may
  only touch the files it was given.
- **The runner.** Commits only files changed by validated patches, so build output stays out.
  Child processes run with a minimal environment that has no runner secrets.
- **Secret scrubbing.** Credential-shaped values (GitHub, OpenRouter and similar keys, JWTs,
  bearer headers, URL credentials) are removed from every result before it reaches a client or
  a model.
- **Audit.** Every call records tenant, user, tool, tier, outcome, duration and a SHA-256 of the
  arguments (not the arguments) to the log, and to D1 when `AUDIT_DB` is bound.
- **Credentials.** All credentials are Worker or runner secrets. None is returned to clients or
  sent to models.

## Configuration

Worker variables are in `wrangler.toml`. Set these Worker secrets with `wrangler secret put`:

- `DEV_MCP_INGRESS_SECRET`
- `DEV_RUNNER_SECRET`
- `OPENROUTER_API_KEY`
- `CLOUDFLARE_API_TOKEN` (Workers Scripts: Read)
- `VERCEL_TOKEN` and `FIGMA_ACCESS_TOKEN` (optional)

Runner environment:

- `RUNNER_SECRET`
- `RUNNER_WORKSPACE`
- `RUNNER_REPOS`, as JSON: `{"owner/name": {"source": "/path/to/clone"}}`
- `RUNNER_BRANCH_PREFIX`
- **Source providers.** Bitbucket is canonical; GitHub is the mirror. Canonical repository
  operations (`pr_create`, `pipelines_*`, `pipeline_trigger`) require a Bitbucket credential and
  **fail closed** when it is absent — they never fall back to GitHub. A repository is treated as a
  GitHub mirror only when it is listed in `RUNNER_MIRROR_REPOS`, and a mirror may open distribution
  pull requests and read build status but cannot trigger delivery.
  Configuration: `DEV_SOURCE_PROVIDER` (bitbucket default), `BITBUCKET_ACCESS_TOKEN` or
  `BITBUCKET_API_TOKEN` + `BITBUCKET_USERNAME`, `BITBUCKET_WORKSPACE`, `RUNNER_MIRROR_REPOS`.
  App Passwords are deprecated and unsupported.
- `GITHUB_TOKEN`: a fine-grained token or GitHub App installation token limited to the
  allowlisted repositories, with Contents (read and write) and Pull requests (read and write)
- `PORT`

## Connecting

Dev MCP has no public endpoint until its deployment is approved. Until then:

- **Local (verified).** Run the acceptance harness, which drives the real handler and runner:

  ```bash
  NODE_USE_ENV_PROXY=1 node_modules/.bin/tsx services/dev-mcp/scripts/acceptance.ts --source . --workspace /tmp/devmcp-work --branch dev-mcp/example --prefix dev-mcp/ --out /tmp/devmcp-evidence.json
  ```

- **Through the MCP Pool.** Once `DEV_MCP` is bound, call
  `POST /invoke {"capability":"dev.code.read","args":{"tool":"file_read","arguments":{…}},"context":{"tenantId":"…","userId":"…","devPermissions":["dev:read"]}}`.
- **MCP clients (Claude Code, Cursor, Lovable).** These need the proposed ingress
  `https://gateway.spineworkspace.com/api/v1/dev-mcp/mcp`. It must authenticate the person
  with One Auth, take `dev:*` from One Access, and forward identity and the ingress secret. It
  is not built yet. Lovable can add a custom MCP server only once that URL is live; Lovable's
  own AI agent stays Lovable's own, because Dev MCP gives it tools, not a model.

## First deployment (needs approval)

1. Provision the runner container with `RUNNER_*` and a least-privilege `GITHUB_TOKEN`.
2. Deploy `spineworkspace-dev-mcp`, set its secrets and `DEV_ALLOWED_TENANTS`, and record it as
   a release unit in `config/deployments/deployment-ownership.json`.
3. Add `[[services]] binding = "DEV_MCP" service = "spineworkspace-dev-mcp"` to the MCP Pool and
   release the Pool.
4. Build and release the Gateway ingress route, then move the registry entry to `available`.
