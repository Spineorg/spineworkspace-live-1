# Agents

## `spine-guide` (Python Google ADK / Engineering Delivery Copilot)

The canonical `spine-guide` Python agent (`uv` / `hatchling`, outside the pnpm workspace) is maintained at [`services/spine-guide/`](../services/spine-guide/) rather than duplicated here.

Why it lives in `services/spine-guide/`:
- It uses repository-relative `SPINE_REPOSITORY_ROOT` resolution (hardened after the Dec 11 snapshot).
- It carries `service.json` and is registered in `contracts/service-management.ts` and `config/infrastructure/estate.json`.
- `tests/consolidation.test.mjs` verifies that `services/spine-guide` remains repository-relative, registered, and free of `.env` files.

Run tests with `uv`:

```bash
cd services/spine-guide && uv sync && uv run pytest
```
