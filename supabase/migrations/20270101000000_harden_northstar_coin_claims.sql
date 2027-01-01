REVOKE INSERT ON TABLE public.coin_transactions FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS coin_transactions_insert_own ON public.coin_transactions;

ALTER TABLE public.poll_votes
  ADD COLUMN IF NOT EXISTS coin_owner_division text;
ALTER TABLE public.answers
  ADD COLUMN IF NOT EXISTS coin_owner_division text,
  ADD COLUMN IF NOT EXISTS coin_owner_roll_number text;
ALTER TABLE public.questions
  ADD COLUMN IF NOT EXISTS coin_owner_division text,
  ADD COLUMN IF NOT EXISTS coin_owner_roll_number text;

WITH unique_roll_divisions AS (
  SELECT c.roll_number::text AS roll_number, min(c.division) AS division
  FROM public."Credentials" AS c
  WHERE lower(trim(c.role)) = 'student'
    AND c.division IS NOT NULL
  GROUP BY c.roll_number::text
  HAVING count(DISTINCT c.division) = 1
)
UPDATE public.poll_votes AS vote
SET coin_owner_division = account.division
FROM unique_roll_divisions AS account
WHERE vote.coin_owner_division IS NULL
  AND vote.roll_number::text = account.roll_number;

WITH unique_answer_owners AS (
  SELECT lower(trim(c.student_name)) AS student_name,
         min(c.division) AS division,
         min(c.roll_number::text) AS roll_number
  FROM public."Credentials" AS c
  WHERE lower(trim(c.role)) = 'student'
    AND c.division IS NOT NULL
  GROUP BY lower(trim(c.student_name))
  HAVING count(*) = 1
)
UPDATE public.answers AS answer
SET coin_owner_division = account.division,
    coin_owner_roll_number = account.roll_number
FROM unique_answer_owners AS account
WHERE answer.coin_owner_division IS NULL
  AND lower(trim(answer.author_role)) = 'student'
  AND lower(trim(answer.answered_by)) = account.student_name;

WITH unique_question_owners AS (
  SELECT lower(trim(c.student_name)) AS student_name,
         c.roll_number::text AS roll_number,
         min(c.division) AS division
  FROM public."Credentials" AS c
  WHERE lower(trim(c.role)) = 'student'
    AND c.division IS NOT NULL
  GROUP BY lower(trim(c.student_name)), c.roll_number::text
  HAVING count(*) = 1
)
UPDATE public.questions AS question
SET coin_owner_division = account.division,
    coin_owner_roll_number = account.roll_number
FROM unique_question_owners AS account
WHERE question.coin_owner_division IS NULL
  AND lower(trim(question.author_name)) = account.student_name
  AND question.standard::text = account.roll_number;

CREATE OR REPLACE FUNCTION public.northstar_coin_student_identity()
RETURNS public."Credentials"
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  request_headers jsonb := coalesce(current_setting('request.headers', true), '{}')::jsonb;
  request_division text := nullif(trim(request_headers ->> 'x-northstar-division'), '');
  request_roll_number text := nullif(trim(request_headers ->> 'x-northstar-roll-number'), '');
  request_device_token text := nullif(request_headers ->> 'x-northstar-device-token', '');
  credential public."Credentials"%ROWTYPE;
BEGIN
  IF request_division IS NULL OR request_roll_number IS NULL OR request_device_token IS NULL THEN
    RAISE EXCEPTION 'A valid student session is required to earn coins.'
      USING ERRCODE = '42501';
  END IF;

  SELECT c.*
  INTO credential
  FROM public."Credentials" AS c
  WHERE c.division = request_division
    AND c.roll_number::text = request_roll_number
    AND (
      c.current_session_token = request_device_token
      OR c.secondary_session_token = request_device_token
    )
    AND lower(trim(c.role)) = 'student'
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'A valid student session is required to earn coins.'
      USING ERRCODE = '42501';
  END IF;

  RETURN credential;
