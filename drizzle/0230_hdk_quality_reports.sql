-- Отчёты проверки качества Claude (веха K5, поток В, задача 9; ТЗ KB-10, 18.8 "kb_quality_reports"; решения 11, 12,
-- 15, 16 плана K5; решение владельца 0245; решение 0242). Таблица с префиксом модуля hdk (решение 0188, пункт 8): в ТЗ
-- kb_quality_reports. Замечания ТЗ держит полем отчёта, здесь они отдельными строками hdk_quality_findings (миграция
-- 0231, решение 12 плана K5): политика и журнал на каждое решение автора.
--
-- Строка на запрос проверки версии статьи на языке: автор (уровень 2 в пространстве статьи) вставляет запрос в
-- состоянии pending, фоновый процесс (задача kb.quality) один раз ставит итог: ready с вызовом модели (ai_run_id), её
-- ответом в журнале hda_runs, показанными модели блоками (идентификатор и хеш, без текста) и числом отброшенных
-- замечаний; failed, unavailable, limited или refused без модели в отчёте. Одна ждущая проверка на версию (u1). Текста
-- статьи и ответа модели в строке нет. Кто что может:
-- - сотрудник с уровнем 1 в пространстве статьи читает, с уровнем 2 вставляет запрос (только pending без итога);
-- - система ставит итог; итог ставится один раз (триггер);
-- - клиент, посетитель и AI-сотрудник: политик нет, ни одной строки.
-- Отчёт удаляется вместе с версией (каскад).

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_quality_reports (
  report_id     uuid        NOT NULL DEFAULT uuidv7(),
  article_id    uuid        NOT NULL,
  version_id    uuid        NOT NULL,
  locale        text        NOT NULL,
  ai_run_id     uuid,
  model         text,
  doc_hash      text,
  shown         jsonb,
  dropped_count integer     NOT NULL DEFAULT 0,
  finished_on   timestamptz,
  state         text        NOT NULL DEFAULT 'pending',
  created_by    text,
  created_on    timestamptz NOT NULL DEFAULT now(),
  modified_by   text,
  modified_on   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_quality_reports_pk PRIMARY KEY (report_id),
  -- Версия той же статьи и того же языка; отчёт уходит вместе с версией.
  CONSTRAINT hdk_quality_reports_f1 FOREIGN KEY (version_id, article_id, locale) REFERENCES hdk_article_versions (version_id, article_id, locale) ON DELETE CASCADE,
  -- Цель составного ключа замечаний: замечание той же статьи, что отчёт.
  CONSTRAINT hdk_quality_reports_u2 UNIQUE (report_id, article_id),
  CONSTRAINT hdk_quality_reports_c1 CHECK (state IN ('pending', 'ready', 'failed', 'limited', 'unavailable', 'refused')),
  CONSTRAINT hdk_quality_reports_c2 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_quality_reports_c3 CHECK (dropped_count BETWEEN 0 AND 30),
  CONSTRAINT hdk_quality_reports_c4 CHECK ((finished_on IS NULL) = (state = 'pending')),
  -- У готового отчёта есть вызов модели, модель, хеш документа и показанные блоки; у остальных итогов ничего этого нет.
  CONSTRAINT hdk_quality_reports_c5 CHECK (
    (state = 'ready') = (ai_run_id IS NOT NULL)
    AND (state = 'ready') = (model IS NOT NULL)
    AND (state = 'ready') = (doc_hash IS NOT NULL)
    AND (state = 'ready') = (shown IS NOT NULL)
    AND (state = 'ready' OR dropped_count = 0)
  ),
  CONSTRAINT hdk_quality_reports_c6 CHECK (shown IS NULL OR (jsonb_typeof(shown) = 'array' AND jsonb_array_length(shown) <= 62)),
  CONSTRAINT hdk_quality_reports_c7 CHECK (doc_hash IS NULL OR doc_hash ~ '^[0-9a-f]{14}$'),
  CONSTRAINT hdk_quality_reports_c8 CHECK (model IS NULL OR char_length(model) BETWEEN 1 AND 100)
);

