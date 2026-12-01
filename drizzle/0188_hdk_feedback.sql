-- Оценки статей читателями (веха K3, задача В1; ТЗ KB-03, KB-62, 18.8 kb_feedback "П и К: только добавление. Чтение:
-- С"; решения 8 и 9 плана K3, решение 0232). Таблица с префиксом модуля hdk (решение 0188, пункт 8): в ТЗ kb_feedback.
--
-- Оценка это строка: читатель только добавляет её, счётчики статьи и порог "требует проверки" считает задача
-- kb.feedback_apply от системы. Кто что может:
-- - клиент вставляет строку со своим user_id к копии, которую видит (политика читает hdk_published под его актором);
-- - посетитель таблицу не пишет: строку за него добавляет функция app.kb_feedback_add_public, которая сама находит
--   копию с аудиторией public и принимает только отпечаток посетителя (решение 0232, пункт 1);
-- - читает сотрудник, которому видна статья (уровень 1 в её пространстве), и система;
-- - система ставит отметки applied_on и marked_on; остальные колонки не меняет никто, удаления нет;
-- - AI-сотрудник: ни одной строки.
-- Один голос на читателя и версию статьи держат уникальные индексы. Свободный текст только у клиента.

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_feedback (
  feedback_id    uuid        NOT NULL DEFAULT uuidv7(),
  article_id     uuid        NOT NULL,
  version_id     uuid        NOT NULL,
  user_id        uuid,
  article_number bigint      NOT NULL,
  locale         text        NOT NULL,
  visitor_hash   text,
  helpful        boolean     NOT NULL,
  reason         text,
  comment        text,
  applied_on     timestamptz,
  marked_on      timestamptz,
  created_on     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_feedback_pk PRIMARY KEY (feedback_id),
  CONSTRAINT hdk_feedback_f1 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id) ON DELETE CASCADE,
  CONSTRAINT hdk_feedback_f2 FOREIGN KEY (version_id) REFERENCES hdk_article_versions (version_id) ON DELETE CASCADE,
  CONSTRAINT hdk_feedback_f3 FOREIGN KEY (user_id) REFERENCES auth."user" ("id") ON DELETE CASCADE,
  -- Читатель один: вошедший клиент или отпечаток посетителя (64 шестнадцатеричных знака).
  CONSTRAINT hdk_feedback_c1 CHECK ((user_id IS NULL) <> (visitor_hash IS NULL) AND (visitor_hash IS NULL OR visitor_hash ~ '^[0-9a-f]{64}$')),
  -- Причина обязательна у плохой оценки и не принимается у хорошей (KB-62).
  CONSTRAINT hdk_feedback_c2 CHECK ((helpful AND reason IS NULL) OR (NOT helpful AND reason IS NOT NULL AND reason IN ('outdated', 'unclear', 'not_my_case', 'did_not_help'))),
  -- Свободный текст до 500 знаков только от вошедшего клиента.
  CONSTRAINT hdk_feedback_c3 CHECK (comment IS NULL OR (user_id IS NOT NULL AND char_length(comment) BETWEEN 1 AND 500 AND btrim(comment) <> '')),
  CONSTRAINT hdk_feedback_c4 CHECK (locale IN ('ru', 'uz', 'en')),
  -- В пометке учитывается только учтённая в счётчиках плохая оценка.
  CONSTRAINT hdk_feedback_c5 CHECK (marked_on IS NULL OR (applied_on IS NOT NULL AND NOT helpful))
);

