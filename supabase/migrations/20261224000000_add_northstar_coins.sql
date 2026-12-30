CREATE TABLE IF NOT EXISTS public.coin_wallets (
  division text NOT NULL,
  roll_number text NOT NULL,
  balance integer NOT NULL DEFAULT 0 CHECK (balance >= 0),
  last_checkin_date date,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (division, roll_number)
);

CREATE TABLE IF NOT EXISTS public.coin_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  division text NOT NULL,
  roll_number text NOT NULL,
  amount integer NOT NULL CHECK (amount > 0),
  reason text NOT NULL CHECK (reason IN (
    'daily_checkin',
    'quiz_completion',
    'quiz_mastery',
    'answer',
    'question',
    'poll_vote',
    'note_open'
  )),
  ref_id text NOT NULL CHECK (length(trim(ref_id)) BETWEEN 1 AND 200),
  activity_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coin_transactions_claim_unique
    UNIQUE (division, roll_number, reason, ref_id)
);

CREATE INDEX IF NOT EXISTS coin_transactions_activity_idx
  ON public.coin_transactions (division, roll_number, reason, activity_date);

ALTER TABLE public.coin_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coin_transactions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.coin_wallets, public.coin_transactions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.coin_wallets, public.coin_transactions TO anon, authenticated;
GRANT INSERT ON TABLE public.coin_transactions TO anon, authenticated;

