-- Ответы AI по справке (веха K4, задача 6; ТЗ KB-14, KB-46, KB-47, 18.8 строка 4400 "kb_answers ... Пишет система.
-- Чтение: С", 18.10 "Ответ AI"; решения 10 и 11 плана K4; решение владельца 0229; решение 0236). Таблица с префиксом
-- модуля hdk (решение 0188, пункт 8): в ТЗ kb_answers.
--
-- Строка на вопрос посетителя или клиента: вопрос после очистки, язык, вид спрашивающего, что найдено и показано
-- модели (идентификаторы статей, версий копий, частей и блоков, без текста), выбор после сверки кодом и связующая фраза
-- по идентификатору шаблона. Текста статей и ответа модели в строке нет: при каждом чтении блоки заново читаются из
-- hdk_published от имени читателя. Пользователя, организации, адреса и сессии нет: строку находит браузер по
-- случайному идентификатору и токену опроса, в базе только хеш токена. Кто что может:
-- - пишет (вопрос, итог задачи kb.answer, оценку) и удаляет старые строки только система;
-- - читает сотрудник с уровнем 2 хотя бы в одном пространстве и система;
-- - клиент, посетитель и AI-сотрудник: политик нет, ни одной строки (ответ им отдаёт API по токену).
-- Вопрос, язык, вид, найденное и токен после записи не меняются; итог ставится один раз, оценка один раз (триггер).

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_answers (
  answer_id       uuid        NOT NULL DEFAULT gen_random_uuid(),
  search_log_id   uuid,
  poll_token_hash text        NOT NULL,
  question_clean  text        NOT NULL,
  locale          text        NOT NULL,
  actor_kind      text        NOT NULL,
  status          text        NOT NULL DEFAULT 'pending',
  offered         jsonb       NOT NULL,
  lead_id         text,
  block_refs      jsonb,
  article_ids     uuid[]      NOT NULL DEFAULT '{}',
  ai_run_id       uuid,
  from_cache      boolean     NOT NULL DEFAULT false,
  rating          boolean,
  answered_on     timestamptz,
  created_by      text,
  created_on      timestamptz NOT NULL DEFAULT now(),
  modified_by     text,
  modified_on     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_answers_pk PRIMARY KEY (answer_id),
  CONSTRAINT hdk_answers_f1 FOREIGN KEY (search_log_id) REFERENCES hdk_search_log (log_id) ON DELETE SET NULL,
  CONSTRAINT hdk_answers_c1 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_answers_c2 CHECK (actor_kind IN ('public', 'client')),
  CONSTRAINT hdk_answers_c3 CHECK (status IN ('pending', 'answered', 'no_answer', 'limited')),
  CONSTRAINT hdk_answers_c4 CHECK (lead_id IS NULL OR lead_id IN ('direct_answer', 'steps', 'closest_match')),
  CONSTRAINT hdk_answers_c5 CHECK (char_length(question_clean) BETWEEN 1 AND 500),
  CONSTRAINT hdk_answers_c6 CHECK (poll_token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT hdk_answers_c7 CHECK (jsonb_typeof(offered) = 'array' AND jsonb_array_length(offered) <= 6),
  -- Готовый ответ: связующая фраза, выбор из одной-двух статей и их идентификаторы; у остальных итогов ничего этого нет.
  CONSTRAINT hdk_answers_c8 CHECK (
    (status = 'answered') = (lead_id IS NOT NULL)
    AND (status = 'answered') = (block_refs IS NOT NULL)
    AND (block_refs IS NULL OR (jsonb_typeof(block_refs) = 'array' AND jsonb_array_length(block_refs) BETWEEN 1 AND 2))
    AND (status = 'answered') = (cardinality(article_ids) BETWEEN 1 AND 2)
  ),
  CONSTRAINT hdk_answers_c9 CHECK (rating IS NULL OR status = 'answered'),
  CONSTRAINT hdk_answers_c10 CHECK ((answered_on IS NULL) = (status = 'pending')),
  -- Автора у строки нет: её пишет система.
  CONSTRAINT hdk_answers_c11 CHECK (created_by IS NULL AND modified_by IS NULL)
);

-- Браузер находит строку по токену: хеш уникален.
CREATE UNIQUE INDEX hdk_answers_u1 ON hdk_answers (poll_token_hash);
-- Ночная очистка по сроку хранения и отчёты за период.
CREATE INDEX hdk_answers_i1 ON hdk_answers (created_on);
-- Внешний ключ строки журнала поиска.
CREATE INDEX hdk_answers_i2 ON hdk_answers (search_log_id) WHERE search_log_id IS NOT NULL;

COMMENT ON TABLE hdk_answers IS 'Ответы AI по справке (KB-14, KB-46): вопрос после очистки, язык, вид спрашивающего, найденное и показанное модели, выбор блоков после сверки кодом, связующая фраза по шаблону, оценка. Без текста статей, без пользователя, организации, адреса и сессии. Пишет система, читают сотрудники с уровнем 2';
COMMENT ON COLUMN hdk_answers.answer_id IS 'Случайный идентификатор ответа. Уходит в браузер вместе с токеном опроса';
COMMENT ON COLUMN hdk_answers.search_log_id IS 'Строка журнала поиска, из выдачи которой задан вопрос: отметки "AI ответил" и оценки. Пусто: страница её не передала или строка удалена';
COMMENT ON COLUMN hdk_answers.poll_token_hash IS 'SHA-256 токена опроса, шестнадцатеричный. Сам токен знает только браузер спрашивающего';
COMMENT ON COLUMN hdk_answers.question_clean IS 'Вопрос после очистки: без невидимых знаков, адресов почты и телефонов, с маской ИНН, ПИНФЛ, адресов серверов и длинных чисел, до 500 знаков. Ровно этот текст уходит в модель';
COMMENT ON COLUMN hdk_answers.locale IS 'Язык интерфейса спрашивающего: ru, uz, en';
COMMENT ON COLUMN hdk_answers.actor_kind IS 'Вид спрашивающего: public (посетитель) или client. Кто именно, не хранится';
COMMENT ON COLUMN hdk_answers.status IS 'pending: ответ готовится; answered: выбор прошёл сверку; no_answer: ответа нет, показываются статьи; limited: предел частоты или расходов';
COMMENT ON COLUMN hdk_answers.offered IS 'Найденные части, показанные модели: массив до шести объектов { articleId, locale, versionId, part, blockIds }. Текста нет';
COMMENT ON COLUMN hdk_answers.lead_id IS 'Связующая фраза ответа: идентификатор утверждённого шаблона (direct_answer, steps, closest_match). Только у готового ответа';
COMMENT ON COLUMN hdk_answers.block_refs IS 'Выбор после сверки: массив из одного-двух объектов { articleId, locale, versionId, blockIds }. Только у готового ответа';
COMMENT ON COLUMN hdk_answers.article_ids IS 'Статьи готового ответа (источники). У остальных итогов пусто';
COMMENT ON COLUMN hdk_answers.ai_run_id IS 'Вызов модели в журнале hda_runs. Пусто: модель не вызывалась (сохранённый ответ, предел, ответа нет без вызова)';
COMMENT ON COLUMN hdk_answers.from_cache IS 'Ответ взят из сохранённых ответов посетителям без вызова модели';
COMMENT ON COLUMN hdk_answers.rating IS 'Оценка готового ответа: истина "помог", ложь "не помог". Пусто: не оценили. Ставится один раз';
COMMENT ON COLUMN hdk_answers.answered_on IS 'Когда ответ готов (любой итог, кроме pending)';
COMMENT ON COLUMN hdk_answers.created_by IS 'Всегда пусто: строку пишет система';
COMMENT ON COLUMN hdk_answers.created_on IS 'Когда задан вопрос. Заполняет база';
COMMENT ON COLUMN hdk_answers.modified_by IS 'Всегда пусто: итог и оценку ставит система';
COMMENT ON COLUMN hdk_answers.modified_on IS 'Когда поставлен итог или оценка. Заполняет база';
COMMENT ON CONSTRAINT hdk_answers_c1 ON hdk_answers IS 'Язык портала';
COMMENT ON CONSTRAINT hdk_answers_c2 ON hdk_answers IS 'Вид спрашивающего: посетитель или клиент';
COMMENT ON CONSTRAINT hdk_answers_c3 ON hdk_answers IS 'Итог ответа';
COMMENT ON CONSTRAINT hdk_answers_c4 ON hdk_answers IS 'Связующая фраза только из утверждённых шаблонов (решение владельца 0229)';
COMMENT ON CONSTRAINT hdk_answers_c5 ON hdk_answers IS 'Вопрос от 1 до 500 знаков';
COMMENT ON CONSTRAINT hdk_answers_c6 ON hdk_answers IS 'Хеш токена: 64 шестнадцатеричных знака';
COMMENT ON CONSTRAINT hdk_answers_c7 ON hdk_answers IS 'Модели показано не больше шести частей';
COMMENT ON CONSTRAINT hdk_answers_c8 ON hdk_answers IS 'Фраза, выбор и статьи есть ровно у готового ответа; статей одна или две';
COMMENT ON CONSTRAINT hdk_answers_c9 ON hdk_answers IS 'Оценка только у готового ответа';
COMMENT ON CONSTRAINT hdk_answers_c10 ON hdk_answers IS 'Время итога есть ровно у ответа с итогом';
COMMENT ON CONSTRAINT hdk_answers_c11 ON hdk_answers IS 'У строки нет автора: пишет только система';
COMMENT ON INDEX hdk_answers_u1 IS 'Поиск ответа по токену опроса';
COMMENT ON INDEX hdk_answers_i1 IS 'Очистка по сроку хранения и отчёты за период';
COMMENT ON INDEX hdk_answers_i2 IS 'Внешний ключ строки журнала поиска';

CREATE TRIGGER t_hdk_answers_stamp
  BEFORE INSERT OR UPDATE ON hdk_answers
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

CREATE FUNCTION app.hdk_answers_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.answer_id IS DISTINCT FROM OLD.answer_id OR NEW.poll_token_hash IS DISTINCT FROM OLD.poll_token_hash
    OR NEW.question_clean IS DISTINCT FROM OLD.question_clean OR NEW.locale IS DISTINCT FROM OLD.locale
    OR NEW.actor_kind IS DISTINCT FROM OLD.actor_kind OR NEW.offered IS DISTINCT FROM OLD.offered
    OR NEW.from_cache IS DISTINCT FROM OLD.from_cache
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
COMMENT ON FUNCTION app.hdk_answers_guard() IS 'Триггер: вопрос, язык, вид спрашивающего, найденное и токен не меняются; итог и оценка ставятся один раз';

CREATE TRIGGER t_hdk_answers_guard
  BEFORE UPDATE ON hdk_answers
  FOR EACH ROW EXECUTE FUNCTION app.hdk_answers_guard();

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
-- Система пишет, ставит итог и оценку, удаляет. Сотрудник читает с уровня 2 хотя бы в одном пространстве, как журнал
-- поиска. Клиенту, посетителю и AI-сотруднику политик нет.
ALTER TABLE hdk_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_answers FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_answers_system_all ON hdk_answers FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdk_answers_staff_select ON hdk_answers FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(2))::uuid[]) > 0);
COMMENT ON POLICY hdk_answers_system_all ON hdk_answers IS 'Вопрос записывает и итог ставит система (точка входа и задача kb.answer), старые строки удаляет ночная очистка';
COMMENT ON POLICY hdk_answers_staff_select ON hdk_answers IS 'Читает сотрудник с уровнем 2 хотя бы в одном пространстве (ТЗ 18.8: "Чтение: С")';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_answers TO hub_app;
