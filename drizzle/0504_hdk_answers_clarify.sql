-- MR12 часть Б (решение 0510): уточняющий вопрос на расплывчатый запрос. Строка ответа получает режим: answer (как
-- раньше) или clarify (модель выбирает 2-3 статьи из найденных или отказывается). Итог clarify хранит только
-- выбранные статьи: связующей фразы и блоков у него нет. Режим, как вопрос и найденное, после записи не меняется.

-- Ограничения ставятся NOT VALID, прежние строки проверяет 0505 (правило миграций, решение 0244).

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_answers ADD COLUMN mode text NOT NULL DEFAULT 'answer';
ALTER TABLE hdk_answers ADD CONSTRAINT hdk_answers_c12 CHECK (mode IN ('answer', 'clarify')) NOT VALID;
COMMENT ON COLUMN hdk_answers.mode IS 'Режим: answer - ответ блоками статей, clarify - уточнение между найденными статьями';

ALTER TABLE hdk_answers DROP CONSTRAINT hdk_answers_c3;
ALTER TABLE hdk_answers ADD CONSTRAINT hdk_answers_c3 CHECK (status IN ('pending', 'answered', 'clarify', 'no_answer', 'limited')) NOT VALID;

-- Готовый ответ: фраза, выбор из одной-двух статей и их идентификаторы. Уточнение: две-три статьи, ничего больше,
-- и только в режиме clarify. У остальных итогов ничего этого нет.
ALTER TABLE hdk_answers DROP CONSTRAINT hdk_answers_c8;
ALTER TABLE hdk_answers ADD CONSTRAINT hdk_answers_c8 CHECK (
  (status = 'answered') = (lead_id IS NOT NULL)
  AND (status = 'answered') = (block_refs IS NOT NULL)
  AND (block_refs IS NULL OR (jsonb_typeof(block_refs) = 'array' AND jsonb_array_length(block_refs) BETWEEN 1 AND 2))
  AND CASE status
        WHEN 'answered' THEN cardinality(article_ids) BETWEEN 1 AND 2
        WHEN 'clarify' THEN cardinality(article_ids) BETWEEN 2 AND 3 AND mode = 'clarify'
        ELSE cardinality(article_ids) = 0
      END
) NOT VALID;

CREATE OR REPLACE FUNCTION app.hdk_answers_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.answer_id IS DISTINCT FROM OLD.answer_id OR NEW.poll_token_hash IS DISTINCT FROM OLD.poll_token_hash
    OR NEW.question_clean IS DISTINCT FROM OLD.question_clean OR NEW.locale IS DISTINCT FROM OLD.locale
    OR NEW.actor_kind IS DISTINCT FROM OLD.actor_kind OR NEW.offered IS DISTINCT FROM OLD.offered
    OR NEW.from_cache IS DISTINCT FROM OLD.from_cache OR NEW.mode IS DISTINCT FROM OLD.mode
    OR (NEW.search_log_id IS NOT NULL AND NEW.search_log_id IS DISTINCT FROM OLD.search_log_id) THEN
    RAISE EXCEPTION 'Ответ AI: вопрос и найденное не меняются' USING ERRCODE = '42501';
  END IF;
  -- Итог ставится один раз: из pending в любой другой, дальше выбор и фраза не меняются.
  IF OLD.status <> 'pending' AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.lead_id IS DISTINCT FROM OLD.lead_id
    OR NEW.block_refs IS DISTINCT FROM OLD.block_refs OR NEW.article_ids IS DISTINCT FROM OLD.article_ids
    OR NEW.ai_run_id IS DISTINCT FROM OLD.ai_run_id OR NEW.answered_on IS DISTINCT FROM OLD.answered_on) THEN
    RAISE EXCEPTION 'Ответ AI: итог ставится один раз' USING ERRCODE = '42501';
  END IF;
  IF OLD.rating IS NOT NULL AND NEW.rating IS DISTINCT FROM OLD.rating THEN
    RAISE EXCEPTION 'Ответ AI: оценка ставится один раз' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_answers_guard() IS 'Триггер: вопрос, язык, вид спрашивающего, найденное, режим и токен не меняются; итог и оценка ставятся один раз';
