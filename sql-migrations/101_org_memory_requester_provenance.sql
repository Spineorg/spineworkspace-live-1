-- Migration 101: requester provenance on org_memory (G-41 separation of duties)
--
-- A staged organizational-memory candidate must record WHO requested its
-- promotion so the review surface can enforce reviewer != requester
-- server-side. Without these columns the decision endpoint could only
-- conventionally separate requester from reviewer.
--
-- requested_by    — the originator identity (user/agent/source that produced
--                   the promoted content).
-- requested_at    — when promotion was requested (the source event's time).
-- request_source  — the channel ("spine.written", "execution_memory",
--                   "memory.write", ...).
-- request_reason  — the promoter's rationale (signals that qualified it).

ALTER TABLE org_memory ADD COLUMN requested_by TEXT;
ALTER TABLE org_memory ADD COLUMN requested_at TEXT;
ALTER TABLE org_memory ADD COLUMN request_source TEXT;
ALTER TABLE org_memory ADD COLUMN request_reason TEXT;