-- Один голос на читателя и версию статьи (решение 9 плана K3).
CREATE UNIQUE INDEX hdk_feedback_u1 ON hdk_feedback (version_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX hdk_feedback_u2 ON hdk_feedback (version_id, visitor_hash) WHERE visitor_hash IS NOT NULL;
-- Оценки статьи по времени: порог "три плохие за 30 суток" и внешний ключ статьи.
CREATE INDEX hdk_feedback_i1 ON hdk_feedback (article_id, created_on);
-- Очередь задачи kb.feedback_apply: неучтённые строки.
CREATE INDEX hdk_feedback_i2 ON hdk_feedback (created_on) WHERE applied_on IS NULL;
-- Внешний ключ пользователя.
CREATE INDEX hdk_feedback_i3 ON hdk_feedback (user_id) WHERE user_id IS NOT NULL;

COMMENT ON TABLE hdk_feedback IS 'Оценки статей читателями (KB-03, KB-62). Клиент добавляет строку сам, посетитель через app.kb_feedback_add_public; читают сотрудники по уровню 1 в пространстве статьи и система; строка не меняется и не удаляется, отметки учёта ставит система';
COMMENT ON COLUMN hdk_feedback.feedback_id IS 'Идентификатор оценки';
COMMENT ON COLUMN hdk_feedback.article_id IS 'Статья. Удаление статьи удаляет её оценки';
COMMENT ON COLUMN hdk_feedback.version_id IS 'Версия, копию которой читал читатель: один голос читателя на версию';
COMMENT ON COLUMN hdk_feedback.user_id IS 'Вошедший клиент. У посетителя пусто';
COMMENT ON COLUMN hdk_feedback.article_number IS 'Номер статьи из адреса';
COMMENT ON COLUMN hdk_feedback.locale IS 'Язык копии, которую читал читатель';
COMMENT ON COLUMN hdk_feedback.visitor_hash IS 'Посетитель без входа: HMAC адреса и строки браузера с суточной солью. Адрес не хранится. У клиента пусто';
COMMENT ON COLUMN hdk_feedback.helpful IS 'Полезна ли статья';
COMMENT ON COLUMN hdk_feedback.reason IS 'Причина плохой оценки: outdated, unclear, not_my_case, did_not_help (перечень FEEDBACK_REASONS)';
COMMENT ON COLUMN hdk_feedback.comment IS 'Свободный текст клиента к оценке, до 500 знаков. В модель не уходит';
COMMENT ON COLUMN hdk_feedback.applied_on IS 'Когда система учла оценку в счётчиках статьи. Пусто: ждёт задачу kb.feedback_apply';
COMMENT ON COLUMN hdk_feedback.marked_on IS 'Когда плохая оценка учтена в пометке "требует проверки": для следующей пометки нужны три новые';
COMMENT ON COLUMN hdk_feedback.created_on IS 'Когда оценка поставлена. Заполняет база';
COMMENT ON CONSTRAINT hdk_feedback_c1 ON hdk_feedback IS 'Читатель один: клиент или отпечаток посетителя из 64 шестнадцатеричных знаков';
COMMENT ON CONSTRAINT hdk_feedback_c2 ON hdk_feedback IS 'Причина из перечня обязательна у плохой оценки и не принимается у хорошей';
COMMENT ON CONSTRAINT hdk_feedback_c3 ON hdk_feedback IS 'Свободный текст 1-500 знаков только от клиента';
COMMENT ON CONSTRAINT hdk_feedback_c4 ON hdk_feedback IS 'Язык портала';
COMMENT ON CONSTRAINT hdk_feedback_c5 ON hdk_feedback IS 'В пометке учитывается только учтённая плохая оценка';
COMMENT ON INDEX hdk_feedback_u1 IS 'Один голос клиента на версию статьи';
COMMENT ON INDEX hdk_feedback_u2 IS 'Один голос посетителя на версию статьи';
COMMENT ON INDEX hdk_feedback_i1 IS 'Оценки статьи по времени и внешний ключ статьи';
COMMENT ON INDEX hdk_feedback_i2 IS 'Неучтённые оценки для задачи kb.feedback_apply';
COMMENT ON INDEX hdk_feedback_i3 IS 'Внешний ключ пользователя';

-- Время оценки ставит база: читатель не подставляет прошлое, чтобы выйти из окна 30 суток, и отметок учёта не ставит.
CREATE FUNCTION app.hdk_feedback_insert_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF app.actor_type() <> 'none' THEN
    NEW.created_on := now();
    NEW.applied_on := NULL;
    NEW.marked_on := NULL;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_feedback_insert_guard() IS 'Триггер: время оценки ставит база, отметки учёта у новой строки пусты';

CREATE TRIGGER t_hdk_feedback_insert_guard
  BEFORE INSERT ON hdk_feedback
  FOR EACH ROW EXECUTE FUNCTION app.hdk_feedback_insert_guard();

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
-- Вставка клиента: подзапрос к hdk_published идёт под тем же актором, политики копии оставляют клиенту только public
-- и clients. Строка называет ту же статью, версию, номер и язык, что видимая копия, и вид статьи для чтения
-- (READER_TYPES). Чтение сотрудника через видимую статью: её политики оставляют пространства с уровнем 1.
ALTER TABLE hdk_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_feedback FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_feedback_client_insert ON hdk_feedback FOR INSERT TO hub_app
  WITH CHECK (
    app.actor_type() = 'client' AND user_id::text = app.user_id() AND visitor_hash IS NULL
    AND EXISTS (
      SELECT 1 FROM hdk_published p
       WHERE p.article_id = hdk_feedback.article_id AND p.version_id = hdk_feedback.version_id
         AND p.article_number = hdk_feedback.article_number AND p.locale = hdk_feedback.locale
         AND p.type IN ('solution', 'instruction', 'faq', 'release_note')));
CREATE POLICY hdk_feedback_staff_select ON hdk_feedback FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND EXISTS (SELECT 1 FROM hdk_articles a WHERE a.article_id = hdk_feedback.article_id));
CREATE POLICY hdk_feedback_system_select ON hdk_feedback FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_feedback_system_update ON hdk_feedback FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
-- Владелец базы: только вставка из функции посетителя ниже. Чтение ему нужно для ON CONFLICT.
CREATE POLICY hdk_feedback_owner_insert ON hdk_feedback FOR INSERT TO hub_owner WITH CHECK (true);
CREATE POLICY hdk_feedback_owner_select ON hdk_feedback FOR SELECT TO hub_owner USING (true);
COMMENT ON POLICY hdk_feedback_client_insert ON hdk_feedback IS 'Клиент добавляет оценку от своего имени к копии, которую видит: статья, версия, номер и язык строки равны видимой копии вида для чтения';
COMMENT ON POLICY hdk_feedback_staff_select ON hdk_feedback IS 'Оценки читает сотрудник, которому видна статья (уровень 1 в её пространстве)';
COMMENT ON POLICY hdk_feedback_system_select ON hdk_feedback IS 'Система читает оценки: задача kb.feedback_apply считает счётчики и порог';
COMMENT ON POLICY hdk_feedback_system_update ON hdk_feedback IS 'Система ставит отметки учёта applied_on и marked_on; права на другие колонки у роли нет';
COMMENT ON POLICY hdk_feedback_owner_insert ON hdk_feedback IS 'Владелец базы вставляет строку посетителя из функции app.kb_feedback_add_public';
COMMENT ON POLICY hdk_feedback_owner_select ON hdk_feedback IS 'Владелец базы читает строки в функции app.kb_feedback_add_public: проверка повторного голоса';
GRANT SELECT, INSERT ON hdk_feedback TO hub_app;
GRANT UPDATE (applied_on, marked_on) ON hdk_feedback TO hub_app;

