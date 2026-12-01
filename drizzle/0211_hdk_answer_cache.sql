-- Сохранённые ответы AI посетителям (веха K4, задача 7; ТЗ 18.8 строка 4401 "kb_answer_cache ... Только система.
-- Только для публичных ответов", 18.10; решение 12 плана K4; решение 0236). Таблица с префиксом модуля hdk (решение
-- 0188, пункт 8): в ТЗ kb_answer_cache.
--
-- Повторный вопрос посетителя берётся отсюда без вызова модели. Ключ: HMAC нормализованного вопроса (ключ шифрования
-- портала) и язык; значение: связующая фраза по идентификатору и выбор блоков с версиями копий. Текста статей и
-- вопроса нет. Запись живёт 7 суток; запись, где версия копии хоть одной статьи сменилась, не отдаётся (сверка версий
-- при чтении заменяет сброс по событию публикации). Блоки при показе всё равно читаются из hdk_published от имени
-- посетителя: подменённая запись не отдаст текст клиентской статьи. Читает и пишет только система.

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_answer_cache (
  cache_id      uuid        NOT NULL DEFAULT uuidv7(),
  question_hash text        NOT NULL,
  locale        text        NOT NULL,
  lead_id       text        NOT NULL,
  block_refs    jsonb       NOT NULL,
  article_ids   uuid[]      NOT NULL,
  expires_on    timestamptz NOT NULL,
  created_by    text,
  created_on    timestamptz NOT NULL DEFAULT now(),
  modified_by   text,
  modified_on   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_answer_cache_pk PRIMARY KEY (cache_id),
  CONSTRAINT hdk_answer_cache_c1 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_answer_cache_c2 CHECK (lead_id IN ('direct_answer', 'steps', 'closest_match')),
  CONSTRAINT hdk_answer_cache_c3 CHECK (question_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT hdk_answer_cache_c4 CHECK (jsonb_typeof(block_refs) = 'array' AND jsonb_array_length(block_refs) BETWEEN 1 AND 2),
  CONSTRAINT hdk_answer_cache_c5 CHECK (cardinality(article_ids) BETWEEN 1 AND 2),
  CONSTRAINT hdk_answer_cache_c6 CHECK (created_by IS NULL AND modified_by IS NULL)
);

-- Одна запись на вопрос и язык: новая запись заменяет прежнюю.
CREATE UNIQUE INDEX hdk_answer_cache_u1 ON hdk_answer_cache (question_hash, locale);
-- Ночная очистка истёкших записей.
CREATE INDEX hdk_answer_cache_i1 ON hdk_answer_cache (expires_on);

COMMENT ON TABLE hdk_answer_cache IS 'Сохранённые ответы AI посетителям (ТЗ 18.8, kb_answer_cache): HMAC вопроса и язык, связующая фраза по шаблону, выбор блоков с версиями копий, срок 7 суток. Без текста. Только система';
COMMENT ON COLUMN hdk_answer_cache.cache_id IS 'Идентификатор записи';
COMMENT ON COLUMN hdk_answer_cache.question_hash IS 'HMAC-SHA256 нормализованного вопроса после очистки, шестнадцатеричный. Сам вопрос не хранится';
COMMENT ON COLUMN hdk_answer_cache.locale IS 'Язык вопроса: ru, uz, en';
COMMENT ON COLUMN hdk_answer_cache.lead_id IS 'Связующая фраза: идентификатор утверждённого шаблона';
COMMENT ON COLUMN hdk_answer_cache.block_refs IS 'Выбор: массив из одного-двух объектов { articleId, locale, versionId, blockIds }. Версия копии сверяется при чтении';
COMMENT ON COLUMN hdk_answer_cache.article_ids IS 'Статьи ответа';
COMMENT ON COLUMN hdk_answer_cache.expires_on IS 'До какого времени запись отдаётся: 7 суток после записи';
COMMENT ON COLUMN hdk_answer_cache.created_by IS 'Всегда пусто: пишет система';
COMMENT ON COLUMN hdk_answer_cache.created_on IS 'Когда записано. Заполняет база';
COMMENT ON COLUMN hdk_answer_cache.modified_by IS 'Всегда пусто: пишет система';
COMMENT ON COLUMN hdk_answer_cache.modified_on IS 'Когда заменено. Заполняет база';
COMMENT ON CONSTRAINT hdk_answer_cache_c1 ON hdk_answer_cache IS 'Язык портала';
COMMENT ON CONSTRAINT hdk_answer_cache_c2 ON hdk_answer_cache IS 'Связующая фраза только из утверждённых шаблонов';
COMMENT ON CONSTRAINT hdk_answer_cache_c3 ON hdk_answer_cache IS 'HMAC вопроса: 64 шестнадцатеричных знака';
COMMENT ON CONSTRAINT hdk_answer_cache_c4 ON hdk_answer_cache IS 'Выбор из одной-двух статей';
COMMENT ON CONSTRAINT hdk_answer_cache_c5 ON hdk_answer_cache IS 'Статей одна или две';
COMMENT ON CONSTRAINT hdk_answer_cache_c6 ON hdk_answer_cache IS 'У записи нет автора: пишет только система';
COMMENT ON INDEX hdk_answer_cache_u1 IS 'Одна запись на вопрос и язык';
COMMENT ON INDEX hdk_answer_cache_i1 IS 'Очистка истёкших записей';

CREATE TRIGGER t_hdk_answer_cache_stamp
  BEFORE INSERT OR UPDATE ON hdk_answer_cache
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
-- Только система. Сотруднику, клиенту, посетителю и AI-сотруднику политик нет.
ALTER TABLE hdk_answer_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_answer_cache FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_answer_cache_system_all ON hdk_answer_cache FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
COMMENT ON POLICY hdk_answer_cache_system_all ON hdk_answer_cache IS 'Пишет задача kb.answer, читает точка входа вопроса посетителя, истёкшие удаляет ночная очистка';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_answer_cache TO hub_app;
