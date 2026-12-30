-- The original PortalNotices table used a smallint notice_id defaulting to 1.
-- Convert that legacy column to UUIDs before allowing multiple notice rows.
ALTER TABLE public."PortalNotices"
  DROP CONSTRAINT IF EXISTS portal_notices_notice_id_key;

ALTER TABLE public."PortalNotices"
  DROP CONSTRAINT IF EXISTS "PortalNotices_pkey";

ALTER TABLE public."PortalNotices"
  ALTER COLUMN notice_id DROP DEFAULT;

DO $$
DECLARE
  v_constraint_name text;
BEGIN
  FOR v_constraint_name IN
    SELECT constraint_row.conname
    FROM pg_constraint AS constraint_row
    WHERE constraint_row.conrelid = 'public."PortalNotices"'::regclass
      AND constraint_row.contype = 'c'
      AND (
        SELECT column_row.attnum
        FROM pg_attribute AS column_row
        WHERE column_row.attrelid = constraint_row.conrelid
          AND column_row.attname = 'notice_id'
      ) = ANY(constraint_row.conkey)
  LOOP
    EXECUTE format(
      'ALTER TABLE public."PortalNotices" DROP CONSTRAINT %I',
      v_constraint_name
    );
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'PortalNotices'
      AND column_name = 'notice_id'
      AND data_type <> 'uuid'
  ) THEN
    ALTER TABLE public."PortalNotices"
      ALTER COLUMN notice_id TYPE uuid USING gen_random_uuid();
  END IF;
END $$;

ALTER TABLE public."PortalNotices"
  ALTER COLUMN notice_id SET DEFAULT gen_random_uuid(),
  ALTER COLUMN notice_id SET NOT NULL;

ALTER TABLE public."PortalNotices"
  ADD CONSTRAINT portal_notices_notice_id_key PRIMARY KEY (notice_id);

ALTER TABLE public."PortalNotices" ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON TABLE public."PortalNotices" TO anon, authenticated;

DROP POLICY IF EXISTS portal_notices_read_active ON public."PortalNotices";
CREATE POLICY portal_notices_read_active
  ON public."PortalNotices"
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

NOTIFY pgrst, 'reload schema';
