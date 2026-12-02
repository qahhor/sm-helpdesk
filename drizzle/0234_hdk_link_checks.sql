-- Проверка ссылок статей (веха K5, поток Г, задача 12; UX-W-19, UX-W-07, K-T6; решение 18 плана K5, ответ владельца
-- 0245; решение 0243). Строка это итог последней проверки одной ссылки одного блока версии статьи: внутренней (статья
-- портала, сверка по базе) или внешней (сайт из kb.allowed_domains, запрос HEAD через src/security/outbound.ts).
-- Проверка идёт задачей kb.links по кнопке автора и ночным обходом опубликованных копий. Итог это запись системы,
-- журналом аудита не дублируется (как журнал поиска K4).
--
-- Кто что может:
-- - читает сотрудник, которому видна статья (уровень 1 в её пространстве), и система;
-- - пишет, меняет и удаляет только система (задача kb.links);
-- - клиент, посетитель и AI-сотрудник: политик нет, ни одной строки.
-- Строка ссылается на версию своей статьи и своего языка (триггер).

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_link_checks (
  check_id      uuid        NOT NULL DEFAULT uuidv7(),
  article_id    uuid        NOT NULL,
  locale        text        NOT NULL,
  version_id    uuid        NOT NULL,
  block_id      text        NOT NULL,
  url           text        NOT NULL,
  kind          text        NOT NULL,
  state         text        NOT NULL,
  http_status   smallint,
  location_host text,
  fail_count    smallint    NOT NULL DEFAULT 0,
  checked_on    timestamptz NOT NULL DEFAULT now(),
  created_by    text,
  created_on    timestamptz NOT NULL DEFAULT now(),
  modified_by   text,
  modified_on   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_link_checks_pk PRIMARY KEY (check_id),
  CONSTRAINT hdk_link_checks_f1 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id) ON DELETE CASCADE,
  CONSTRAINT hdk_link_checks_f2 FOREIGN KEY (version_id) REFERENCES hdk_article_versions (version_id) ON DELETE CASCADE,
  -- Одна строка на ссылку блока версии: повторная проверка обновляет её и считает неудачи подряд.
  CONSTRAINT hdk_link_checks_u1 UNIQUE (version_id, block_id, url),
  CONSTRAINT hdk_link_checks_c1 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_link_checks_c2 CHECK (kind IN ('internal', 'external')),
  CONSTRAINT hdk_link_checks_c3 CHECK (state IN ('ok', 'redirect', 'broken', 'unreachable', 'blocked', 'skipped')),
  CONSTRAINT hdk_link_checks_c4 CHECK (block_id ~ '^[A-Za-z0-9_-]{8,40}$'),
  CONSTRAINT hdk_link_checks_c5 CHECK (char_length(url) BETWEEN 1 AND 2048),
  CONSTRAINT hdk_link_checks_c6 CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599),
  CONSTRAINT hdk_link_checks_c7 CHECK (location_host IS NULL OR (state = 'redirect' AND char_length(location_host) BETWEEN 1 AND 253)),
  CONSTRAINT hdk_link_checks_c8 CHECK (fail_count BETWEEN 0 AND 100),
  -- Внутренняя ссылка сверяется по базе: ни кода ответа, ни запрета адреса, ни пропуска домена у неё нет.
  CONSTRAINT hdk_link_checks_c9 CHECK (kind = 'external' OR (state IN ('ok', 'broken') AND http_status IS NULL))
);

CREATE INDEX hdk_link_checks_i1 ON hdk_link_checks (article_id, locale);
CREATE INDEX hdk_link_checks_i2 ON hdk_link_checks (checked_on) WHERE state IN ('broken', 'redirect', 'blocked');

