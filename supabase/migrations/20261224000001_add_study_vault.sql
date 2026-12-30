CREATE TABLE IF NOT EXISTS public.vault_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject text NOT NULL CHECK (length(trim(subject)) BETWEEN 1 AND 100),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '',
  coin_price integer NOT NULL DEFAULT 0 CHECK (coin_price >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vault_items_subject_title_idx
  ON public.vault_items (subject, title);

CREATE TABLE IF NOT EXISTS public.vault_unlocks (
  division text NOT NULL,
  roll_number text NOT NULL,
  item_id uuid NOT NULL REFERENCES public.vault_items (id) ON DELETE CASCADE,
  coins_paid integer NOT NULL CHECK (coins_paid >= 0),
  unlocked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (division, roll_number, item_id)
);

ALTER TABLE public.vault_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vault_unlocks ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.vault_items, public.vault_unlocks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.vault_items, public.vault_unlocks TO anon, authenticated;

DROP POLICY IF EXISTS vault_items_select ON public.vault_items;
CREATE POLICY vault_items_select
  ON public.vault_items
  FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS vault_unlocks_select_own ON public.vault_unlocks;
CREATE POLICY vault_unlocks_select_own
  ON public.vault_unlocks
  FOR SELECT
  TO anon, authenticated
  USING (
    division = (coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-division')
    AND roll_number = (coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-roll-number')
    AND EXISTS (
      SELECT 1
      FROM public."Credentials" AS credential
      WHERE credential.division = vault_unlocks.division
        AND credential.roll_number::text = vault_unlocks.roll_number
        AND (
          credential.current_session_token =
            coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-device-token'
          OR credential.secondary_session_token =
            coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-device-token'
        )
        AND lower(trim(credential.role)) = 'student'
    )
  );

CREATE OR REPLACE FUNCTION public.unlock_vault_item(p_item_id uuid)
RETURNS jsonb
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
  item_price integer;
  wallet_balance integer;
  updated_balance integer;
BEGIN
  IF request_division = '' OR request_roll_number = '' OR request_device_token = '' THEN
    RAISE EXCEPTION 'A valid student session is required to unlock Study Vault materials.'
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
    RAISE EXCEPTION 'A valid student session is required to unlock Study Vault materials.'
      USING ERRCODE = '42501';
  END IF;

  SELECT item.coin_price
  INTO item_price
  FROM public.vault_items AS item
  WHERE item.id = p_item_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Study Vault material not found.'
      USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(request_division || ':' || request_roll_number)::bigint);

  INSERT INTO public.coin_wallets (division, roll_number, balance)
  VALUES (request_division, request_roll_number, 0)
  ON CONFLICT (division, roll_number) DO NOTHING;

  SELECT wallet.balance
  INTO wallet_balance
  FROM public.coin_wallets AS wallet
  WHERE wallet.division = request_division
    AND wallet.roll_number = request_roll_number
  FOR UPDATE;

  IF EXISTS (
    SELECT 1
    FROM public.vault_unlocks AS unlock
    WHERE unlock.division = request_division
      AND unlock.roll_number = request_roll_number
      AND unlock.item_id = p_item_id
  ) THEN
    RETURN jsonb_build_object(
      'status', 'already_unlocked',
      'item_id', p_item_id,
      'balance', wallet_balance,
      'required_coins', item_price,
      'coins_spent', 0
    );
  END IF;

  IF wallet_balance < item_price THEN
    RETURN jsonb_build_object(
      'status', 'insufficient_coins',
      'item_id', p_item_id,
      'balance', wallet_balance,
      'required_coins', item_price,
      'coins_spent', 0
    );
  END IF;

  INSERT INTO public.vault_unlocks (division, roll_number, item_id, coins_paid)
  VALUES (request_division, request_roll_number, p_item_id, item_price);

  UPDATE public.coin_wallets AS wallet
  SET balance = wallet.balance - item_price,
      updated_at = clock_timestamp()
  WHERE wallet.division = request_division
    AND wallet.roll_number = request_roll_number
  RETURNING wallet.balance INTO updated_balance;

  RETURN jsonb_build_object(
    'status', 'unlocked',
    'item_id', p_item_id,
    'balance', updated_balance,
    'required_coins', item_price,
    'coins_spent', item_price
  );
END;
$$;

REVOKE ALL ON FUNCTION public.unlock_vault_item(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.unlock_vault_item(uuid) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
