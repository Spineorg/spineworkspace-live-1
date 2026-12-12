# Pinned marketplace build input

Normal Platform verification uses the reviewed projection files committed in this directory:

```sh
node apps/platform/scripts/compile-bindings.mjs --check
```

This read-only command verifies the snapshot; it does **not** fetch or regenerate the external catalog. It checks complete-file hashes, package/index checksums, the declared catalog revision, profile and kind counts, the vendored runtime gate rules, and flags that prohibit installation/execution authority.

`snapshot-lock.json` pins the exact existing Git blobs from `SpineInnovTech/spineworkspace-live-1` commit `ff9f84fefeb09cc0cd1f68551c71a068f6e533a7`. The catalog revision recorded by those projections is `f280b53e8f77b9182da70d585d5a7b2fe9825506`. The lock was calculated from those committed blobs, not produced by the check command. It also pins the independently committed index and vendored runtime rules, so rewriting a profile together with its index checksum does not silently bless a different catalog.

These hashes prove preservation of the repository's reviewed snapshot. They do not independently attest the external catalog's history, freshness, or live provider evidence. The successful result explicitly reports `catalogRegenerated: false` and `providerReadback: "not_observed"`. No catalog records were invented or copied from an old environment to establish this check.

## Intentional catalog regeneration

Regeneration needs a separately authorized local catalog checkout. The compiler never fetches a repository or falls back to a guessed sibling path. The checkout must be a clean Git root at the exact full commit SHA:

```sh
SPINE_MARKETPLACE_ROOT=/absolute/path/to/authorized/catalog \
SPINE_MARKETPLACE_REVISION=<reviewed-full-commit-sha> \
node apps/platform/scripts/compile-bindings.mjs --compile
```

Required source inputs are `lib/catalog-consumer.mjs`, its imports, `marketplace/external/marketplace.json`, `marketplace/internal/{marketplace,domain-packs,skills,workflows}.json`, `marketplace/profiles/{development,customer_zero,external}.json`, and `marketplace/live-status.json`. Runtime gate rules come from this Platform repository's `runtime-binding.mjs`.

Compilation prepares all profile documents before writing outputs. It leaves the reviewed snapshot lock unchanged. Review the actual catalog-source revision, resulting projection diff and runtime gates; only then update the lock's revision, repository-snapshot provenance and SHA-256 file hashes in that same review. Run `--check` afterward. Updating the lock alone is not evidence that an external catalog was regenerated.

The current snapshot has 1083 development listings and 1082 listings in each other profile, with zero installations authorized by recorded evidence. Runtime tenant membership, bindings, approval and readback remain separate requirements.
