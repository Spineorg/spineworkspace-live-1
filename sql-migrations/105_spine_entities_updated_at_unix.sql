-- spine_entities.updated_at is a unix-second bigint.
-- The shared update_updated_at() trigger writes NOW(), which is a
-- timestamptz. The first insert succeeds. The second sync updates the
-- current row and the trigger rejects it, so the same mail or event
-- cannot be reconciled.
-- Other tables that share update_updated_at() keep timestamptz. Only
-- this trigger changes.

CREATE OR REPLACE FUNCTION public.spine_entities_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = EXTRACT(EPOCH FROM clock_timestamp())::bigint;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_spine_entities_updated_at ON public.spine_entities;

CREATE TRIGGER tr_spine_entities_updated_at
BEFORE UPDATE ON public.spine_entities
FOR EACH ROW
EXECUTE FUNCTION public.spine_entities_touch_updated_at();
