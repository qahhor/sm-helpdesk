-- Пробелы в знаниях (веха K4, задача 5; ТЗ KB-26 строка 4098, SK4 шаг 5 строка 4287, 18.8 строка 4402 "Только С",
-- 18.5 строка 4250 "чтение с уровня 2"; решение 9 плана K4; решение 0235). Таблица с префиксом модуля hdk (решение
-- 0188, пункт 8): в ТЗ kb_gaps.
--
-- Строка на тему: источник, модуль и ключ темы (свёрнутый текст без стоп-слов). Ночная задача kb.gaps пересчитывает
-- счёт за окно 90 суток из трёх источников: поиск без результата (hdk_search_log и hdk_suggest_misses), обращения,
-- решённые без решения, передачи помощника первой линии "нет решения". Тема и примеры это текст после маски данных;
-- пользователя, организации и обращения в строке нет. Кто что может:
-- - пишет и пересчитывает система; открытую тему, которую не видели 13 месяцев, она удаляет;
-- - читает сотрудник с уровнем 2 хотя бы в одном пространстве;
-- - состояние и статью темы меняет сотрудник с уровнем 3 хотя бы в одном пространстве, остальные колонки ему закрыты
--   (триггер); журнал аудита пишет код той же транзакцией;
-- - клиент, посетитель и AI-сотрудник: политик нет, ни одной строки.

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_gaps (
  gap_id       uuid        NOT NULL DEFAULT uuidv7(),
  module_id    uuid,
  article_id   uuid,
  topic        text        NOT NULL,
  topic_key    text        NOT NULL,
  source       text        NOT NULL,
  locale       text        NOT NULL,
  examples     text[]      NOT NULL DEFAULT '{}',
  count        integer     NOT NULL,
  last_seen_on timestamptz NOT NULL,
  status       text        NOT NULL DEFAULT 'open',
  created_by   text,
  created_on   timestamptz NOT NULL DEFAULT now(),
  modified_by  text,
  modified_on  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_gaps_pk PRIMARY KEY (gap_id),
  -- Удаление модуля удаляет его темы: модуль входит в ключ строки и не меняется (триггер), обнулить его нельзя.
  CONSTRAINT hdk_gaps_f1 FOREIGN KEY (module_id) REFERENCES hdr_product_modules (module_id) ON DELETE CASCADE,
  CONSTRAINT hdk_gaps_f2 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id) ON DELETE SET NULL,
  -- Одна строка на тему источника в модуле; тема без модуля тоже одна.
  CONSTRAINT hdk_gaps_u1 UNIQUE NULLS NOT DISTINCT (source, topic_key, module_id),
  CONSTRAINT hdk_gaps_c1 CHECK (source IN ('search', 'ticket', 'ai_handoff')),
  CONSTRAINT hdk_gaps_c2 CHECK (status IN ('open', 'planned', 'closed')),
  CONSTRAINT hdk_gaps_c3 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_gaps_c4 CHECK (char_length(topic) BETWEEN 1 AND 200),
  CONSTRAINT hdk_gaps_c5 CHECK (char_length(topic_key) BETWEEN 1 AND 200),
  CONSTRAINT hdk_gaps_c6 CHECK (count >= 1),
  CONSTRAINT hdk_gaps_c7 CHECK (cardinality(examples) <= 5)
);

-- Список по частоте в состоянии и за период.
CREATE INDEX hdk_gaps_i1 ON hdk_gaps (status, count DESC, last_seen_on DESC);
CREATE INDEX hdk_gaps_i2 ON hdk_gaps (module_id);
CREATE INDEX hdk_gaps_i3 ON hdk_gaps (article_id) WHERE article_id IS NOT NULL;

