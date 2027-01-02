ALTER TABLE public.quizzes
  ADD COLUMN IF NOT EXISTS subject text,
  ADD COLUMN IF NOT EXISTS topic text,
  ADD COLUMN IF NOT EXISTS questions jsonb,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.answers
  ADD COLUMN IF NOT EXISTS coin_owner_division text,
  ADD COLUMN IF NOT EXISTS coin_owner_roll_number text;

ALTER TABLE public.questions
  ADD COLUMN IF NOT EXISTS coin_owner_division text,
  ADD COLUMN IF NOT EXISTS coin_owner_roll_number text;

ALTER TABLE public.poll_votes
  ADD COLUMN IF NOT EXISTS coin_owner_division text;

ALTER TABLE public.coin_wallets
  ADD COLUMN IF NOT EXISTS balance integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_checkin_date date,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

GRANT SELECT (id, subject, topic, questions, created_at)
  ON TABLE public.quizzes TO anon, authenticated;

GRANT EXECUTE ON FUNCTION public.claim_daily_checkin() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_quiz_reward(uuid, jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_answer_reward(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_question_reward(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_poll_vote_reward(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_note_open_reward(text) TO anon, authenticated;

ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
GRANT DELETE ON TABLE public.notes TO anon, authenticated;

DROP POLICY IF EXISTS notes_delete_admin_only ON public.notes;
DROP POLICY IF EXISTS notes_delete_admin_guard ON public.notes;

CREATE POLICY notes_delete_admin_only
  ON public.notes
  FOR DELETE
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public."Credentials" AS credential
      WHERE credential.division =
        nullif(trim(coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-division'), '')
        AND credential.roll_number::text =
        nullif(trim(coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-roll-number'), '')
        AND (
          credential.current_session_token =
            coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-device-token'
          OR credential.secondary_session_token =
            coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-device-token'
        )
        AND lower(trim(credential.role)) = 'admin'
    )
  );

CREATE POLICY notes_delete_admin_guard
  ON public.notes
  AS RESTRICTIVE
  FOR DELETE
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public."Credentials" AS credential
      WHERE credential.division =
        nullif(trim(coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-division'), '')
        AND credential.roll_number::text =
        nullif(trim(coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-roll-number'), '')
        AND (
          credential.current_session_token =
            coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-device-token'
          OR credential.secondary_session_token =
            coalesce(current_setting('request.headers', true), '{}')::jsonb ->> 'x-northstar-device-token'
        )
        AND lower(trim(credential.role)) = 'admin'
    )
  );

NOTIFY pgrst, 'reload schema';
