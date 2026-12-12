-- Versioned records in the existing Pipeline-owned D1 Personal memory plane.
-- Legacy personal_memory shapes are deliberately neither adopted nor copied.
-- Content is explicit human input; AI working memory and org truth are excluded.
CREATE TABLE IF NOT EXISTS personal_memory_records (
 id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, principal_id TEXT NOT NULL,
 thread_id TEXT NOT NULL, parent_record_id TEXT, origin_context_key TEXT NOT NULL CHECK(length(origin_context_key)=64), origin_route TEXT NOT NULL,
 title TEXT, content TEXT, created_at TEXT NOT NULL, deleted_at TEXT,
 CHECK((deleted_at IS NULL AND title IS NOT NULL AND content IS NOT NULL) OR (deleted_at IS NOT NULL AND title IS NULL AND content IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_personal_memory_records_owner ON personal_memory_records(tenant_id,workspace_id,principal_id,created_at DESC,id);
CREATE TABLE IF NOT EXISTS personal_memory_commands (
 id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, principal_id TEXT NOT NULL,
 request_key TEXT NOT NULL, request_hash TEXT NOT NULL CHECK(length(request_hash)=64), record_id TEXT NOT NULL,
 operation TEXT NOT NULL CHECK(operation IN ('save','delete')), created_at TEXT NOT NULL,
 UNIQUE(tenant_id,workspace_id,principal_id,request_key)
);
CREATE TRIGGER IF NOT EXISTS personal_memory_commands_no_update BEFORE UPDATE ON personal_memory_commands BEGIN SELECT RAISE(ABORT,'personal_memory_commands_immutable'); END;
CREATE TRIGGER IF NOT EXISTS personal_memory_commands_no_delete BEFORE DELETE ON personal_memory_commands BEGIN SELECT RAISE(ABORT,'personal_memory_commands_immutable'); END;
CREATE TRIGGER IF NOT EXISTS personal_memory_records_no_rewrite BEFORE UPDATE ON personal_memory_records
WHEN NEW.id IS NOT OLD.id OR NEW.tenant_id IS NOT OLD.tenant_id OR NEW.workspace_id IS NOT OLD.workspace_id OR NEW.principal_id IS NOT OLD.principal_id
 OR NEW.thread_id IS NOT OLD.thread_id OR NEW.parent_record_id IS NOT OLD.parent_record_id OR NEW.origin_context_key IS NOT OLD.origin_context_key OR NEW.origin_route IS NOT OLD.origin_route OR NEW.created_at IS NOT OLD.created_at
 OR OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NULL OR NEW.title IS NOT NULL OR NEW.content IS NOT NULL
BEGIN SELECT RAISE(ABORT,'personal_memory_record_immutable'); END;