COMMENT ON TABLE hdk_gaps IS 'Пробелы в знаниях (KB-26): темы, по которым нет статьи. Источники: поиск без результата, обращения без решения, передачи помощника "нет решения". Текст после маски данных, без пользователя, организации и обращения. Пишет система, читают сотрудники с уровнем 2, состояние меняют с уровня 3';
COMMENT ON COLUMN hdk_gaps.gap_id IS 'Идентификатор темы';
COMMENT ON COLUMN hdk_gaps.module_id IS 'Модуль Smartup темы (из формы обращения или обращения). Пусто: поиск по справке модуля не знает';
COMMENT ON COLUMN hdk_gaps.article_id IS 'Статья, созданная по теме (состояние planned). Пусто: статьи нет';
COMMENT ON COLUMN hdk_gaps.topic IS 'Тема: текст последнего запроса или заголовка обращения после маски данных';
COMMENT ON COLUMN hdk_gaps.topic_key IS 'Ключ темы: свёрнутый текст без стоп-слов, слова по алфавиту. По нему запросы собираются в одну тему';
COMMENT ON COLUMN hdk_gaps.source IS 'Источник: search (поиск без результата), ticket (обращение решено без решения), ai_handoff (помощник передал: нет решения)';
COMMENT ON COLUMN hdk_gaps.locale IS 'Язык последнего запроса темы: ru, uz, en';
COMMENT ON COLUMN hdk_gaps.examples IS 'До пяти разных текстов темы после маски данных, свежие первыми. Уходят заметкой для сотрудников в черновик статьи';
COMMENT ON COLUMN hdk_gaps.count IS 'Сколько раз тема встретилась за последние 90 суток на момент последней сборки';
COMMENT ON COLUMN hdk_gaps.last_seen_on IS 'Когда тема встретилась последний раз';
COMMENT ON COLUMN hdk_gaps.status IS 'Состояние: open (открыт), planned (статья создана), closed (не нужно)';
COMMENT ON COLUMN hdk_gaps.created_by IS 'Кто создал строку. У системы пусто. Заполняет база';
COMMENT ON COLUMN hdk_gaps.created_on IS 'Когда тема появилась. Заполняет база';
COMMENT ON COLUMN hdk_gaps.modified_by IS 'Кто изменил строку последним: сотрудник, сменивший состояние, или пусто у системы. Заполняет база';
COMMENT ON COLUMN hdk_gaps.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_gaps_u1 ON hdk_gaps IS 'Одна строка на тему источника в модуле';
COMMENT ON CONSTRAINT hdk_gaps_c1 ON hdk_gaps IS 'Источник пробела';
COMMENT ON CONSTRAINT hdk_gaps_c2 ON hdk_gaps IS 'Состояние пробела';
COMMENT ON CONSTRAINT hdk_gaps_c3 ON hdk_gaps IS 'Язык портала';
COMMENT ON CONSTRAINT hdk_gaps_c4 ON hdk_gaps IS 'Тема от 1 до 200 знаков';
COMMENT ON CONSTRAINT hdk_gaps_c5 ON hdk_gaps IS 'Ключ темы от 1 до 200 знаков';
COMMENT ON CONSTRAINT hdk_gaps_c6 ON hdk_gaps IS 'Тема встретилась хотя бы раз';
COMMENT ON CONSTRAINT hdk_gaps_c7 ON hdk_gaps IS 'Не больше пяти примеров';
COMMENT ON INDEX hdk_gaps_i1 IS 'Список по частоте в состоянии';
COMMENT ON INDEX hdk_gaps_i2 IS 'Фильтр по модулю и внешний ключ модуля';
COMMENT ON INDEX hdk_gaps_i3 IS 'Внешний ключ статьи темы';

CREATE TRIGGER t_hdk_gaps_stamp
  BEFORE INSERT OR UPDATE ON hdk_gaps
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

CREATE FUNCTION app.hdk_gaps_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.gap_id IS DISTINCT FROM OLD.gap_id OR NEW.source IS DISTINCT FROM OLD.source OR NEW.topic_key IS DISTINCT FROM OLD.topic_key
    OR NEW.module_id IS DISTINCT FROM OLD.module_id THEN
    RAISE EXCEPTION 'Пробел в знаниях: источник, ключ темы и модуль не меняются' USING ERRCODE = '42501';
  END IF;
  -- Сотрудник меняет только состояние и статью темы; тему, счёт, примеры и дату пересчитывает система.
  IF app.actor_type() = 'staff' AND (NEW.topic IS DISTINCT FROM OLD.topic OR NEW.locale IS DISTINCT FROM OLD.locale OR NEW.examples IS DISTINCT FROM OLD.examples
    OR NEW.count IS DISTINCT FROM OLD.count OR NEW.last_seen_on IS DISTINCT FROM OLD.last_seen_on) THEN
    RAISE EXCEPTION 'Пробел в знаниях: сотрудник меняет только состояние и статью темы' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_gaps_guard() IS 'Триггер: источник, ключ темы и модуль пробела не меняются; сотрудник меняет только состояние и статью темы';

CREATE TRIGGER t_hdk_gaps_guard
  BEFORE UPDATE ON hdk_gaps
  FOR EACH ROW EXECUTE FUNCTION app.hdk_gaps_guard();

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
-- app.kb_spaces считает уровни один раз на запрос (внутри SELECT); у не сотрудника массив пуст.
ALTER TABLE hdk_gaps ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_gaps FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_gaps_system_all ON hdk_gaps FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdk_gaps_staff_select ON hdk_gaps FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(2))::uuid[]) > 0);
CREATE POLICY hdk_gaps_reviewer_update ON hdk_gaps FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(3))::uuid[]) > 0)
  WITH CHECK (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(3))::uuid[]) > 0);
COMMENT ON POLICY hdk_gaps_system_all ON hdk_gaps IS 'Пишет и пересчитывает ночная задача kb.gaps под системным актором; она же удаляет открытые темы, которых не видели 13 месяцев';
COMMENT ON POLICY hdk_gaps_staff_select ON hdk_gaps IS 'Читает сотрудник с уровнем 2 хотя бы в одном пространстве (ТЗ 18.5)';
COMMENT ON POLICY hdk_gaps_reviewer_update ON hdk_gaps IS 'Состояние и статью темы меняет сотрудник с уровнем 3 хотя бы в одном пространстве; остальные колонки держит триггер';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_gaps TO hub_app;