-- Одна ждущая проверка на версию: второй запрос получает "проверка уже идёт", вторая задача не ставится.
CREATE UNIQUE INDEX hdk_quality_reports_u1 ON hdk_quality_reports (version_id) WHERE state = 'pending';
-- Последний отчёт версии и внешний ключ версии.
CREATE INDEX hdk_quality_reports_i1 ON hdk_quality_reports (version_id, article_id, locale, created_on DESC);
-- Отчёты статьи (политики читают статью).
CREATE INDEX hdk_quality_reports_i2 ON hdk_quality_reports (article_id);

COMMENT ON TABLE hdk_quality_reports IS 'Отчёты проверки качества Claude (KB-10; ТЗ kb_quality_reports): запрос автора по версии и итог фонового процесса. Без текста статьи и ответа модели. Читает сотрудник с уровнем 1 в пространстве статьи, запрос вставляет уровень 2, итог ставит система; клиенту, посетителю и AI-сотруднику закрыто';
COMMENT ON COLUMN hdk_quality_reports.report_id IS 'Идентификатор отчёта';
COMMENT ON COLUMN hdk_quality_reports.article_id IS 'Статья проверенной версии';
COMMENT ON COLUMN hdk_quality_reports.version_id IS 'Проверенная версия статьи на языке';
COMMENT ON COLUMN hdk_quality_reports.locale IS 'Язык версии: ru, uz, en';
COMMENT ON COLUMN hdk_quality_reports.ai_run_id IS 'Вызов модели с целью kb_quality в журнале hda_runs. Только у готового отчёта. Без внешнего ключа: журнал вызовов живёт по своим правилам';
COMMENT ON COLUMN hdk_quality_reports.model IS 'Модель из ответа API (или заглушка). Только у готового отчёта';
COMMENT ON COLUMN hdk_quality_reports.doc_hash IS 'Хеш заголовка, "Коротко" и документа версии на момент проверки (14 шестнадцатеричных знаков). Только у готового отчёта';
COMMENT ON COLUMN hdk_quality_reports.shown IS 'Блоки, показанные модели: массив объектов { id, hash } (заголовок, "Коротко" и до 60 блоков), без текста. Только у готового отчёта';
COMMENT ON COLUMN hdk_quality_reports.dropped_count IS 'Сколько замечаний модели отброшено: к блоку, которого не было во входе, или без текста (решение 13 плана K5)';
COMMENT ON COLUMN hdk_quality_reports.finished_on IS 'Когда поставлен итог. Пусто у ждущего отчёта';
COMMENT ON COLUMN hdk_quality_reports.state IS 'pending: готовится; ready: готов; failed: ответ модели не принят; unavailable: модель не ответила; limited: исчерпан предел вызовов; refused: проверка выключена или в источниках статьи организация без AI-обработки, модель не вызывалась';
COMMENT ON COLUMN hdk_quality_reports.created_by IS 'Кто запросил проверку (сотрудник). Ставит база';
COMMENT ON COLUMN hdk_quality_reports.created_on IS 'Когда запрошена проверка. Заполняет база';
COMMENT ON COLUMN hdk_quality_reports.modified_by IS 'Кто последним менял строку (система при итоге). Ставит база';
COMMENT ON COLUMN hdk_quality_reports.modified_on IS 'Когда строка менялась последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_quality_reports_f1 ON hdk_quality_reports IS 'Версия той же статьи и того же языка; отчёт удаляется вместе с версией';
COMMENT ON CONSTRAINT hdk_quality_reports_u2 ON hdk_quality_reports IS 'Цель составного ключа замечаний: замечание той же статьи, что отчёт';
COMMENT ON CONSTRAINT hdk_quality_reports_c1 ON hdk_quality_reports IS 'Итог отчёта: перечень QUALITY_REPORT_STATES модуля hdk';
COMMENT ON CONSTRAINT hdk_quality_reports_c2 ON hdk_quality_reports IS 'Язык портала';
COMMENT ON CONSTRAINT hdk_quality_reports_c3 ON hdk_quality_reports IS 'Замечаний модели в ответе не больше 30, отброшенных тоже';
COMMENT ON CONSTRAINT hdk_quality_reports_c4 ON hdk_quality_reports IS 'Время итога есть ровно у отчёта с итогом';
COMMENT ON CONSTRAINT hdk_quality_reports_c5 ON hdk_quality_reports IS 'Вызов, модель, хеш документа и показанные блоки есть ровно у готового отчёта; отброшенные только у него';
COMMENT ON CONSTRAINT hdk_quality_reports_c6 ON hdk_quality_reports IS 'Показанные блоки: массив не длиннее 62 (заголовок, "Коротко" и 60 блоков)';
COMMENT ON CONSTRAINT hdk_quality_reports_c7 ON hdk_quality_reports IS 'Хеш документа: 14 шестнадцатеричных знаков';
COMMENT ON CONSTRAINT hdk_quality_reports_c8 ON hdk_quality_reports IS 'Имя модели 1-100 знаков';
COMMENT ON INDEX hdk_quality_reports_u1 IS 'Одна ждущая проверка на версию';
COMMENT ON INDEX hdk_quality_reports_i1 IS 'Последний отчёт версии и внешний ключ версии';
COMMENT ON INDEX hdk_quality_reports_i2 IS 'Отчёты статьи';