DROP POLICY IF EXISTS coin_wallets_select_own ON public.coin_wallets;
CREATE POLICY coin_wallets_select_own
  ON public.coin_wallets
  FOR SELECT
  TO anon, authenticated
  USING (
    division = (coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-division')
    AND roll_number = (coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-roll-number')
    AND EXISTS (
      SELECT 1
      FROM public."Credentials" AS credential
      WHERE credential.division = coin_wallets.division
        AND credential.roll_number::text = coin_wallets.roll_number
        AND (
          credential.current_session_token =
            coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-device-token'
          OR credential.secondary_session_token =
            coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-device-token'
        )
        AND lower(trim(credential.role)) = 'student'
    )
  );

DROP POLICY IF EXISTS coin_transactions_select_own ON public.coin_transactions;
CREATE POLICY coin_transactions_select_own
  ON public.coin_transactions
  FOR SELECT
  TO anon, authenticated
  USING (
    division = (coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-division')
    AND roll_number = (coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-roll-number')
    AND EXISTS (
      SELECT 1
      FROM public."Credentials" AS credential
      WHERE credential.division = coin_transactions.division
        AND credential.roll_number::text = coin_transactions.roll_number
        AND (
          credential.current_session_token =
            coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-device-token'
          OR credential.secondary_session_token =
            coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-device-token'
        )
        AND lower(trim(credential.role)) = 'student'
    )
  );

DROP POLICY IF EXISTS coin_transactions_insert_own ON public.coin_transactions;
CREATE POLICY coin_transactions_insert_own
  ON public.coin_transactions
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    division = (coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-division')
    AND roll_number = (coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-roll-number')
    AND EXISTS (
      SELECT 1
      FROM public."Credentials" AS credential
      WHERE credential.division = coin_transactions.division
        AND credential.roll_number::text = coin_transactions.roll_number
        AND (
          credential.current_session_token =
            coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-device-token'
          OR credential.secondary_session_token =
            coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-device-token'
        )
        AND lower(trim(credential.role)) = 'student'
    )
  );

CREATE OR REPLACE FUNCTION public.apply_northstar_coin_transaction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  request_headers jsonb := coalesce(current_setting('request.headers', true), '{}')::jsonb;
  credential public."Credentials"%ROWTYPE;
  expected_amount integer;
  daily_cap integer;
  existing_daily_claims integer;
  request_timezone text := coalesce(
    request_headers ->> 'x-northstar-timezone',
    'Asia/Kolkata'
  );
BEGIN
  IF NEW.division <> coalesce(request_headers ->> 'x-northstar-division', '')
     OR NEW.roll_number <> coalesce(request_headers ->> 'x-northstar-roll-number', '') THEN
    RAISE EXCEPTION 'Coin transactions may only be recorded for the signed-in student.'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO credential
  FROM public."Credentials"
  WHERE division = NEW.division
    AND roll_number::text = NEW.roll_number
    AND (
      current_session_token = coalesce(request_headers ->> 'x-northstar-device-token', '')
      OR secondary_session_token = coalesce(request_headers ->> 'x-northstar-device-token', '')
    )
    AND lower(trim(role)) = 'student'
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'A valid student session is required to earn coins.'
      USING ERRCODE = '42501';
  END IF;

  expected_amount := CASE NEW.reason
    WHEN 'daily_checkin' THEN 10
    WHEN 'quiz_completion' THEN 15
    WHEN 'quiz_mastery' THEN 10
    WHEN 'answer' THEN 8
    WHEN 'question' THEN 5
    WHEN 'poll_vote' THEN 3
    WHEN 'note_open' THEN 2
    ELSE NULL
  END;

  IF expected_amount IS NULL OR NEW.amount <> expected_amount THEN
    RAISE EXCEPTION 'The coin reward amount is invalid.'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = request_timezone
  ) THEN
    RAISE EXCEPTION 'The student time zone is invalid.'
      USING ERRCODE = '22023';
  END IF;

  IF NEW.activity_date <> (clock_timestamp() AT TIME ZONE request_timezone)::date THEN
    RAISE EXCEPTION 'Coin rewards must use the current local date.'
      USING ERRCODE = '22023';
  END IF;

  IF NEW.reason = 'daily_checkin' AND NEW.ref_id <> to_char(NEW.activity_date, 'YYYY-MM-DD') THEN
    RAISE EXCEPTION 'The daily check-in has already been claimed or has an invalid date.'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.reason IN ('quiz_completion', 'quiz_mastery')
     AND NOT EXISTS (
       SELECT 1 FROM public.quizzes AS quiz WHERE quiz.id::text = NEW.ref_id
     ) THEN
    RAISE EXCEPTION 'The quiz for this coin reward could not be found.'
      USING ERRCODE = '22023';
  END IF;

  IF NEW.reason = 'answer'
     AND NOT EXISTS (
       SELECT 1
       FROM public.answers AS answer
       WHERE answer.id::text = NEW.ref_id
         AND answer.author_role = 'student'
         AND lower(trim(answer.answered_by)) = lower(trim(credential.student_name))
     ) THEN
    RAISE EXCEPTION 'The student answer for this coin reward could not be found.'
      USING ERRCODE = '22023';
  END IF;

  IF NEW.reason = 'question'
     AND NOT EXISTS (
       SELECT 1
       FROM public.questions AS question
       WHERE question.id::text = NEW.ref_id
         AND lower(trim(question.author_name)) = lower(trim(credential.student_name))
         AND question.standard::text = NEW.roll_number
     ) THEN
    RAISE EXCEPTION 'The student question for this coin reward could not be found.'
      USING ERRCODE = '22023';
  END IF;

  IF NEW.reason = 'poll_vote'
     AND NOT EXISTS (
       SELECT 1
       FROM public.poll_votes AS vote
       WHERE vote.poll_id::text = NEW.ref_id
         AND vote.roll_number::text = NEW.roll_number
     ) THEN
    RAISE EXCEPTION 'The student poll vote for this coin reward could not be found.'
      USING ERRCODE = '22023';
  END IF;

  IF NEW.reason = 'note_open'
     AND NOT EXISTS (
       SELECT 1 FROM public.notes AS note WHERE note.id::text = NEW.ref_id
     ) THEN
    RAISE EXCEPTION 'The note for this coin reward could not be found.'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(NEW.division || ':' || NEW.roll_number)::bigint);

  daily_cap := CASE NEW.reason
    WHEN 'daily_checkin' THEN 1
    WHEN 'answer' THEN 3
    WHEN 'question' THEN 2
    WHEN 'note_open' THEN 5
    ELSE NULL
  END;

  IF daily_cap IS NOT NULL THEN
    SELECT count(*)::integer
    INTO existing_daily_claims
    FROM public.coin_transactions AS transaction
    WHERE transaction.division = NEW.division
      AND transaction.roll_number = NEW.roll_number
      AND transaction.reason = NEW.reason
      AND transaction.activity_date = NEW.activity_date;

    IF existing_daily_claims >= daily_cap THEN
      RAISE EXCEPTION 'The daily coin reward limit has been reached.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS apply_northstar_coin_transaction ON public.coin_transactions;
CREATE TRIGGER apply_northstar_coin_transaction
  BEFORE INSERT ON public.coin_transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.apply_northstar_coin_transaction();

CREATE OR REPLACE FUNCTION public.update_northstar_coin_wallet()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO public.coin_wallets (
    division,
    roll_number,
    balance,
    last_checkin_date,
    updated_at
  )
  VALUES (
    NEW.division,
    NEW.roll_number,
    NEW.amount,
    CASE WHEN NEW.reason = 'daily_checkin' THEN NEW.activity_date ELSE NULL END,
    clock_timestamp()
  )
  ON CONFLICT (division, roll_number)
  DO UPDATE SET
    balance = coin_wallets.balance + EXCLUDED.balance,
    last_checkin_date = CASE
      WHEN NEW.reason = 'daily_checkin' THEN NEW.activity_date
      ELSE coin_wallets.last_checkin_date
    END,
    updated_at = clock_timestamp();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS update_northstar_coin_wallet ON public.coin_transactions;
CREATE TRIGGER update_northstar_coin_wallet
  AFTER INSERT ON public.coin_transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.update_northstar_coin_wallet();

REVOKE ALL ON FUNCTION public.apply_northstar_coin_transaction() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_northstar_coin_wallet() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
