# Cloudflare deployment

Live Workers are redeployed in place under their live names with `tools/deploy-worker.mjs`. See [docs/WORKER_DEPLOYS.md](../../docs/WORKER_DEPLOYS.md) and ADR-2026-12-18-04. The files in this directory declare the future `spine-platform*` Workers, which no deploy uses yet.

The Wrangler files are declarations, not provisioned infrastructure. Replace the placeholder D1 and KV resource IDs before any deployment. The deploy hook refuses to proceed when placeholders remain and `RUN_CLOUDFLARE_DEPLOY=1`.

## Provision development resources

```bash
npx wrangler d1 create spine_development
npx wrangler kv namespace create SPINE_KV
npx wrangler queues create spine-development-events
```

Copy the returned resource IDs into `wrangler.sandbox.toml` and `wrangler.toml`, or generate environment-specific files from your secret manager. Do not commit production resource IDs if they are confidential.

## Validate

```bash
node tools/cloudflare-validate.mjs
```

For an actual deployment, set `RUN_CLOUDFLARE_DEPLOY=1`. The validator will fail while placeholders remain. Health and readiness must be observed through the service endpoints, not inferred from a successful Wrangler deployment.
