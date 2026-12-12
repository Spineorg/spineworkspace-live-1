# @spineworkspace/projection-contracts

Projection contracts for SpineWorkspace workbench views: per-domain projection responses, invalidation and freshness,
promotion, access tiers, and coverage and readiness.

```bash
npm install @spineworkspace/projection-contracts
```

A projection is a read model the Gateway computes for a signed-in member. These types describe its shape and its
freshness; they do not compute it in the browser.
