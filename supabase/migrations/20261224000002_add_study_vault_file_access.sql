ALTER TABLE public.vault_items
  ADD COLUMN IF NOT EXISTS file_url text;

REVOKE ALL ON TABLE public.vault_items FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, subject, title, description, coin_price, created_at)
  ON TABLE public.vault_items TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_unlocked_vault_item_file_url(p_item_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  request_headers jsonb := coalesce(current_setting('request.headers', true), '{}')::jsonb;
  request_division text := coalesce(request_headers ->> 'x-northstar-division', '');
  request_roll_number text := coalesce(request_headers ->> 'x-northstar-roll-number', '');
  request_device_token text := coalesce(request_headers ->> 'x-northstar-device-token', '');
  credential_role text;
  material_file_url text;
BEGIN
  IF request_division = '' OR request_roll_number = '' OR request_device_token = '' THEN
    RAISE EXCEPTION 'A valid student session is required to open Study Vault materials.'
      USING ERRCODE = '42501';
  END IF;

  SELECT lower(trim(credential.role))
  INTO credential_role
  FROM public."Credentials" AS credential
  WHERE credential.division = request_division
    AND credential.roll_number::text = request_roll_number
    AND (
      credential.current_session_token = request_device_token
      OR credential.secondary_session_token = request_device_token
    )
  FOR SHARE;

  IF NOT FOUND OR coalesce(credential_role, '') <> 'student' THEN
    RAISE EXCEPTION 'A valid student session is required to open Study Vault materials.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.vault_unlocks AS unlock
    WHERE unlock.division = request_division
      AND unlock.roll_number = request_roll_number
      AND unlock.item_id = p_item_id
  ) THEN
    RAISE EXCEPTION 'Unlock this Study Vault material before opening it.'
      USING ERRCODE = '42501';
  END IF;

  SELECT item.file_url
  INTO material_file_url
  FROM public.vault_items AS item
  WHERE item.id = p_item_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Study Vault material not found.'
      USING ERRCODE = 'P0002';
  END IF;

  RETURN material_file_url;
END;
$$;

REVOKE ALL ON FUNCTION public.get_unlocked_vault_item_file_url(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_unlocked_vault_item_file_url(uuid) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