CREATE TRIGGER t_hdk_quality_reports_stamp
  BEFORE INSERT OR UPDATE ON hdk_quality_reports
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

CREATE FUNCTION app.hdk_quality_reports_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.report_id IS DISTINCT FROM OLD.report_id OR NEW.article_id IS DISTINCT FROM OLD.article_id
    OR NEW.version_id IS DISTINCT FROM OLD.version_id OR NEW.locale IS DISTINCT FROM OLD.locale THEN
    RAISE EXCEPTION 'Отчёт проверки качества: версия и язык не меняются' USING ERRCODE = '42501';
  END IF;
  IF app.actor_type() <> 'system' THEN
    RAISE EXCEPTION 'Отчёт проверки качества: итог ставит только система' USING ERRCODE = '42501';
  END IF;
  -- Итог ставится один раз: из pending в любой другой, дальше строка не меняется.
  IF OLD.state <> 'pending' AND (NEW.state IS DISTINCT FROM OLD.state OR NEW.ai_run_id IS DISTINCT FROM OLD.ai_run_id
    OR NEW.model IS DISTINCT FROM OLD.model OR NEW.doc_hash IS DISTINCT FROM OLD.doc_hash OR NEW.shown IS DISTINCT FROM OLD.shown
    OR NEW.dropped_count IS DISTINCT FROM OLD.dropped_count OR NEW.finished_on IS DISTINCT FROM OLD.finished_on) THEN
    RAISE EXCEPTION 'Отчёт проверки качества: итог ставится один раз' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_quality_reports_guard() IS 'Триггер: статья, версия и язык отчёта не меняются; меняет строку только система; итог ставится один раз';

CREATE TRIGGER t_hdk_quality_reports_guard
  BEFORE UPDATE ON hdk_quality_reports
  FOR EACH ROW EXECUTE FUNCTION app.hdk_quality_reports_guard();

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
-- Система ставит итог. Сотрудник читает с уровня 1 в пространстве статьи, вставляет запрос с уровня 2: только ждущий
-- отчёт без итога. Изменения и удаления у сотрудника нет. Клиенту, посетителю и AI-сотруднику политик нет.
ALTER TABLE hdk_quality_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_quality_reports FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_quality_reports_system_all ON hdk_quality_reports FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdk_quality_reports_staff_select ON hdk_quality_reports FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 1));
CREATE POLICY hdk_quality_reports_staff_insert ON hdk_quality_reports FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 2) AND state = 'pending' AND ai_run_id IS NULL AND model IS NULL
              AND doc_hash IS NULL AND shown IS NULL AND dropped_count = 0 AND finished_on IS NULL);
COMMENT ON POLICY hdk_quality_reports_system_all ON hdk_quality_reports IS 'Итог ставит система (задача kb.quality)';
COMMENT ON POLICY hdk_quality_reports_staff_select ON hdk_quality_reports IS 'Читает сотрудник с уровнем 1 в пространстве статьи (решение 12 плана K5)';
COMMENT ON POLICY hdk_quality_reports_staff_insert ON hdk_quality_reports IS 'Запрос проверки вставляет автор (уровень 2 в пространстве статьи): ждущий отчёт без итога (решение 11 плана K5)';
GRANT SELECT, INSERT, UPDATE ON hdk_quality_reports TO hub_app;
