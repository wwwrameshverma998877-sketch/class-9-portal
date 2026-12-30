-- Allow multiple active portal notices instead of a single row (notice_id = 1).
-- Existing installs already have the table from 20261122000002_add_portal_notices.sql;
-- this migration only relaxes the single-row constraint and replaces the RPC.

-- Drop the old 6-parameter function to avoid ambiguity with the new 7-parameter version
DROP FUNCTION IF EXISTS public.set_portal_notice(text, text, text, text, timestamptz, boolean);

ALTER TABLE public."PortalNotices" DROP CONSTRAINT IF EXISTS "PortalNotices_pkey";

ALTER TABLE public."PortalNotices"
  ADD COLUMN IF NOT EXISTS notice_id uuid NOT NULL DEFAULT gen_random_uuid();

ALTER TABLE public."PortalNotices"
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'portal_notices_notice_id_key'
  ) THEN
    ALTER TABLE public."PortalNotices"
      ADD CONSTRAINT portal_notices_notice_id_key PRIMARY KEY (notice_id);
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'PortalNotices' AND column_name = 'created_at'
  ) THEN
    CREATE INDEX IF NOT EXISTS portal_notices_active_created_idx
      ON public."PortalNotices" (created_at DESC)
      WHERE is_active = true;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.set_portal_notice(
  p_division text,
  p_roll_number text,
  p_access_code text,
  p_notice_text text,
  p_target_at timestamptz,
  p_is_active boolean,
  p_notice_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_notice_id uuid;
BEGIN
  IF NULLIF(trim(p_division), '') IS NULL
     OR NULLIF(trim(p_roll_number), '') IS NULL
     OR NULLIF(trim(p_access_code), '') IS NULL THEN
    RAISE EXCEPTION 'Administrator credentials are required.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public."Credentials" AS credential
    WHERE credential.division = trim(p_division)
      AND credential.roll_number::text = trim(p_roll_number)
      AND upper(trim(credential.access_code)) = upper(trim(p_access_code))
      AND lower(trim(credential.role)) = 'admin'
  ) THEN
    RAISE EXCEPTION 'Only administrators can manage portal notices.'
      USING ERRCODE = '42501';
  END IF;

  IF p_is_active AND length(trim(coalesce(p_notice_text, ''))) = 0 THEN
    RAISE EXCEPTION 'An active notice must include text.'
      USING ERRCODE = '22023';
  END IF;

  IF p_is_active AND char_length(p_notice_text) > 1000 THEN
    RAISE EXCEPTION 'Notice text cannot exceed 1000 characters.'
      USING ERRCODE = '22023';
  END IF;

  IF p_notice_id IS NULL THEN
    INSERT INTO public."PortalNotices" (
      notice_text,
      target_at,
      is_active,
      created_at,
      updated_at
    )
    VALUES (
      CASE WHEN p_is_active THEN trim(p_notice_text) ELSE NULL END,
      CASE WHEN p_is_active THEN p_target_at ELSE NULL END,
      p_is_active,
      now(),
      now()
    )
    RETURNING notice_id INTO v_notice_id;
  ELSE
    UPDATE public."PortalNotices"
    SET notice_text = CASE WHEN p_is_active THEN trim(p_notice_text) ELSE NULL END,
        target_at = CASE WHEN p_is_active THEN p_target_at ELSE NULL END,
        is_active = p_is_active,
        updated_at = now()
    WHERE notice_id = p_notice_id
    RETURNING notice_id INTO v_notice_id;

    IF v_notice_id IS NULL THEN
      RAISE EXCEPTION 'That notice no longer exists.'
        USING ERRCODE = 'P0002';
    END IF;
  END IF;

  RETURN v_notice_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_portal_notice(text, text, text, text, timestamptz, boolean, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_portal_notice(text, text, text, text, timestamptz, boolean, uuid)
  TO anon, authenticated;

NOTIFY pgrst, 'reload schema';