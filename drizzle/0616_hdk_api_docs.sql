-- План HDK3, часть В (вариант Б, утверждён владельцем 25.12.2026): база вида "Документация API". Спецификация OpenAPI
-- хранится версиями, каждый метод это обычная статья с постоянным адресом. Читатель, как и раньше, получает текст
-- только из hdk_published: сами спецификации видят только сотрудники.
--
-- Кто что может:
-- - вид базы ставит тот, кто меняет строку пространства (администратор и управляющий, политики hdk_spaces);
-- - спецификации читает сотрудник с уровнем рецензента (3), загружает управляющий (5), публикует публикующий (4):
--   правило "автор не публикует своё" не должно требовать второго управляющего;
-- - клиент и посетитель строк не видят; система читает связь при публикации по дате.
SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_spaces ADD COLUMN kind text NOT NULL DEFAULT 'help';
ALTER TABLE hdk_spaces ADD CONSTRAINT hdk_spaces_c6 CHECK (kind IN ('help', 'api')) NOT VALID;
COMMENT ON COLUMN hdk_spaces.kind IS 'Вид базы: help (статьи) или api (документация API: методы публикуются из спецификации)';
COMMENT ON CONSTRAINT hdk_spaces_c6 ON hdk_spaces IS 'Вид базы из списка';

CREATE TABLE hdk_api_specs (
  spec_id         uuid        NOT NULL DEFAULT uuidv7(),
  space_id        uuid        NOT NULL,
  locale          text        NOT NULL,
  title           text        NOT NULL,
  version         text        NOT NULL,
  file_name       text        NOT NULL,
  fingerprint     text        NOT NULL,
  -- json, а не jsonb: порядок методов и полей в файле это порядок справочника, jsonb его не хранит.
  source          json        NOT NULL,
  operation_count integer     NOT NULL,
  changes         jsonb       NOT NULL DEFAULT '[]',
  status          text        NOT NULL DEFAULT 'draft',
  published_on    timestamptz,
  created_by      text,
  created_on      timestamptz NOT NULL DEFAULT now(),
  modified_by     text,
  modified_on     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_api_specs_pk PRIMARY KEY (spec_id),
  CONSTRAINT hdk_api_specs_f1 FOREIGN KEY (space_id) REFERENCES hdk_spaces (space_id) ON DELETE CASCADE,
  CONSTRAINT hdk_api_specs_c1 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_api_specs_c2 CHECK (length(version) BETWEEN 1 AND 60 AND length(title) <= 200 AND length(file_name) BETWEEN 1 AND 200),
  CONSTRAINT hdk_api_specs_c3 CHECK (operation_count BETWEEN 1 AND 200),
  CONSTRAINT hdk_api_specs_c4 CHECK (status IN ('draft', 'published', 'superseded') AND (status = 'draft') = (published_on IS NULL)),
  CONSTRAINT hdk_api_specs_c5 CHECK (json_typeof(source) = 'object' AND jsonb_typeof(changes) = 'array')
);
CREATE UNIQUE INDEX hdk_api_specs_u1 ON hdk_api_specs (space_id) WHERE status = 'draft';
CREATE UNIQUE INDEX hdk_api_specs_u2 ON hdk_api_specs (space_id) WHERE status = 'published';
CREATE INDEX hdk_api_specs_i1 ON hdk_api_specs (space_id, published_on DESC);
COMMENT ON TABLE hdk_api_specs IS 'Версии спецификации OpenAPI базы вида "Документация API" (план HDK3, В1). Видят только сотрудники, читатель получает методы из hdk_published';
COMMENT ON COLUMN hdk_api_specs.spec_id IS 'Идентификатор версии спецификации';
COMMENT ON COLUMN hdk_api_specs.space_id IS 'База';
COMMENT ON COLUMN hdk_api_specs.locale IS 'Язык описаний в файле: язык оригинала статей методов';
COMMENT ON COLUMN hdk_api_specs.title IS 'Название API из файла';
COMMENT ON COLUMN hdk_api_specs.version IS 'Версия API из файла';
COMMENT ON COLUMN hdk_api_specs.file_name IS 'Имя загруженного файла';
COMMENT ON COLUMN hdk_api_specs.fingerprint IS 'Отпечаток содержимого: тот же файл повторно не загружается';
COMMENT ON COLUMN hdk_api_specs.source IS 'Спецификация без значений ключей и паролей (правила решения 0490)';
COMMENT ON COLUMN hdk_api_specs.operation_count IS 'Число методов, до 200';
COMMENT ON COLUMN hdk_api_specs.changes IS 'Отличия от прежней опубликованной версии (api-diff.ts)';
COMMENT ON COLUMN hdk_api_specs.status IS 'draft (готовится, одна на базу), published (действует, одна на базу), superseded (заменена)';
COMMENT ON COLUMN hdk_api_specs.published_on IS 'Когда версия опубликована';
COMMENT ON COLUMN hdk_api_specs.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_api_specs.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_api_specs.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_api_specs.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON INDEX hdk_api_specs_u1 IS 'Готовится не больше одной версии на базу';
COMMENT ON INDEX hdk_api_specs_u2 IS 'Действует не больше одной версии на базу';
COMMENT ON INDEX hdk_api_specs_i1 IS 'История версий базы';
CREATE TRIGGER t_hdk_api_specs_stamp BEFORE INSERT OR UPDATE ON hdk_api_specs FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdk_api_specs ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_api_specs FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_api_specs_staff_select ON hdk_api_specs FOR SELECT TO hub_app USING (app.actor_type() = 'staff' AND app.kb_level(space_id) >= 3);
CREATE POLICY hdk_api_specs_manager_insert ON hdk_api_specs FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5 AND status = 'draft');
-- Опубликованная версия меняется только на "заменена": её файл остаётся тем, по которому собраны статьи.
CREATE POLICY hdk_api_specs_manager_update ON hdk_api_specs FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5 AND status IN ('draft', 'published'))
  WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5);
