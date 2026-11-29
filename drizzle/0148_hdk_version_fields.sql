-- Поля версии статьи и копии для читателей (веха K1, задача 2; ТЗ KB-02, KB-19, KB-61, 18.8 строки 4363 и 4365;
-- решение 0202). Колонки hdk_article_versions: "коротко" (summary), версия Smartup (product_version), что изменилось
-- (change_note), основа черновика поверх опубликованной (based_on_version_id). Копия hdk_published получает summary и
-- product_version. Ограничение состояний c5, индексы u2, u3 и функцию app.hdk_article_versions_guard() ведёт K2: здесь
-- их нет, неизменность новых колонок держит отдельный триггер t_hdk_article_versions_k1_guard. Миграция не ссылается
-- на объекты K2 (0160-0169) и применяется в любом порядке с ними.
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- hdk_article_versions: новые колонки
-- ---------------------------------------------------------------------------
-- Постоянные значения по умолчанию: колонки добавляются без перезаписи таблицы, триггеры строк не вызываются.
ALTER TABLE hdk_article_versions ADD COLUMN summary text NOT NULL DEFAULT '';
ALTER TABLE hdk_article_versions ADD COLUMN product_version text;
ALTER TABLE hdk_article_versions ADD COLUMN change_note text NOT NULL DEFAULT '';
ALTER TABLE hdk_article_versions ADD COLUMN based_on_version_id uuid;

ALTER TABLE hdk_article_versions ADD CONSTRAINT hdk_article_versions_c7 CHECK (char_length(summary) <= 300);
ALTER TABLE hdk_article_versions ADD CONSTRAINT hdk_article_versions_c8 CHECK (product_version IS NULL OR product_version ~ '^[0-9]{1,2}\.[0-9]{1,3}(\.[0-9]{1,4})?$');
ALTER TABLE hdk_article_versions ADD CONSTRAINT hdk_article_versions_c9 CHECK (char_length(change_note) <= 500);
-- Основа это версия той же статьи и того же языка (цель u4). Пустая основа ключом не проверяется.
ALTER TABLE hdk_article_versions ADD CONSTRAINT hdk_article_versions_f3 FOREIGN KEY (based_on_version_id, article_id, locale)
  REFERENCES hdk_article_versions (version_id, article_id, locale);
CREATE INDEX hdk_article_versions_i2 ON hdk_article_versions (based_on_version_id);

COMMENT ON COLUMN hdk_article_versions.summary IS 'Поле "коротко" (KB-61): ответ в одном-двух предложениях, до 300 знаков. Пишет только сотрудник; у черновиков модели пусто';
COMMENT ON COLUMN hdk_article_versions.product_version IS 'Версия Smartup, для которой актуальна версия статьи (KB-02): 5.12 или 5.12.3. Пусто: не указана';
COMMENT ON COLUMN hdk_article_versions.change_note IS 'Что изменилось в версии, для истории: до 500 знаков. Пусто: не указано';
COMMENT ON COLUMN hdk_article_versions.based_on_version_id IS 'Черновик поверх опубликованной (KB-19): опубликованная версия, с которой начата правка. По ней строится разница. Пусто у первой версии';
COMMENT ON CONSTRAINT hdk_article_versions_c7 ON hdk_article_versions IS 'Поле "коротко" до 300 знаков; не больше двух предложений проверяет код';
COMMENT ON CONSTRAINT hdk_article_versions_c8 ON hdk_article_versions IS 'Версия Smartup вида 5.12 или 5.12.3';
COMMENT ON CONSTRAINT hdk_article_versions_c9 ON hdk_article_versions IS 'Что изменилось: до 500 знаков';
COMMENT ON CONSTRAINT hdk_article_versions_f3 ON hdk_article_versions IS 'Основа черновика: версия той же статьи и того же языка';
COMMENT ON INDEX hdk_article_versions_i2 IS 'Внешний ключ основы черновика';

