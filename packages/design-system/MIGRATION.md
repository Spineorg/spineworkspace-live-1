# Migration to Standalone Repo

The design system has been extracted to a standalone repository: **SpineInnovTech/design-system**

## Current State

- **Local package:** `packages/design-system` (workspace:*)
- **Standalone repo:** `https://github.com/SpineInnovTech/design-system`
- **npm package:** `@spineworkspace/design-system` (to be published)

## For Development (Current)

Continue using the workspace package:

```json
{
  "dependencies": {
    "@spineworkspace/design-system": "workspace:*"
  }
}
```

## For Production (After npm publish)

1. Publish the standalone repo to npm:

```bash
cd /tmp/design-system  # or clone SpineInnovTech/design-system
pnpm publish --access public
```

2. Update monorepo to use npm:

```bash
# Remove workspace reference
pnpm remove @spineworkspace/design-system

# Install from npm
pnpm add @spineworkspace/design-system@latest
```

3. Update `pnpm-workspace.yaml` to exclude the local package (optional):

```yaml
packages:
  - "apps/*"
  - "packages/*"
  - "!packages/design-system"  # Exclude after migration
```

## Keeping in Sync

Until fully migrated, keep the local package in sync:

```bash
# From monorepo root
cp -r /tmp/design-system/src/* packages/design-system/src/
# Or pull from the standalone repo
git -C /tmp/design-system pull
cp -r /tmp/design-system/src/* packages/design-system/src/
```

## CI/CD

The standalone repo has its own CI that publishes to npm on push to `main`. The monorepo will automatically get updates via `pnpm update @spineworkspace/design-system`.
