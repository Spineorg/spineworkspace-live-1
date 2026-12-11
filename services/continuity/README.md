# Continuity Service — D1 Memory Layer

**Role**: Ephemeral conversational memory (sessions, events, checkpoints)
**Technology**: Cloudflare D1 (`env.DB`) + Cloudflare Worker
**Canon Rule**: Nothing written here is canonical truth until promoted.

## Architecture Position

```
Raw AI cognition / User sessions
→ D1 (THIS SERVICE) — ephemeral continuity buffer
→ Triage + Classification (Knowledge Service)
→ Promotion / Governance
→ Postgres (canonical entity truth + knowledge canon)
→ Surface Projection
```

## Endpoints

| Method | Path                                 | Purpose                         |
| ------ | ------------------------------------ | ------------------------------- |
| GET    | `/health`                            | Service health                  |
| POST   | `/v1/continuity/events`              | Append event to session         |
| GET    | `/v1/continuity/sessions`            | List sessions (filterable)      |
| GET    | `/v1/continuity/sessions/:id`        | Read session + all events       |
| POST   | `/v1/continuity/sessions/:id/resume` | Resume session (AI context)     |
| POST   | `/v1/continuity/sessions/:id/close`  | Close session, queue for triage |
| POST   | `/v1/continuity/sessions/:id/triage` | Apply triage decision           |
| POST   | `/v1/continuity/search`              | Search events by content        |
| DELETE | `/v1/continuity/sessions/:id`        | Purge session (GDPR)            |

## Document Model

### SessionEvent (append-only)

- `_id`: `event:{type}:{timestamp}-{rand}`
- `session_id`, `user_id`, `timestamp`, `source`, `content`
- `_exp`: TTL timestamp (auto-purged by cron)

### SessionContainer (mutable index)

- `_id`: `sess:{timestamp}-{rand}`
- `event_count`, `status`, `last_event_at`, `triage_status`
- Updated on every new event

### ContinuityCheckpoint (periodic snapshot)

- `_id`: `checkpoint:{session}:{timestamp}`
- `compressed_state`: JSON summary for fast AI resumption
- `event_range`: [first_event, last_event] IDs

## Tenant Isolation

- Rows are scoped by `tenant_id` inside the D1 database bound as `env.DB`
- Strict separation — no cross-tenant queries

## Triage Integration

When a session closes or reaches `MAX_EVENTS_PER_SESSION`:

1. `triage_status` set to `"pending"`
2. Message sent to `TASKS_QUEUE`
3. Knowledge service (or Triage Bot) picks it up
4. Human approves → `promote_to_knowledge` → sent to Knowledge ingest
5. Human rejects → `retain_ephemeral` or `archive` → stays in D1 until TTL

## Deployment

This service binds Cloudflare **D1** (`env.DB`) exclusively — there are no
CouchDB secrets to set (DECISION 22; the earlier `src/couchdb.ts` client no
longer exists). The D1 binding is declared in `wrangler.toml`
(`[[d1_databases]] binding = "DB"`).

```bash
# No COUCHDB_* / SUPABASE_* secrets — the D1 binding is configured in wrangler.toml.
wrangler deploy
```

CouchDB is not a dependency of this service. Do not set `COUCHDB_*` secrets.
The earlier `src/couchdb.ts` client is gone. See ADR-2026-08-31-02 (three
continuity scopes) and ADR-2026-09-08-02 (AI-continuity grounding + store).
