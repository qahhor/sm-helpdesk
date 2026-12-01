-- Журнал поиска по справке (веха K4, задача 4; ТЗ KB-49 строка 4147, 18.8 строка 4399 "Пишет система. Чтение: С с
-- уровня 2"; решения 7 и 8 плана K4; решение 0235). Таблица с префиксом модуля hdk (решение 0188, пункт 8): в ТЗ
-- kb_search_log.
--
-- Строка на запрос посетителя или клиента: текст после маски данных, язык, вид спрашивающего, зона, число
-- результатов. Пользователя, организации, адреса и сессии в строке нет и быть не может: таких колонок нет, а
-- created_by у системы пуст. Идентификатор строки случайный (gen_random_uuid, не uuidv7): он уходит в браузер вместе
-- с выдачей, и по нему нельзя узнать время и соседние запросы. Кто что может:
-- - пишет, отмечает выбранную статью, ответ AI и оценку, удаляет старые строки только система;
-- - читает сотрудник с уровнем 2 хотя бы в одном пространстве (18.5, строка 4250) и система;
-- - клиент, посетитель и AI-сотрудник: политик нет, ни одной строки.
-- Текст запроса и обстоятельства поиска после записи не меняются, каждая отметка ставится один раз (триггер).
-- Хранится 13 месяцев, как исходы подсказки (ночная очистка).

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_search_log (
  log_id             uuid        NOT NULL DEFAULT gen_random_uuid(),
  clicked_article_id uuid,
  query_clean        text        NOT NULL,
  locale             text        NOT NULL,
  actor_kind         text        NOT NULL,
  zone               text        NOT NULL,
  results_count      integer     NOT NULL,
  clicked_on         timestamptz,
  ai_answered        boolean,
  ai_rating          boolean,
  created_by         text,
  created_on         timestamptz NOT NULL DEFAULT now(),
  modified_by        text,
  modified_on        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_search_log_pk PRIMARY KEY (log_id),
  CONSTRAINT hdk_search_log_f1 FOREIGN KEY (clicked_article_id) REFERENCES hdk_articles (article_id) ON DELETE SET NULL,
  CONSTRAINT hdk_search_log_c1 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_search_log_c2 CHECK (actor_kind IN ('public', 'client')),
  CONSTRAINT hdk_search_log_c3 CHECK (zone IN ('site', 'portal', 'widget')),
  CONSTRAINT hdk_search_log_c4 CHECK (char_length(query_clean) BETWEEN 3 AND 500),
  CONSTRAINT hdk_search_log_c5 CHECK (results_count BETWEEN 0 AND 1000),
  -- Оценка есть только у ответа, который AI дал.
  CONSTRAINT hdk_search_log_c6 CHECK (ai_rating IS NULL OR ai_answered IS TRUE),
  -- Автора у строки нет: её пишет система.
  CONSTRAINT hdk_search_log_c7 CHECK (created_by IS NULL AND modified_by IS NULL),
  CONSTRAINT hdk_search_log_c8 CHECK (clicked_article_id IS NULL OR clicked_on IS NOT NULL)
);

-- Ночная очистка и отчёты за период.
CREATE INDEX hdk_search_log_i1 ON hdk_search_log (created_on);
-- Внешний ключ выбранной статьи (удаление статьи обнуляет отметку).
CREATE INDEX hdk_search_log_i2 ON hdk_search_log (clicked_article_id) WHERE clicked_article_id IS NOT NULL;
-- Запросы без результата за период: источник пробелов в знаниях (задача kb.gaps).
CREATE INDEX hdk_search_log_i3 ON hdk_search_log (created_on) WHERE results_count = 0;

COMMENT ON TABLE hdk_search_log IS 'Журнал поиска по справке (KB-49): запрос после маски данных, язык, вид спрашивающего, зона, число результатов, выбранная статья, ответ AI и его оценка. Без пользователя, организации, адреса и сессии. Пишет система, читают сотрудники с уровнем 2; хранится 13 месяцев';
COMMENT ON COLUMN hdk_search_log.log_id IS 'Случайный идентификатор строки. Уходит в браузер вместе с выдачей, чтобы отметить выбранную статью';
COMMENT ON COLUMN hdk_search_log.clicked_article_id IS 'Статья, которую открыли из выдачи. Пусто: не открывали. Ставится один раз';
COMMENT ON COLUMN hdk_search_log.query_clean IS 'Текст запроса после маски данных: без телефонов, адресов почты, ИНН, ПИНФЛ, адресов серверов и длинных чисел';
COMMENT ON COLUMN hdk_search_log.locale IS 'Язык интерфейса спрашивающего: ru, uz, en';
COMMENT ON COLUMN hdk_search_log.actor_kind IS 'Вид спрашивающего: public (посетитель) или client. Кто именно, не хранится';
COMMENT ON COLUMN hdk_search_log.zone IS 'Где искали: site (открытая справка), portal (кабинет), widget (виджет)';
COMMENT ON COLUMN hdk_search_log.results_count IS 'Сколько статей в выдаче, не больше 1000. Ноль: источник пробелов в знаниях';
COMMENT ON COLUMN hdk_search_log.clicked_on IS 'Когда открыли статью из выдачи';
COMMENT ON COLUMN hdk_search_log.ai_answered IS 'Дал ли AI ответ на этот запрос. Пусто: ответ не запрашивали. Ставится один раз';
COMMENT ON COLUMN hdk_search_log.ai_rating IS 'Оценка ответа AI: истина "помог", ложь "не помог". Пусто: не оценили. Ставится один раз';
COMMENT ON COLUMN hdk_search_log.created_by IS 'Всегда пусто: строку пишет система';
COMMENT ON COLUMN hdk_search_log.created_on IS 'Когда искали. Заполняет база';
COMMENT ON COLUMN hdk_search_log.modified_by IS 'Всегда пусто: отметки ставит система';
COMMENT ON COLUMN hdk_search_log.modified_on IS 'Когда поставлена последняя отметка. Заполняет база';
COMMENT ON CONSTRAINT hdk_search_log_c1 ON hdk_search_log IS 'Язык портала';
COMMENT ON CONSTRAINT hdk_search_log_c2 ON hdk_search_log IS 'Вид спрашивающего: посетитель или клиент';
COMMENT ON CONSTRAINT hdk_search_log_c3 ON hdk_search_log IS 'Зона поиска';
COMMENT ON CONSTRAINT hdk_search_log_c4 ON hdk_search_log IS 'Текст запроса от 3 до 500 знаков';
COMMENT ON CONSTRAINT hdk_search_log_c5 ON hdk_search_log IS 'Число результатов от 0 до 1000';
COMMENT ON CONSTRAINT hdk_search_log_c6 ON hdk_search_log IS 'Оценка есть только у данного ответа AI';
COMMENT ON CONSTRAINT hdk_search_log_c7 ON hdk_search_log IS 'У строки нет автора: пишет только система';
COMMENT ON CONSTRAINT hdk_search_log_c8 ON hdk_search_log IS 'Время выбора есть только вместе с выбранной статьёй (после удаления статьи время остаётся)';
COMMENT ON INDEX hdk_search_log_i1 IS 'Очистка по сроку хранения и отчёты за период';
COMMENT ON INDEX hdk_search_log_i2 IS 'Внешний ключ выбранной статьи';
COMMENT ON INDEX hdk_search_log_i3 IS 'Запросы без результата за период для пробелов в знаниях';

CREATE TRIGGER t_hdk_search_log_stamp
  BEFORE INSERT OR UPDATE ON hdk_search_log
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

CREATE FUNCTION app.hdk_search_log_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.log_id IS DISTINCT FROM OLD.log_id OR NEW.query_clean IS DISTINCT FROM OLD.query_clean OR NEW.locale IS DISTINCT FROM OLD.locale
    OR NEW.actor_kind IS DISTINCT FROM OLD.actor_kind OR NEW.zone IS DISTINCT FROM OLD.zone OR NEW.results_count IS DISTINCT FROM OLD.results_count THEN
    RAISE EXCEPTION 'Журнал поиска: запрос и обстоятельства поиска не меняются' USING ERRCODE = '42501';
  END IF;
  -- Отметка ставится один раз. Обнуление выбранной статьи при её удалении (ON DELETE SET NULL) разрешено.
  IF (OLD.clicked_on IS NOT NULL AND (NEW.clicked_on IS DISTINCT FROM OLD.clicked_on OR (NEW.clicked_article_id IS NOT NULL AND NEW.clicked_article_id IS DISTINCT FROM OLD.clicked_article_id)))
    OR (OLD.ai_answered IS NOT NULL AND NEW.ai_answered IS DISTINCT FROM OLD.ai_answered)
    OR (OLD.ai_rating IS NOT NULL AND NEW.ai_rating IS DISTINCT FROM OLD.ai_rating) THEN
    RAISE EXCEPTION 'Журнал поиска: отметка ставится один раз' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_search_log_guard() IS 'Триггер: текст запроса, язык, вид спрашивающего, зона и число результатов не меняются; выбранная статья, ответ AI и оценка ставятся один раз';

CREATE TRIGGER t_hdk_search_log_guard
  BEFORE UPDATE ON hdk_search_log
  FOR EACH ROW EXECUTE FUNCTION app.hdk_search_log_guard();

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
-- Система пишет, отмечает и удаляет. Сотрудник читает с уровня 2 хотя бы в одном пространстве: app.kb_spaces считает
-- уровни один раз на запрос (внутри SELECT), у не сотрудника массив пуст. Клиенту, посетителю и AI-сотруднику политик нет.
ALTER TABLE hdk_search_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_search_log FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_search_log_system_all ON hdk_search_log FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdk_search_log_staff_select ON hdk_search_log FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(2))::uuid[]) > 0);
COMMENT ON POLICY hdk_search_log_system_all ON hdk_search_log IS 'Пишет поиск под системным актором, отметки ставит система, старые строки удаляет ночная очистка';
COMMENT ON POLICY hdk_search_log_staff_select ON hdk_search_log IS 'Читает сотрудник с уровнем 2 хотя бы в одном пространстве (ТЗ 18.5)';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_search_log TO hub_app;