COMMENT ON TABLE hdk_link_checks IS 'Итоги проверки ссылок статей (UX-W-19, K-T6): последняя проверка каждой ссылки блока версии. Пишет только система (задача kb.links по кнопке и ночью); читает сотрудник, которому видна статья; клиенту, посетителю и AI-сотруднику закрыто';
COMMENT ON COLUMN hdk_link_checks.check_id IS 'Идентификатор строки';
COMMENT ON COLUMN hdk_link_checks.article_id IS 'Статья. Удаление статьи удаляет строки';
COMMENT ON COLUMN hdk_link_checks.locale IS 'Язык версии';
COMMENT ON COLUMN hdk_link_checks.version_id IS 'Проверенная версия статьи (черновик по кнопке, опубликованная ночью). Удаление версии удаляет строки';
COMMENT ON COLUMN hdk_link_checks.block_id IS 'Устойчивый идентификатор блока со ссылкой';
COMMENT ON COLUMN hdk_link_checks.url IS 'Адрес ссылки как в документе; у блока "ссылка на статью" article:<номер>';
COMMENT ON COLUMN hdk_link_checks.kind IS 'internal: статья портала, сверка по базе; external: внешний сайт';
COMMENT ON COLUMN hdk_link_checks.state IS 'ok; redirect (переадресация не выполнялась, узел назначения в location_host); broken (404, 410, две неудачи подряд, статья не действует или не видна читателям этой копии); unreachable (сайт не ответил, одна неудача); blocked (адрес отклонён сетевым слоем: не https, внутренний адрес, учётная запись); skipped (домен вне kb.allowed_domains, запроса не было)';
COMMENT ON COLUMN hdk_link_checks.http_status IS 'Код ответа сайта на HEAD. Пусто: запроса не было или ответа нет';
COMMENT ON COLUMN hdk_link_checks.location_host IS 'Узел из заголовка Location ответа 3xx. Только у redirect';
COMMENT ON COLUMN hdk_link_checks.fail_count IS 'Неудач подряд (нет ответа, 404, 410, статья недоступна); успешная проверка обнуляет. Две неудачи подряд дают broken';
COMMENT ON COLUMN hdk_link_checks.checked_on IS 'Когда ссылка проверена последний раз';
COMMENT ON COLUMN hdk_link_checks.created_by IS 'Кто создал строку. У системы пусто. Заполняет база';
COMMENT ON COLUMN hdk_link_checks.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_link_checks.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_link_checks.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_link_checks_u1 ON hdk_link_checks IS 'Одна строка на ссылку блока версии; индекс покрывает и внешний ключ версии';
COMMENT ON CONSTRAINT hdk_link_checks_c1 ON hdk_link_checks IS 'Язык из перечня портала';
COMMENT ON CONSTRAINT hdk_link_checks_c2 ON hdk_link_checks IS 'Вид ссылки (LINK_KINDS)';
COMMENT ON CONSTRAINT hdk_link_checks_c3 ON hdk_link_checks IS 'Итог проверки (LINK_STATES)';
COMMENT ON CONSTRAINT hdk_link_checks_c4 ON hdk_link_checks IS 'Идентификатор блока документа (BLOCK_ID)';
COMMENT ON CONSTRAINT hdk_link_checks_c5 ON hdk_link_checks IS 'Адрес не пустой и не длиннее 2048 знаков';
COMMENT ON CONSTRAINT hdk_link_checks_c6 ON hdk_link_checks IS 'Код ответа HTTP';
COMMENT ON CONSTRAINT hdk_link_checks_c7 ON hdk_link_checks IS 'Узел назначения только у переадресации';
COMMENT ON CONSTRAINT hdk_link_checks_c8 ON hdk_link_checks IS 'Счётчик неудач подряд';
COMMENT ON CONSTRAINT hdk_link_checks_c9 ON hdk_link_checks IS 'Внутренняя ссылка: только ok или broken, без кода ответа';
COMMENT ON INDEX hdk_link_checks_i1 IS 'Внешний ключ статьи; итоги статьи и языка для пункта готовности';
COMMENT ON INDEX hdk_link_checks_i2 IS 'Нерабочие ссылки для списка "Ссылки статей"';

CREATE TRIGGER t_hdk_link_checks_stamp
  BEFORE INSERT OR UPDATE ON hdk_link_checks
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- Пишет только система, и ей версии видны: проверка идёт под её актором.
CREATE FUNCTION app.hdk_link_checks_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.hdk_article_versions v WHERE v.version_id = NEW.version_id AND v.article_id = NEW.article_id AND v.locale = NEW.locale) THEN
    RAISE EXCEPTION 'Проверка ссылок: версия не той статьи или не того языка' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_link_checks_guard() IS 'Триггер: строка проверки ссылки ссылается на версию своей статьи и своего языка';

CREATE TRIGGER t_hdk_link_checks_guard
  BEFORE INSERT OR UPDATE ON hdk_link_checks
  FOR EACH ROW EXECUTE FUNCTION app.hdk_link_checks_guard();

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
ALTER TABLE hdk_link_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_link_checks FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_link_checks_system_all ON hdk_link_checks FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdk_link_checks_staff_select ON hdk_link_checks FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 1));
COMMENT ON POLICY hdk_link_checks_system_all ON hdk_link_checks IS 'Система проверяет ссылки, пишет итоги и удаляет строки ссылок, которых в версии больше нет';
COMMENT ON POLICY hdk_link_checks_staff_select ON hdk_link_checks IS 'Итоги видит сотрудник с уровнем 1 в пространстве статьи';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_link_checks TO hub_app;