-- Публикующий меняет только состояние: готовящаяся становится действующей, действующая заменённой.
CREATE POLICY hdk_api_specs_publisher_update ON hdk_api_specs FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_level(space_id) >= 4 AND status IN ('draft', 'published'))
  WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) >= 4 AND status IN ('published', 'superseded'));
COMMENT ON POLICY hdk_api_specs_publisher_update ON hdk_api_specs IS 'Публикует версию публикующий базы (4)';
COMMENT ON POLICY hdk_api_specs_staff_select ON hdk_api_specs IS 'Спецификации базы видит сотрудник с уровнем рецензента (3) и выше';
COMMENT ON POLICY hdk_api_specs_manager_insert ON hdk_api_specs IS 'Новую версию загружает управляющий базой (5)';
COMMENT ON POLICY hdk_api_specs_manager_update ON hdk_api_specs IS 'Готовит, публикует и заменяет версию управляющий базой (5); заменённая версия не меняется';
GRANT SELECT, INSERT, UPDATE ON hdk_api_specs TO hub_app;

CREATE TABLE hdk_api_methods (
  method_id     uuid        NOT NULL DEFAULT uuidv7(),
  space_id      uuid        NOT NULL,
  article_id    uuid        NOT NULL,
  operation_key text        NOT NULL,
  operation     text,
  created_by    text,
  created_on    timestamptz NOT NULL DEFAULT now(),
  modified_by   text,
  modified_on   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_api_methods_pk PRIMARY KEY (method_id),
  CONSTRAINT hdk_api_methods_f1 FOREIGN KEY (space_id) REFERENCES hdk_spaces (space_id) ON DELETE CASCADE,
  CONSTRAINT hdk_api_methods_f2 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id) ON DELETE CASCADE,
  CONSTRAINT hdk_api_methods_u1 UNIQUE (space_id, operation_key) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT hdk_api_methods_u2 UNIQUE (article_id),
  CONSTRAINT hdk_api_methods_c1 CHECK (length(operation_key) <= 400
    AND ((operation IS NULL AND operation_key IN ('#overview', '#changes')) OR (operation ~ '^(GET|PUT|POST|DELETE|OPTIONS|HEAD|PATCH|TRACE) /' AND length(operation) <= 400)))
);
COMMENT ON TABLE hdk_api_methods IS 'Метод API и его статья: новая версия спецификации обновляет ту же статью, адрес не меняется (план HDK3, В2)';
COMMENT ON COLUMN hdk_api_methods.method_id IS 'Идентификатор связи';
COMMENT ON COLUMN hdk_api_methods.space_id IS 'База';
COMMENT ON COLUMN hdk_api_methods.article_id IS 'Статья метода';
COMMENT ON COLUMN hdk_api_methods.operation_key IS 'Постоянный ключ: метод и путь без имён параметров, #overview (обзор) или #changes (что изменилось)';
COMMENT ON COLUMN hdk_api_methods.operation IS 'Метод и путь для читателя: GET /orders/{id}; у обзора и списка изменений пусто';
COMMENT ON COLUMN hdk_api_methods.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_api_methods.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_api_methods.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_api_methods.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
CREATE TRIGGER t_hdk_api_methods_stamp BEFORE INSERT OR UPDATE ON hdk_api_methods FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdk_api_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_api_methods FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_api_methods_staff_select ON hdk_api_methods FOR SELECT TO hub_app USING (app.actor_type() = 'staff' AND app.kb_level(space_id) >= 1);
CREATE POLICY hdk_api_methods_system_select ON hdk_api_methods FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_api_methods_manager_insert ON hdk_api_methods FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5);
CREATE POLICY hdk_api_methods_publisher_update ON hdk_api_methods FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_level(space_id) >= 4) WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) >= 4);
COMMENT ON POLICY hdk_api_methods_staff_select ON hdk_api_methods IS 'Связь видит сотрудник, которому видна база';
COMMENT ON POLICY hdk_api_methods_system_select ON hdk_api_methods IS 'Система читает связь при публикации по дате';
COMMENT ON POLICY hdk_api_methods_manager_insert ON hdk_api_methods IS 'Связь заводит управляющий базой при загрузке спецификации';
COMMENT ON POLICY hdk_api_methods_publisher_update ON hdk_api_methods IS 'Запись метода и пути меняет публикующий базы (4) при публикации версии';
GRANT SELECT, INSERT, UPDATE ON hdk_api_methods TO hub_app;

-- Метод и путь в копии для читателей: пометка GET или POST в списке методов. Ставит база, а не вызывающий код.
ALTER TABLE hdk_published ADD COLUMN api_operation text;
COMMENT ON COLUMN hdk_published.api_operation IS 'Метод и путь статьи справочника API (GET /orders/{id}); у обычной статьи пусто. Заполняет база';
CREATE FUNCTION app.hdk_published_api_operation() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  NEW.api_operation := (SELECT m.operation FROM public.hdk_api_methods m WHERE m.article_id = NEW.article_id);
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_published_api_operation() IS 'Триггер: метод и путь копии берутся из hdk_api_methods, значение вызывающего кода не принимается';
CREATE TRIGGER t_hdk_published_api_operation BEFORE INSERT OR UPDATE OF version_id, api_operation ON hdk_published
  FOR EACH ROW EXECUTE FUNCTION app.hdk_published_api_operation();