END;
$$;

CREATE OR REPLACE FUNCTION public.northstar_coin_grant_reward(
  p_credential public."Credentials",
  p_amount integer,
  p_reason text,
  p_ref_id text,
  p_activity_date date
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtext(p_credential.division || ':' || p_credential.roll_number::text)::bigint
  );

  IF EXISTS (
    SELECT 1
    FROM public.coin_transactions AS transaction
    WHERE transaction.division = p_credential.division
      AND transaction.roll_number = p_credential.roll_number::text
      AND transaction.reason = p_reason
      AND transaction.ref_id = p_ref_id
  ) THEN
    RETURN false;
  END IF;

  INSERT INTO public.coin_transactions (
    division, roll_number, amount, reason, ref_id, activity_date
  )
  VALUES (
    p_credential.division,
    p_credential.roll_number::text,
    p_amount,
    p_reason,
    p_ref_id,
    p_activity_date
  );

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.northstar_coin_option_text(p_option jsonb)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  option_value jsonb := p_option;
BEGIN
  IF jsonb_typeof(option_value) = 'object' THEN
    option_value := coalesce(
      nullif(option_value -> 'text', 'null'::jsonb),
      nullif(option_value -> 'value', 'null'::jsonb),
      nullif(option_value -> 'label', 'null'::jsonb),
      '""'::jsonb
    );
  END IF;

  IF option_value IS NULL OR jsonb_typeof(option_value) IN ('null', 'object', 'array') THEN
    RETURN '';
  END IF;

  RETURN coalesce(option_value #>> '{}', '');
END;
$$;

CREATE OR REPLACE FUNCTION public.northstar_coin_quiz_correct_index(p_question jsonb)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  option_source jsonb;
  normalized_options jsonb;
  option_value jsonb;
  option_text text;
  prompt_text text;
  answer_value jsonb;
  answer_text text;
  explicit_value jsonb;
  explicit_number numeric;
  correct_index integer := -1;
  option_index integer;
  marked_correct boolean;
  letter text;
BEGIN
  IF jsonb_typeof(p_question) <> 'object' THEN
    RETURN -1;
  END IF;

  prompt_text := coalesce(
    p_question ->> 'question_text',
    p_question ->> 'question',
    p_question ->> 'prompt',
    p_question ->> 'text',
    p_question ->> 'q'
  );
  IF prompt_text IS NULL OR regexp_replace(
    prompt_text,
    '^[[:space:]]+|[[:space:]]+$',
    '',
    'g'
  ) = '' THEN
    RETURN -1;
  END IF;

  option_source := coalesce(
    nullif(p_question -> 'options', 'null'::jsonb),
    nullif(p_question -> 'choices', 'null'::jsonb)
  );
  IF jsonb_typeof(option_source) = 'array' THEN
    IF jsonb_array_length(option_source) < 4 THEN
      RETURN -1;
    END IF;
    normalized_options := jsonb_build_array(
      option_source -> 0, option_source -> 1, option_source -> 2, option_source -> 3
    );
  ELSIF jsonb_typeof(option_source) = 'object' OR option_source IS NULL THEN
    normalized_options := jsonb_build_array(
      coalesce(nullif(option_source -> 'A', 'null'::jsonb), nullif(option_source -> 'a', 'null'::jsonb),
        nullif(p_question -> 'option_a', 'null'::jsonb), nullif(p_question -> 'option1', 'null'::jsonb), 'null'::jsonb),
      coalesce(nullif(option_source -> 'B', 'null'::jsonb), nullif(option_source -> 'b', 'null'::jsonb),
        nullif(p_question -> 'option_b', 'null'::jsonb), nullif(p_question -> 'option2', 'null'::jsonb), 'null'::jsonb),
      coalesce(nullif(option_source -> 'C', 'null'::jsonb), nullif(option_source -> 'c', 'null'::jsonb),
        nullif(p_question -> 'option_c', 'null'::jsonb), nullif(p_question -> 'option3', 'null'::jsonb), 'null'::jsonb),
      coalesce(nullif(option_source -> 'D', 'null'::jsonb), nullif(option_source -> 'd', 'null'::jsonb),
        nullif(p_question -> 'option_d', 'null'::jsonb), nullif(p_question -> 'option4', 'null'::jsonb), 'null'::jsonb)
    );
  ELSE
    RETURN -1;
  END IF;

  FOR option_index IN 0..3 LOOP
    option_value := normalized_options -> option_index;
    option_text := regexp_replace(
      public.northstar_coin_option_text(option_value),
      '^[[:space:]]+|[[:space:]]+$',
      '',
      'g'
    );
    IF option_text = '' THEN
      RETURN -1;
    END IF;

    IF jsonb_typeof(option_value) = 'object' THEN
      marked_correct := false;
      FOREACH letter IN ARRAY ARRAY['is_correct', 'isCorrect', 'correct'] LOOP
        option_value := normalized_options -> option_index;
        explicit_value := option_value -> letter;
        IF explicit_value IS NOT NULL AND jsonb_typeof(explicit_value) <> 'null' THEN
          marked_correct := CASE jsonb_typeof(explicit_value)
            WHEN 'boolean' THEN explicit_value = 'true'::jsonb
            WHEN 'number' THEN (explicit_value #>> '{}')::numeric <> 0
            WHEN 'string' THEN (explicit_value #>> '{}') <> ''
            ELSE true
          END;
          IF marked_correct THEN
            correct_index := option_index;
            EXIT;
          END IF;
        END IF;
      END LOOP;
      IF correct_index >= 0 THEN
        EXIT;
      END IF;
    END IF;
  END LOOP;

  IF correct_index >= 0 THEN
    RETURN correct_index;
  END IF;

  explicit_value := coalesce(
    nullif(p_question -> 'correctIndex', 'null'::jsonb),
    nullif(p_question -> 'correct_index', 'null'::jsonb),
    nullif(p_question -> 'correct_answer_index', 'null'::jsonb),
    nullif(p_question -> 'correct_option_index', 'null'::jsonb)
  );
  IF explicit_value IS NOT NULL THEN
    BEGIN
      explicit_number := (explicit_value #>> '{}')::numeric;
      IF explicit_number = trunc(explicit_number) AND explicit_number BETWEEN 0 AND 3 THEN
        RETURN explicit_number::integer;
      END IF;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      NULL;
    END;
  END IF;

  answer_value := coalesce(
    nullif(p_question -> 'correct_answer', 'null'::jsonb),
    nullif(p_question -> 'correctAnswer', 'null'::jsonb),
    nullif(p_question -> 'correct_option', 'null'::jsonb),
    nullif(p_question -> 'answer_key', 'null'::jsonb),
    nullif(p_question -> 'answer', 'null'::jsonb)
  );
  IF jsonb_typeof(answer_value) = 'object' THEN
    explicit_value := nullif(answer_value -> 'index', 'null'::jsonb);
    IF explicit_value IS NOT NULL THEN
      BEGIN
        explicit_number := (explicit_value #>> '{}')::numeric;
        IF explicit_number = trunc(explicit_number) AND explicit_number BETWEEN 0 AND 3 THEN
          RETURN explicit_number::integer;
        END IF;
      EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
        NULL;
      END;
    END IF;
    answer_value := coalesce(
      nullif(answer_value -> 'label', 'null'::jsonb),
      nullif(answer_value -> 'text', 'null'::jsonb),
      nullif(answer_value -> 'value', 'null'::jsonb)
    );
  END IF;

  IF jsonb_typeof(answer_value) = 'number' THEN
    BEGIN
      explicit_number := (answer_value #>> '{}')::numeric;
      IF explicit_number = trunc(explicit_number) AND explicit_number BETWEEN 0 AND 3 THEN
        RETURN explicit_number::integer;
      END IF;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      NULL;
    END;
    RETURN -1;
  END IF;

  answer_text := regexp_replace(
    coalesce(answer_value #>> '{}', ''),
    '^[[:space:]]+|[[:space:]]+$',
    '',
    'g'
  );
  IF answer_text ~* '^(option\s*)?([a-d])([\s).:-]|$)' THEN
    IF answer_text ~* '^option\s*' THEN
      letter := upper(substring(answer_text from '^option\s*([a-d])'));
    ELSE
      letter := upper(left(answer_text, 1));
    END IF;
    RETURN ascii(letter) - ascii('A');
  END IF;
  IF answer_text ~ '^[1-4]$' THEN
    RETURN answer_text::integer - 1;
  END IF;

  FOR option_index IN 0..3 LOOP
    IF lower(regexp_replace(
      public.northstar_coin_option_text(normalized_options -> option_index),
      '^[[:space:]]+|[[:space:]]+$',
      '',
      'g'
    )) = lower(answer_text) THEN
      RETURN option_index;
    END IF;
  END LOOP;
  RETURN -1;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_daily_checkin()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  credential public."Credentials"%ROWTYPE;
  activity_date date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  awarded boolean;
BEGIN
  credential := public.northstar_coin_student_identity();
  PERFORM pg_advisory_xact_lock(
    hashtext(credential.division || ':' || credential.roll_number::text)::bigint
  );

  awarded := public.northstar_coin_grant_reward(
    credential, 10, 'daily_checkin', to_char(activity_date, 'YYYY-MM-DD'), activity_date
  );
  RETURN jsonb_build_object(
    'awarded', awarded,
    'status', CASE WHEN awarded THEN 'claimed' ELSE 'already_claimed' END,
    'amount', CASE WHEN awarded THEN 10 ELSE 0 END,
    'activity_date', activity_date
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_quiz_reward(p_quiz_id uuid, p_answers jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  credential public."Credentials"%ROWTYPE;
  quiz_questions jsonb;
  question jsonb;
  question_count integer;
  answer_index integer;
  correct_index integer;
  score integer := 0;
  activity_date date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  completion_awarded boolean;
  mastery_awarded boolean := false;
BEGIN
  credential := public.northstar_coin_student_identity();
  IF p_quiz_id IS NULL OR jsonb_typeof(p_answers) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Quiz answers are invalid.' USING ERRCODE = '22023';
  END IF;

  SELECT quiz.questions::jsonb
  INTO quiz_questions
  FROM public.quizzes AS quiz
  WHERE quiz.id = p_quiz_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The quiz for this coin reward could not be found.' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(quiz_questions) = 'string' THEN
    BEGIN
      quiz_questions := (quiz_questions #>> '{}')::jsonb;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'The quiz question data is invalid.' USING ERRCODE = '22023';
    END;
  END IF;
  IF jsonb_typeof(quiz_questions) = 'object' THEN
    quiz_questions := quiz_questions -> 'questions';
  END IF;
  IF jsonb_typeof(quiz_questions) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'The quiz question data is invalid.' USING ERRCODE = '22023';
  END IF;

  question_count := jsonb_array_length(quiz_questions);
  IF question_count = 0 OR jsonb_array_length(p_answers) <> question_count THEN
    RAISE EXCEPTION 'Every quiz question must have one answer.' USING ERRCODE = '22023';
  END IF;

  FOR answer_index IN 0..(question_count - 1) LOOP
    question := quiz_questions -> answer_index;
    correct_index := public.northstar_coin_quiz_correct_index(question);
    IF correct_index < 0 THEN
      RAISE EXCEPTION 'The quiz question data is incomplete or invalid.' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(p_answers -> answer_index) IS DISTINCT FROM 'number'
       OR ((p_answers ->> answer_index) ~ '^(0|[1-3])$') IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Quiz answers must be option indices from zero to three.' USING ERRCODE = '22023';
    END IF;
    IF (p_answers ->> answer_index)::integer = correct_index THEN
      score := score + 1;
    END IF;
  END LOOP;

  PERFORM pg_advisory_xact_lock(
    hashtext(credential.division || ':' || credential.roll_number::text)::bigint
  );
  completion_awarded := public.northstar_coin_grant_reward(
    credential, 15, 'quiz_completion', p_quiz_id::text, activity_date
  );
  IF score::numeric / question_count >= 0.8 THEN
    mastery_awarded := public.northstar_coin_grant_reward(
      credential, 10, 'quiz_mastery', p_quiz_id::text, activity_date
    );
  END IF;

  RETURN jsonb_build_object(
    'score', score,
    'total', question_count,
    'completion_awarded', completion_awarded,
    'mastery_awarded', mastery_awarded
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_answer_reward(p_answer_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  credential public."Credentials"%ROWTYPE;
  awarded boolean;
BEGIN
  credential := public.northstar_coin_student_identity();
  IF p_answer_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.answers AS answer
    WHERE answer.id::text = p_answer_id
      AND lower(trim(answer.author_role)) = 'student'
      AND lower(trim(answer.answered_by)) = lower(trim(credential.student_name))
      AND answer.coin_owner_division = credential.division
      AND answer.coin_owner_roll_number = credential.roll_number::text
  ) THEN
    RAISE EXCEPTION 'The student answer for this coin reward could not be found.' USING ERRCODE = '22023';
  END IF;

  awarded := public.northstar_coin_grant_reward(
    credential, 8, 'answer', p_answer_id, (now() AT TIME ZONE 'Asia/Kolkata')::date
  );
  RETURN jsonb_build_object('awarded', awarded, 'amount', CASE WHEN awarded THEN 8 ELSE 0 END);
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_question_reward(p_question_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  credential public."Credentials"%ROWTYPE;
  awarded boolean;
BEGIN
  credential := public.northstar_coin_student_identity();
  IF p_question_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.questions AS question
    WHERE question.id::text = p_question_id
      AND lower(trim(question.author_name)) = lower(trim(credential.student_name))
      AND question.standard::text = credential.roll_number::text
      AND question.coin_owner_division = credential.division
      AND question.coin_owner_roll_number = credential.roll_number::text
  ) THEN
    RAISE EXCEPTION 'The student question for this coin reward could not be found.' USING ERRCODE = '22023';
  END IF;

  awarded := public.northstar_coin_grant_reward(
    credential, 5, 'question', p_question_id, (now() AT TIME ZONE 'Asia/Kolkata')::date
  );
  RETURN jsonb_build_object('awarded', awarded, 'amount', CASE WHEN awarded THEN 5 ELSE 0 END);
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_poll_vote_reward(p_poll_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  credential public."Credentials"%ROWTYPE;
  awarded boolean;
BEGIN
  credential := public.northstar_coin_student_identity();
  IF p_poll_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.poll_votes AS vote
    JOIN public.poll_options AS option ON option.id = vote.option_id
    JOIN public.polls AS poll ON poll.poll_id::text = vote.poll_id::text
    WHERE vote.poll_id::text = p_poll_id
      AND vote.roll_number::text = credential.roll_number::text
      AND vote.coin_owner_division = credential.division
      AND option.poll_id = vote.poll_id
  ) THEN
    RAISE EXCEPTION 'The student poll vote for this coin reward could not be found.' USING ERRCODE = '22023';
  END IF;

  awarded := public.northstar_coin_grant_reward(
    credential, 3, 'poll_vote', p_poll_id, (now() AT TIME ZONE 'Asia/Kolkata')::date
  );
  RETURN jsonb_build_object('awarded', awarded, 'amount', CASE WHEN awarded THEN 3 ELSE 0 END);
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_note_open_reward(p_note_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  credential public."Credentials"%ROWTYPE;
  awarded boolean;
BEGIN
  credential := public.northstar_coin_student_identity();
  IF p_note_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.notes AS note
    WHERE note.id::text = p_note_id
      AND nullif(trim(note.file_url), '') IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'The note for this coin reward could not be found.' USING ERRCODE = '22023';
  END IF;

  awarded := public.northstar_coin_grant_reward(
    credential, 2, 'note_open', p_note_id, (now() AT TIME ZONE 'Asia/Kolkata')::date
  );
  RETURN jsonb_build_object('awarded', awarded, 'amount', CASE WHEN awarded THEN 2 ELSE 0 END);
END;
$$;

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
    RAISE EXCEPTION 'The coin reward amount is invalid.' USING ERRCODE = '22023';
  END IF;

  IF NEW.activity_date <> (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'Coin rewards must use the current India date.' USING ERRCODE = '22023';
  END IF;

  IF NEW.reason = 'daily_checkin' AND NEW.ref_id <> to_char(NEW.activity_date, 'YYYY-MM-DD') THEN
    RAISE EXCEPTION 'The daily check-in has already been claimed or has an invalid date.'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.reason IN ('quiz_completion', 'quiz_mastery')
     AND NOT EXISTS (SELECT 1 FROM public.quizzes AS quiz WHERE quiz.id::text = NEW.ref_id) THEN
    RAISE EXCEPTION 'The quiz for this coin reward could not be found.' USING ERRCODE = '22023';
  END IF;

  IF NEW.reason = 'answer'
     AND NOT EXISTS (
       SELECT 1 FROM public.answers AS answer
       WHERE answer.id::text = NEW.ref_id
         AND lower(trim(answer.author_role)) = 'student'
         AND lower(trim(answer.answered_by)) = lower(trim(credential.student_name))
         AND answer.coin_owner_division = credential.division
         AND answer.coin_owner_roll_number = credential.roll_number::text
     ) THEN
    RAISE EXCEPTION 'The student answer for this coin reward could not be found.' USING ERRCODE = '22023';
  END IF;

  IF NEW.reason = 'question'
     AND NOT EXISTS (
       SELECT 1 FROM public.questions AS question
       WHERE question.id::text = NEW.ref_id
         AND lower(trim(question.author_name)) = lower(trim(credential.student_name))
         AND question.standard::text = NEW.roll_number
         AND question.coin_owner_division = NEW.division
         AND question.coin_owner_roll_number = NEW.roll_number
     ) THEN
    RAISE EXCEPTION 'The student question for this coin reward could not be found.' USING ERRCODE = '22023';
  END IF;

  IF NEW.reason = 'poll_vote'
     AND NOT EXISTS (
       SELECT 1 FROM public.poll_votes AS vote
       WHERE vote.poll_id::text = NEW.ref_id
         AND vote.roll_number::text = NEW.roll_number
         AND vote.coin_owner_division = NEW.division
     ) THEN
    RAISE EXCEPTION 'The student poll vote for this coin reward could not be found.' USING ERRCODE = '22023';
  END IF;

  IF NEW.reason = 'note_open'
     AND NOT EXISTS (SELECT 1 FROM public.notes AS note WHERE note.id::text = NEW.ref_id) THEN
    RAISE EXCEPTION 'The note for this coin reward could not be found.' USING ERRCODE = '22023';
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
      RAISE EXCEPTION 'The daily coin reward limit has been reached.' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.northstar_coin_student_identity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.northstar_coin_grant_reward(public."Credentials", integer, text, text, date)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.northstar_coin_option_text(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.northstar_coin_quiz_correct_index(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_northstar_coin_transaction() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_northstar_coin_wallet() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.claim_daily_checkin() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_quiz_reward(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_answer_reward(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_question_reward(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_poll_vote_reward(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_note_open_reward(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_daily_checkin() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_quiz_reward(uuid, jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_answer_reward(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_question_reward(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_poll_vote_reward(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_note_open_reward(text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