-- ---------------------------------------------------------------------------
-- Оценка посетителя
-- ---------------------------------------------------------------------------
-- Посетитель без входа не пишет ни в одну таблицу (набор изоляции, веха K0). Его оценку добавляет эта функция: только
-- актору public, только к копии с аудиторией public вида для чтения, только с отпечатком посетителя и без свободного
-- текста. Статью и версию функция берёт из копии сама: посетитель называет номер и язык. Ответ: true строка добавлена,
-- false читатель уже голосовал за эту версию, пусто: такой копии для посетителя нет (как несуществующая статья).
CREATE FUNCTION app.kb_feedback_add_public(number bigint, copy_locale text, is_helpful boolean, bad_reason text, visitor text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  copy record;
  added integer;
BEGIN
  IF app.actor_type() <> 'public' THEN
    RAISE EXCEPTION 'Оценка посетителя: только посетитель без входа' USING ERRCODE = '42501';
  END IF;
  SELECT p.article_id, p.version_id INTO copy
    FROM public.hdk_published p
   WHERE p.article_number = number AND p.locale = copy_locale AND p.audience = 'public'
     AND p.type IN ('solution', 'instruction', 'faq', 'release_note');
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.hdk_feedback (article_id, version_id, article_number, locale, visitor_hash, helpful, reason)
  VALUES (copy.article_id, copy.version_id, number, copy_locale, visitor, is_helpful, bad_reason)
  ON CONFLICT (version_id, visitor_hash) WHERE visitor_hash IS NOT NULL DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;
  RETURN added > 0;
END
$$;
COMMENT ON FUNCTION app.kb_feedback_add_public(bigint, text, boolean, text, text) IS 'Оценка посетителя без входа к копии с аудиторией public: true добавлена, false уже голосовал за эту версию, пусто: копии для посетителя нет. Другому актору отказ';
REVOKE ALL ON FUNCTION app.kb_feedback_add_public(bigint, text, boolean, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.kb_feedback_add_public(bigint, text, boolean, text, text) TO hub_app;
