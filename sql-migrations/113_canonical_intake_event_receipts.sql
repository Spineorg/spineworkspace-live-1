-- Admitted Pipeline events: one atomic canonical write and immutable receipt.
-- PostgreSQL only; requires 080/081/089/106. Never apply to the D1 edge cache.
-- Legacy callers retain their existing path. Admitted events must use this
-- function so event replay never creates another canonical or projection version.
--
-- public.spine_entities.id is UUID where the table predates 080 (001 created it;
-- 080's CREATE TABLE IF NOT EXISTS never replaced it — this is production) and
-- TEXT where 080 created it. The receipt follows the owner's actual key type;
-- the owner's key is never converted.
DO $$
DECLARE
  v_entity_key TEXT;
BEGIN
  SELECT format_type(a.atttypid, a.atttypmod) INTO v_entity_key
    FROM pg_attribute a
   WHERE a.attrelid = 'public.spine_entities'::regclass AND a.attname = 'id' AND NOT a.attisdropped;
  IF v_entity_key IS NULL OR v_entity_key NOT IN ('uuid', 'text') THEN
    RAISE EXCEPTION 'canonical_intake_entity_key_unsupported: %', coalesce(v_entity_key, 'missing');
  END IF;
  EXECUTE format($ddl$
    CREATE TABLE IF NOT EXISTS spine.canonical_intake_events (
      tenant_id TEXT NOT NULL REFERENCES platform.tenants(id),
      event_id TEXT NOT NULL CHECK (event_id ~ '^[a-f0-9]{64}$'),
      event_hash TEXT NOT NULL CHECK (event_hash ~ '^[a-f0-9]{64}$'),
      workspace_id TEXT NOT NULL CHECK (length(trim(workspace_id)) BETWEEN 1 AND 256),
      canonical_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id %s NOT NULL REFERENCES public.spine_entities(id),
      entity_version INTEGER NOT NULL CHECK (entity_version > 0),
      timeline_id TEXT NOT NULL REFERENCES public.spine_timeline(id),
      projection_id UUID NOT NULL REFERENCES spine.entities(id),
      projection_version INTEGER NOT NULL CHECK (projection_version > 0),
      outbox_id TEXT NOT NULL UNIQUE,
      promotion_event JSONB NOT NULL CHECK (jsonb_typeof(promotion_event) = 'object'),
      committed_at TEXT NOT NULL,
      PRIMARY KEY (tenant_id, event_id)
    )$ddl$, v_entity_key);
END $$;

CREATE OR REPLACE FUNCTION spine.reject_intake_receipt_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'canonical_intake_receipt_immutable';
END;
$$;
DROP TRIGGER IF EXISTS canonical_intake_receipt_immutable ON spine.canonical_intake_events;
CREATE TRIGGER canonical_intake_receipt_immutable
  BEFORE UPDATE OR DELETE ON spine.canonical_intake_events
  FOR EACH ROW EXECUTE FUNCTION spine.reject_intake_receipt_mutation();

CREATE OR REPLACE FUNCTION spine.write_canonical_intake_event(
  p_tenant_id TEXT, p_workspace_id TEXT, p_event_id TEXT, p_event_hash TEXT,
  p_outbox_id TEXT, p_payload JSONB
) RETURNS TABLE(event_receipt JSONB, replayed BOOLEAN)
LANGUAGE plpgsql AS $$
DECLARE
  v_receipt spine.canonical_intake_events;
  v_projection spine.entities;
  v_canonical_id TEXT := p_payload ->> 'canonical_id';
  v_type TEXT := p_payload ->> 'entity_type';
  v_entity_id public.spine_entities.id%TYPE := gen_random_uuid();
  v_timeline_id TEXT := gen_random_uuid()::text;
  v_version INTEGER;
  v_current_count INTEGER;
  v_operation TEXT;
  v_now INTEGER := floor(extract(epoch FROM clock_timestamp()))::integer;
  v_written_at TEXT := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  IF p_event_id IS NULL OR p_event_id !~ '^[a-f0-9]{64}$'
    OR p_event_hash IS NULL OR p_event_hash !~ '^[a-f0-9]{64}$'
    OR p_workspace_id IS NULL OR length(trim(p_workspace_id)) NOT BETWEEN 1 AND 256
    OR p_payload ->> 'tenant_id' IS DISTINCT FROM p_tenant_id
    OR v_canonical_id IS NULL OR length(v_canonical_id) = 0
    OR p_outbox_id IS NULL OR p_outbox_id !~ '^intake-[a-f0-9]{64}$'
    OR jsonb_typeof(p_payload -> 'data') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'canonical_intake_identity_invalid';
  END IF;

  -- Event first, then canonical identity: duplicates and distinct concurrent
  -- events for an absent canonical row have the same lock order.
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array('intake', p_tenant_id, p_event_id)::text, 0));
  SELECT * INTO v_receipt FROM spine.canonical_intake_events
    WHERE tenant_id = p_tenant_id AND event_id = p_event_id;
  IF FOUND THEN
    IF v_receipt.event_hash IS DISTINCT FROM p_event_hash
      OR v_receipt.workspace_id IS DISTINCT FROM p_workspace_id
      OR v_receipt.canonical_id IS DISTINCT FROM v_canonical_id
      OR v_receipt.outbox_id IS DISTINCT FROM p_outbox_id THEN
      RAISE EXCEPTION 'canonical_intake_event_conflict';
    END IF;
    RETURN QUERY SELECT to_jsonb(v_receipt), true;
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array('canonical', p_tenant_id, v_canonical_id)::text, 0));
  SELECT count(*) INTO v_current_count FROM public.spine_entities
    WHERE tenant_id = p_tenant_id AND canonical_id = v_canonical_id AND valid_until IS NULL;
  IF v_current_count > 1 THEN RAISE EXCEPTION 'canonical_intake_ambiguous_current_version'; END IF;
  SELECT coalesce(max(version), 0) + 1 INTO v_version FROM public.spine_entities
    WHERE tenant_id = p_tenant_id AND canonical_id = v_canonical_id;
  v_operation := CASE WHEN v_version = 1 THEN 'insert' ELSE 'update' END;

  UPDATE public.spine_entities SET valid_until = v_now, updated_at = v_now
    WHERE tenant_id = p_tenant_id AND canonical_id = v_canonical_id AND valid_until IS NULL;
  INSERT INTO public.spine_entities (
    id, canonical_id, entity_type, tenant_id, version, name, status, schema_version,
    domain, industry, role, department, payload, canonical_fields, field_resolutions,
    mapping_version_id, mapping_version_hash, source_connector, source_record_id,
    evidence_refs, valid_from, valid_until, created_at, updated_at
  ) VALUES (
    v_entity_id, v_canonical_id, v_type, p_tenant_id, v_version,
    p_payload ->> 'name', p_payload ->> 'status', '6.1',
    p_payload ->> 'domain', p_payload ->> 'industry', p_payload ->> 'role', p_payload ->> 'department',
    (p_payload -> 'data')::text, p_payload -> 'canonical_fields', p_payload -> 'field_resolutions',
    p_payload ->> 'mapping_version_id', p_payload ->> 'mapping_version_hash',
    p_payload ->> 'source_connector', p_payload ->> 'source_record_id',
    (p_payload -> 'evidence_refs')::text, v_now, NULL, v_now, v_now
  );
  INSERT INTO public.spine_timeline (
    id, tenant_id, entity_canonical_id, entity_type, entity_version,
    event_type, operation, actor_type, actor_id, actor_connector,
    evidence_refs, correlation_id, payload, timestamp
  ) VALUES (
    v_timeline_id, p_tenant_id, v_canonical_id, v_type, v_version,
    CASE WHEN v_operation = 'insert' THEN 'created' ELSE 'updated' END,
    CASE WHEN v_operation = 'insert' THEN 'insert' ELSE 'append' END,
    'pipeline', p_payload ->> 'actor_id', p_payload ->> 'source_connector',
    (p_payload -> 'evidence_refs')::text, p_payload ->> 'correlation_id',
    jsonb_build_object('intake_event_id', p_event_id, 'intake_event_hash', p_event_hash,
      'workspace_id', p_workspace_id, 'data', p_payload -> 'data')::text, v_now
  );

  -- The actual Workbench owner write is in this transaction. A failure rolls
  -- back the canonical version and audit too; no response-only success.
  SELECT * INTO v_projection FROM spine.write_entity(
    p_tenant_id, v_canonical_id, v_type, p_payload ->> 'name', p_payload ->> 'status',
    p_payload ->> 'domain', p_payload ->> 'industry',
    jsonb_build_object('workspace_id', p_workspace_id), p_payload -> 'data',
    jsonb_build_object('source_record_id', p_payload ->> 'source_record_id'),
    jsonb_build_object('source', p_payload ->> 'source_connector', 'source_id', p_payload ->> 'source_record_id'),
    'pipeline', p_payload ->> 'actor_id', p_payload ->> 'correlation_id'
  );

  INSERT INTO spine.canonical_intake_events (
    tenant_id, event_id, event_hash, workspace_id, canonical_id, entity_type,
    entity_id, entity_version, timeline_id, projection_id, projection_version,
    outbox_id, promotion_event, committed_at
  ) VALUES (
    p_tenant_id, p_event_id, p_event_hash, p_workspace_id, v_canonical_id, v_type,
    v_entity_id, v_version, v_timeline_id, v_projection.id, v_projection.version,
    p_outbox_id, jsonb_build_object('event', 'spine.written', 'tenant_id', p_tenant_id,
      'entity_id', v_canonical_id, 'entity_type', v_type, 'name', p_payload ->> 'name',
      'source', coalesce(p_payload ->> 'source_connector', 'pipeline'),
      'data', p_payload -> 'data', 'written_at', v_written_at), v_written_at
  ) RETURNING * INTO v_receipt;
  RETURN QUERY SELECT to_jsonb(v_receipt), false;
END;
$$;