-- Новые колонки не меняются у опубликованной и прежней версии, как текст (правило 0071); основа черновика ставится при
-- создании и не меняется. Поле "коротко" утверждает человек (KB-61): система и AI-сотрудник его не пишут, их черновики
-- приходят с пустым полем (владелец базы без актора, 'none', как в миграциях, не ограничен). Отдельный триггер, чтобы K2 мог заменить app.hdk_article_versions_guard(), не трогая эти правила.
CREATE FUNCTION app.hdk_article_versions_k1_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.summary <> '' AND app.actor_type() NOT IN ('staff', 'none') THEN
      RAISE EXCEPTION 'Версия: поле "коротко" пишет только сотрудник' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.based_on_version_id IS DISTINCT FROM OLD.based_on_version_id THEN
    RAISE EXCEPTION 'Версия: основа черновика не меняется' USING ERRCODE = '42501';
  END IF;
  IF OLD.state <> 'draft' AND (NEW.summary IS DISTINCT FROM OLD.summary OR NEW.product_version IS DISTINCT FROM OLD.product_version
     OR NEW.change_note IS DISTINCT FROM OLD.change_note) THEN
    RAISE EXCEPTION 'Версия: поля опубликованной и прежней версии не меняются' USING ERRCODE = '42501';
  END IF;
  IF NEW.summary IS DISTINCT FROM OLD.summary AND app.actor_type() NOT IN ('staff', 'none') THEN
    RAISE EXCEPTION 'Версия: поле "коротко" пишет только сотрудник' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_article_versions_k1_guard() IS 'Триггер: "коротко", версия Smartup и что изменилось меняются только у черновика, основа черновика постоянна, "коротко" пишет только сотрудник (KB-61)';

CREATE TRIGGER t_hdk_article_versions_k1_guard
  BEFORE INSERT OR UPDATE ON hdk_article_versions
  FOR EACH ROW EXECUTE FUNCTION app.hdk_article_versions_k1_guard();

-- ---------------------------------------------------------------------------
-- hdk_published: "коротко" и версия Smartup в копии для читателей, предел текста
-- ---------------------------------------------------------------------------
ALTER TABLE hdk_published ADD COLUMN summary text NOT NULL DEFAULT '';
ALTER TABLE hdk_published ADD COLUMN product_version text;
ALTER TABLE hdk_published ADD CONSTRAINT hdk_published_c9 CHECK (char_length(summary) <= 300);
ALTER TABLE hdk_published ADD CONSTRAINT hdk_published_c10 CHECK (product_version IS NULL OR product_version ~ '^[0-9]{1,2}\.[0-9]{1,3}(\.[0-9]{1,4})?$');

-- Предел текста статьи 200 КБ (KB-59, решение 3 плана K1). Существующие копии сверяются до добавления: длиннее предела
-- нет ни одной, иначе миграция останавливается с их числом, а не добавляет ограничение без проверки.
DO $$
DECLARE
  over integer;
BEGIN
  SELECT count(*) INTO over FROM hdk_published WHERE octet_length(body_text) > 200000;
  IF over > 0 THEN
    RAISE EXCEPTION 'hdk_published: % копий длиннее 200000 байт текста, ограничение hdk_published_c11 не добавлено', over;
  END IF;
END
$$;
ALTER TABLE hdk_published ADD CONSTRAINT hdk_published_c11 CHECK (octet_length(body_text) <= 200000);

COMMENT ON COLUMN hdk_published.summary IS 'Поле "коротко" опубликованной версии: страница статьи показывает его первым блоком (KB-61). Пусто: не заполнено';
COMMENT ON COLUMN hdk_published.product_version IS 'Версия Smartup опубликованной версии (KB-02): "актуально для версии Smartup N". Пусто: не указана';
COMMENT ON CONSTRAINT hdk_published_c9 ON hdk_published IS 'Поле "коротко" до 300 знаков';
COMMENT ON CONSTRAINT hdk_published_c10 ON hdk_published IS 'Версия Smartup вида 5.12 или 5.12.3';
COMMENT ON CONSTRAINT hdk_published_c11 ON hdk_published IS 'Текст статьи для поиска до 200000 байт UTF-8 (KB-59)';
