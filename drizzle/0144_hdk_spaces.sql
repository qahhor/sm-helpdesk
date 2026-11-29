-- Пространства, разделы и уровни доступа сотрудников к пространству (веха K0, задача 2; ТЗ 18.5, 18.8, 18.10; KB-25,
-- KB-33; решения 0188 и 0191). Таблицы с префиксом модуля hdk, как таблицы знаний этапа 1 (решение 0188, пункт 8).
--
-- Уровни (ТЗ 18.5): 0 нет доступа, 1 читатель, 2 автор, 3 рецензент, 4 публикующий, 5 управляющий; уровень N включает
-- права всех уровней ниже. Уровень сотрудника в пространстве даёт app.kb_level(space_id): личная запись
-- hdk_space_members (user_id) заменяет запись его роли, нет ни одной записи: 0; администратор портала всегда 5; не
-- сотрудник (клиент, система, агент, посетитель): 0. Система уровнями не пользуется, у неё свои политики.
--
-- В K0 права по ролям остаются как на этапе 1 (решение 0188, пункт 4): уровни ролей по умолчанию повторяют функции
-- app.kb_can_write() и app.kb_can_publish() миграции 0071. agent_l1 автор (2), agent_l2 и care публикующие (4), product
-- читатель (1), admin управляющий (5), во всех трёх пространствах. Уровни 18.5 вводит K2.
--
-- Три пространства по умолчанию с постоянными кодами и идентификаторами: help ("Справка", открыто до public), clients
-- ("Для клиентов", до clients), internal ("Внутреннее", только сотрудникам). Названия на трёх языках это данные, их
-- правит управляющий. Строки по умолчанию пишет функция app.hdk_default_spaces(): её вызывает эта миграция и набор
-- интеграционных тестов после очистки таблиц (tests/integration/setup/each.ts).
--
-- Данные пишутся до FORCE ROW LEVEL SECURITY: владелец таблицы без принуждения политики обходит, после принуждения у
-- него только политики чтения *_owner_select для функций SECURITY DEFINER (app.kb_level и проверки разделов).

CREATE FUNCTION app.audience_rank(audience text) RETURNS integer LANGUAGE sql IMMUTABLE AS
$$ SELECT CASE audience WHEN 'internal' THEN 1 WHEN 'clients' THEN 2 WHEN 'public' THEN 3 END $$;
COMMENT ON FUNCTION app.audience_rank(text) IS 'Ширина аудитории: internal 1, clients 2, public 3, иное пусто. Статья не шире своего пространства (ТЗ 18.10)';

CREATE SEQUENCE hdk_sections_number_sq START 1;
COMMENT ON SEQUENCE hdk_sections_number_sq IS 'Номера разделов для адреса /kb/s/<номер>-<slug> (веха K3). Пропуски возможны';

-- ---------------------------------------------------------------------------
-- hdk_spaces: пространства базы знаний
-- ---------------------------------------------------------------------------
CREATE TABLE hdk_spaces (
  space_id        uuid        NOT NULL DEFAULT uuidv7(),
  code            text        NOT NULL,
  max_audience    text        NOT NULL,
  approval_policy jsonb       NOT NULL DEFAULT '{"steps": 1, "self_publish": true}',
  position        integer     NOT NULL DEFAULT 0,
  is_default      boolean     NOT NULL DEFAULT false,
  created_by      text,
  created_on      timestamptz NOT NULL DEFAULT now(),
  modified_by     text,
  modified_on     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_spaces_pk PRIMARY KEY (space_id),
  CONSTRAINT hdk_spaces_u1 UNIQUE (code),
  -- Цель составного внешнего ключа статьи: hdk_articles.space_max_audience всегда равна пространству (миграция 0145).
  CONSTRAINT hdk_spaces_u2 UNIQUE (space_id, max_audience),
  CONSTRAINT hdk_spaces_c1 CHECK (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  CONSTRAINT hdk_spaces_c2 CHECK (max_audience IN ('internal', 'clients', 'public')),
  CONSTRAINT hdk_spaces_c3 CHECK (jsonb_typeof(approval_policy) = 'object'
                                  AND jsonb_typeof(approval_policy -> 'steps') = 'number' AND (approval_policy ->> 'steps')::numeric IN (1, 2, 3)
                                  AND jsonb_typeof(approval_policy -> 'self_publish') = 'boolean'
                                  AND approval_policy - 'steps' - 'self_publish' = '{}'::jsonb),
  CONSTRAINT hdk_spaces_c4 CHECK (position >= 0)
);

COMMENT ON TABLE hdk_spaces IS 'Пространства базы знаний (KB-33): Справка, Для клиентов, Внутреннее и созданные администратором. Статья не шире пространства';
COMMENT ON COLUMN hdk_spaces.space_id IS 'Идентификатор пространства. У трёх пространств по умолчанию постоянный';
COMMENT ON COLUMN hdk_spaces.code IS 'Постоянный код для адресов и кода: help, clients, internal у пространств по умолчанию. Не меняется';
COMMENT ON COLUMN hdk_spaces.max_audience IS 'Самая широкая аудитория статей пространства: internal, clients или public. Сузить нельзя, пока есть статьи шире (миграция 0145)';
COMMENT ON COLUMN hdk_spaces.approval_policy IS 'Правило согласования (KB-43): { steps: 1..3, self_publish }. Хранится с K0, действует с K2';
COMMENT ON COLUMN hdk_spaces.position IS 'Порядок пространства в списке, задаётся вручную';
COMMENT ON COLUMN hdk_spaces.is_default IS 'Пространство по умолчанию: создано миграцией, не удаляется';
COMMENT ON COLUMN hdk_spaces.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_spaces.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_spaces.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_spaces.modified_on IS 'Когда строка изменена последний раз. Заполняет база';

CREATE TRIGGER t_hdk_spaces_stamp
  BEFORE INSERT OR UPDATE ON hdk_spaces
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

CREATE FUNCTION app.hdk_spaces_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.code IS DISTINCT FROM OLD.code OR NEW.is_default IS DISTINCT FROM OLD.is_default THEN
    RAISE EXCEPTION 'Пространство: код и признак пространства по умолчанию не меняются' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_spaces_guard() IS 'Триггер: код пространства и признак пространства по умолчанию постоянны';

CREATE TRIGGER t_hdk_spaces_guard
  BEFORE UPDATE ON hdk_spaces
  FOR EACH ROW EXECUTE FUNCTION app.hdk_spaces_guard();

-- ---------------------------------------------------------------------------
-- hdk_space_translations: название и описание пространства на языке
-- ---------------------------------------------------------------------------
CREATE TABLE hdk_space_translations (
  translation_id uuid        NOT NULL DEFAULT uuidv7(),
  space_id       uuid        NOT NULL,
  locale         text        NOT NULL,
  name           text        NOT NULL,
  description    text        NOT NULL DEFAULT '',
  created_by     text,
  created_on     timestamptz NOT NULL DEFAULT now(),
  modified_by    text,
  modified_on    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_space_translations_pk PRIMARY KEY (translation_id),
  CONSTRAINT hdk_space_translations_f1 FOREIGN KEY (space_id) REFERENCES hdk_spaces (space_id),
  -- Индекс u1 покрывает внешний ключ пространства.
  CONSTRAINT hdk_space_translations_u1 UNIQUE (space_id, locale),
  CONSTRAINT hdk_space_translations_c1 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_space_translations_c2 CHECK (char_length(btrim(name)) BETWEEN 1 AND 120 AND name = btrim(name)),
  CONSTRAINT hdk_space_translations_c3 CHECK (char_length(description) <= 500)
);

COMMENT ON TABLE hdk_space_translations IS 'Название и описание пространства на ru, uz, en (решение 7 плана K0): данные, их правит управляющий пространством';
COMMENT ON COLUMN hdk_space_translations.translation_id IS 'Идентификатор строки языка';
COMMENT ON COLUMN hdk_space_translations.space_id IS 'Пространство';
COMMENT ON COLUMN hdk_space_translations.locale IS 'Язык: ru, uz, en';
COMMENT ON COLUMN hdk_space_translations.name IS 'Название пространства, до 120 знаков';
COMMENT ON COLUMN hdk_space_translations.description IS 'Описание пространства, до 500 знаков. Пусто: без описания';
COMMENT ON COLUMN hdk_space_translations.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_space_translations.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_space_translations.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_space_translations.modified_on IS 'Когда строка изменена последний раз. Заполняет база';

CREATE TRIGGER t_hdk_space_translations_stamp
  BEFORE INSERT OR UPDATE ON hdk_space_translations
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- ---------------------------------------------------------------------------
-- hdk_sections: разделы пространства, до трёх уровней вложенности
-- ---------------------------------------------------------------------------
CREATE TABLE hdk_sections (
  section_id  uuid        NOT NULL DEFAULT uuidv7(),
  space_id    uuid        NOT NULL,
  parent_id   uuid,
  position    integer     NOT NULL DEFAULT 0,
  module_id   uuid,
  number      bigint      NOT NULL DEFAULT nextval('hdk_sections_number_sq'),
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_sections_pk PRIMARY KEY (section_id),
  CONSTRAINT hdk_sections_f1 FOREIGN KEY (space_id) REFERENCES hdk_spaces (space_id),
  -- Родитель в том же пространстве: составной ключ на hdk_sections_u2.
  CONSTRAINT hdk_sections_f2 FOREIGN KEY (parent_id, space_id) REFERENCES hdk_sections (section_id, space_id),
  CONSTRAINT hdk_sections_f3 FOREIGN KEY (module_id) REFERENCES hdr_product_modules (module_id),
  CONSTRAINT hdk_sections_u1 UNIQUE (number),
  -- Цель составных ключей родителя и статьи (миграция 0145): раздел из того же пространства.
  CONSTRAINT hdk_sections_u2 UNIQUE (section_id, space_id),
  CONSTRAINT hdk_sections_c1 CHECK (position >= 0),
  CONSTRAINT hdk_sections_c2 CHECK (parent_id IS DISTINCT FROM section_id)
);

CREATE INDEX hdk_sections_i1 ON hdk_sections (space_id, parent_id, position);
CREATE INDEX hdk_sections_i2 ON hdk_sections (parent_id, space_id);
CREATE INDEX hdk_sections_i3 ON hdk_sections (module_id);

COMMENT ON TABLE hdk_sections IS 'Разделы пространства (KB-33): до трёх уровней вложенности, порядок вручную. Видны тем, кому видно пространство';
COMMENT ON COLUMN hdk_sections.section_id IS 'Идентификатор раздела';
COMMENT ON COLUMN hdk_sections.space_id IS 'Пространство раздела. Не меняется';
COMMENT ON COLUMN hdk_sections.parent_id IS 'Родительский раздел того же пространства. Пусто: раздел верхнего уровня';
COMMENT ON COLUMN hdk_sections.position IS 'Порядок среди разделов того же родителя, задаётся вручную';
COMMENT ON COLUMN hdk_sections.module_id IS 'Модуль Smartup, которому посвящён раздел (KB-16). Пусто: раздел не по модулю';
COMMENT ON COLUMN hdk_sections.number IS 'Номер раздела для адреса /kb/s/<номер>-<slug>. Задаёт база, не меняется';
COMMENT ON COLUMN hdk_sections.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_sections.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_sections.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_sections.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
ALTER SEQUENCE hdk_sections_number_sq OWNED BY hdk_sections.number;

CREATE TRIGGER t_hdk_sections_stamp
  BEFORE INSERT OR UPDATE ON hdk_sections
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- Глубина и цикл считаются по всем разделам, а не по видимым актору: функции с правами владельца (политика
-- hdk_sections_owner_select). Предел обхода 10 шагов: глубже трёх база не пускает, цикл обрывается.
CREATE FUNCTION app.hdk_section_depth(section uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  WITH RECURSIVE up(section_id, parent_id, depth) AS (
    SELECT s.section_id, s.parent_id, 1 FROM public.hdk_sections s WHERE s.section_id = section
    UNION ALL
    SELECT s.section_id, s.parent_id, up.depth + 1 FROM public.hdk_sections s JOIN up ON s.section_id = up.parent_id WHERE up.depth < 10
  )
  SELECT coalesce(max(depth), 0) FROM up
$$;
COMMENT ON FUNCTION app.hdk_section_depth(uuid) IS 'Уровень раздела: 1 у раздела верхнего уровня, 0 у пустого значения. Для проверки вложенности';

CREATE FUNCTION app.hdk_section_height(section uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  WITH RECURSIVE down(section_id, height) AS (
    SELECT s.section_id, 1 FROM public.hdk_sections s WHERE s.section_id = section
    UNION ALL
    SELECT s.section_id, down.height + 1 FROM public.hdk_sections s JOIN down ON s.parent_id = down.section_id WHERE down.height < 10
  )
  SELECT coalesce(max(height), 1) FROM down
$$;
COMMENT ON FUNCTION app.hdk_section_height(uuid) IS 'Сколько уровней занимает раздел вместе с вложенными: 1 у раздела без вложенных';

CREATE FUNCTION app.hdk_section_is_below(section uuid, ancestor uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  WITH RECURSIVE up(section_id, parent_id, depth) AS (
    SELECT s.section_id, s.parent_id, 1 FROM public.hdk_sections s WHERE s.section_id = section
    UNION ALL
    SELECT s.section_id, s.parent_id, up.depth + 1 FROM public.hdk_sections s JOIN up ON s.section_id = up.parent_id WHERE up.depth < 10
  )
  SELECT EXISTS (SELECT 1 FROM up WHERE up.section_id = ancestor)
$$;
COMMENT ON FUNCTION app.hdk_section_is_below(uuid, uuid) IS 'Истина, если раздел section сам ancestor или вложен в него: перенос раздела внутрь себя это цикл';

CREATE FUNCTION app.hdk_sections_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.space_id IS DISTINCT FROM OLD.space_id OR NEW.number IS DISTINCT FROM OLD.number) THEN
    RAISE EXCEPTION 'Раздел: пространство и номер не меняются' USING ERRCODE = '42501';
  END IF;
  IF NEW.parent_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.parent_id IS DISTINCT FROM OLD.parent_id) THEN
    IF TG_OP = 'UPDATE' AND app.hdk_section_is_below(NEW.parent_id, NEW.section_id) THEN
      RAISE EXCEPTION 'Раздел: нельзя вложить раздел в него самого' USING ERRCODE = '23514';
    END IF;
    IF app.hdk_section_depth(NEW.parent_id) + (CASE WHEN TG_OP = 'UPDATE' THEN app.hdk_section_height(NEW.section_id) ELSE 1 END) > 3 THEN
      RAISE EXCEPTION 'Раздел: больше трёх уровней вложенности' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_sections_guard() IS 'Триггер: пространство и номер раздела постоянны, не больше трёх уровней (KB-33), нет цикла. Родитель из того же пространства держит ключ hdk_sections_f2';

CREATE TRIGGER t_hdk_sections_guard
  BEFORE INSERT OR UPDATE ON hdk_sections
  FOR EACH ROW EXECUTE FUNCTION app.hdk_sections_guard();

-- ---------------------------------------------------------------------------
-- hdk_section_translations: название и адрес раздела на языке
-- ---------------------------------------------------------------------------
CREATE TABLE hdk_section_translations (
  translation_id uuid        NOT NULL DEFAULT uuidv7(),
  section_id     uuid        NOT NULL,
  locale         text        NOT NULL,
  name           text        NOT NULL,
  slug           text        NOT NULL DEFAULT '',
  created_by     text,
  created_on     timestamptz NOT NULL DEFAULT now(),
  modified_by    text,
  modified_on    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_section_translations_pk PRIMARY KEY (translation_id),
  CONSTRAINT hdk_section_translations_f1 FOREIGN KEY (section_id) REFERENCES hdk_sections (section_id) ON DELETE CASCADE,
  -- Индекс u1 покрывает внешний ключ раздела.
  CONSTRAINT hdk_section_translations_u1 UNIQUE (section_id, locale),
  CONSTRAINT hdk_section_translations_c1 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_section_translations_c2 CHECK (char_length(btrim(name)) BETWEEN 1 AND 120 AND name = btrim(name)),
  CONSTRAINT hdk_section_translations_c3 CHECK (char_length(slug) <= 120 AND slug ~ '^[a-z0-9]*(-[a-z0-9]+)*$')
);

COMMENT ON TABLE hdk_section_translations IS 'Название и адрес раздела на ru, uz, en: данные, их правит управляющий пространством';
COMMENT ON COLUMN hdk_section_translations.translation_id IS 'Идентификатор строки языка';
COMMENT ON COLUMN hdk_section_translations.section_id IS 'Раздел. Удаление раздела удаляет его названия';
COMMENT ON COLUMN hdk_section_translations.locale IS 'Язык: ru, uz, en';
COMMENT ON COLUMN hdk_section_translations.name IS 'Название раздела, до 120 знаков';
COMMENT ON COLUMN hdk_section_translations.slug IS 'Часть адреса после номера: /kb/s/<номер>-<slug>. Строчные латинские буквы, цифры и дефисы';
COMMENT ON COLUMN hdk_section_translations.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_section_translations.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_section_translations.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_section_translations.modified_on IS 'Когда строка изменена последний раз. Заполняет база';

CREATE TRIGGER t_hdk_section_translations_stamp
  BEFORE INSERT OR UPDATE ON hdk_section_translations
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- ---------------------------------------------------------------------------
-- hdk_space_members: уровни ролей и личные уровни сотрудников в пространстве
-- ---------------------------------------------------------------------------
CREATE TABLE hdk_space_members (
  member_id   uuid        NOT NULL DEFAULT uuidv7(),
  space_id    uuid        NOT NULL,
  role        text,
  user_id     uuid,
  level       smallint    NOT NULL,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_space_members_pk PRIMARY KEY (member_id),
  CONSTRAINT hdk_space_members_f1 FOREIGN KEY (space_id) REFERENCES hdk_spaces (space_id),
  CONSTRAINT hdk_space_members_f2 FOREIGN KEY (user_id) REFERENCES auth."user" ("id") ON DELETE CASCADE,
  -- Индексы u1 и u2 покрывают внешний ключ пространства.
  CONSTRAINT hdk_space_members_u1 UNIQUE (space_id, role),
  CONSTRAINT hdk_space_members_u2 UNIQUE (space_id, user_id),
  CONSTRAINT hdk_space_members_c1 CHECK (num_nonnulls(role, user_id) = 1),
  CONSTRAINT hdk_space_members_c2 CHECK (role IS NULL OR role IN ('agent_l1', 'agent_l2', 'care', 'product', 'admin')),
  CONSTRAINT hdk_space_members_c3 CHECK (level BETWEEN 0 AND 5)
);

CREATE INDEX hdk_space_members_i1 ON hdk_space_members (user_id);

COMMENT ON TABLE hdk_space_members IS 'Уровни доступа к пространству (KB-25, ТЗ 18.5): запись роли или личная запись сотрудника. Читают и меняют управляющие пространством';
COMMENT ON COLUMN hdk_space_members.member_id IS 'Идентификатор записи';
COMMENT ON COLUMN hdk_space_members.space_id IS 'Пространство';
COMMENT ON COLUMN hdk_space_members.role IS 'Роль сотрудника, для которой записан уровень. Пусто у личной записи';
COMMENT ON COLUMN hdk_space_members.user_id IS 'Сотрудник личной записи: она заменяет уровень его роли. Пусто у записи роли';
COMMENT ON COLUMN hdk_space_members.level IS 'Уровень: 0 нет доступа, 1 читатель, 2 автор, 3 рецензент, 4 публикующий, 5 управляющий';
COMMENT ON COLUMN hdk_space_members.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_space_members.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_space_members.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_space_members.modified_on IS 'Когда строка изменена последний раз. Заполняет база';

CREATE TRIGGER t_hdk_space_members_stamp
  BEFORE INSERT OR UPDATE ON hdk_space_members
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- Управляющий не лишает администратора портала доступа: запись роли admin только с уровнем 5, не меняется и не
-- удаляется. Пространство, роль и сотрудник записи постоянны: другой уровень это правка level.
CREATE FUNCTION app.hdk_space_members_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.role = 'admin' AND NEW.level <> 5 THEN
      RAISE EXCEPTION 'Уровень: у роли admin всегда 5' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.role = 'admin' THEN
    RAISE EXCEPTION 'Уровень: запись роли admin не меняется и не удаляется' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NEW.space_id IS DISTINCT FROM OLD.space_id OR NEW.role IS DISTINCT FROM OLD.role OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Уровень: пространство, роль и сотрудник записи не меняются' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_space_members_guard() IS 'Триггер: запись роли admin только с уровнем 5 и неизменна; пространство, роль и сотрудник записи постоянны';

CREATE TRIGGER t_hdk_space_members_guard
  BEFORE INSERT OR UPDATE OR DELETE ON hdk_space_members
  FOR EACH ROW EXECUTE FUNCTION app.hdk_space_members_guard();

-- ---------------------------------------------------------------------------
-- Уровень актора в пространстве
-- ---------------------------------------------------------------------------
-- Сравнение user_id текстом: идентификатор актора в app.user_id() не обязан быть uuid (тестовые акторы).
CREATE FUNCTION app.kb_level(space uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE
    WHEN app.actor_type() <> 'staff' OR space IS NULL THEN 0
    WHEN app.staff_role() = 'admin' THEN 5
    ELSE coalesce(
      (SELECT m.level FROM public.hdk_space_members m WHERE m.space_id = space AND m.user_id::text = app.user_id()),
      (SELECT m.level FROM public.hdk_space_members m WHERE m.space_id = space AND m.role = app.staff_role()),
      0)
  END
$$;
COMMENT ON FUNCTION app.kb_level(uuid) IS 'Уровень сотрудника в пространстве (ТЗ 18.5): личная запись заменяет запись роли, нет записи: 0, admin всегда 5, не сотрудник: 0';

-- Политики статей сравнивают space_id с этим массивом внутри (SELECT ...): функция считается один раз на запрос, а не
-- на каждую строку (план K0, "На что смотреть при проверке", пункт 9).
CREATE FUNCTION app.kb_spaces(min_level integer) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT coalesce(array_agg(s.space_id), '{}') FROM public.hdk_spaces s WHERE app.kb_level(s.space_id) >= min_level $$;
COMMENT ON FUNCTION app.kb_spaces(integer) IS 'Пространства, где уровень сотрудника не ниже min_level. Для политик: space_id = ANY ((SELECT app.kb_spaces(n))::uuid[])';

CREATE FUNCTION app.kb_space_visible(space uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE app.actor_type()
    WHEN 'system' THEN EXISTS (SELECT 1 FROM public.hdk_spaces s WHERE s.space_id = space)
    WHEN 'staff' THEN app.kb_level(space) >= 1
    WHEN 'client' THEN EXISTS (SELECT 1 FROM public.hdk_spaces s WHERE s.space_id = space AND s.max_audience IN ('public', 'clients'))
    WHEN 'public' THEN EXISTS (SELECT 1 FROM public.hdk_spaces s WHERE s.space_id = space AND s.max_audience = 'public')
    ELSE false
  END
$$;
COMMENT ON FUNCTION app.kb_space_visible(uuid) IS 'Видно ли пространство актору: система все, сотрудник с уровня 1, клиент открытые до clients и public, посетитель только public';

-- ---------------------------------------------------------------------------
-- Пространства и уровни по умолчанию
-- ---------------------------------------------------------------------------
CREATE FUNCTION app.hdk_default_spaces() RETURNS void LANGUAGE sql AS
$$
  INSERT INTO public.hdk_spaces (space_id, code, max_audience, approval_policy, position, is_default) VALUES
    ('019ac000-0000-7000-8000-000000000001', 'help', 'public', '{"steps": 1, "self_publish": false}', 1, true),
    ('019ac000-0000-7000-8000-000000000002', 'clients', 'clients', '{"steps": 1, "self_publish": true}', 2, true),
    ('019ac000-0000-7000-8000-000000000003', 'internal', 'internal', '{"steps": 1, "self_publish": true}', 3, true)
  ON CONFLICT DO NOTHING;
  INSERT INTO public.hdk_space_translations (space_id, locale, name) VALUES
    ('019ac000-0000-7000-8000-000000000001', 'ru', 'Справка'),
    ('019ac000-0000-7000-8000-000000000001', 'uz', 'Ma''lumotnoma'),
    ('019ac000-0000-7000-8000-000000000001', 'en', 'Help'),
    ('019ac000-0000-7000-8000-000000000002', 'ru', 'Для клиентов'),
    ('019ac000-0000-7000-8000-000000000002', 'uz', 'Mijozlar uchun'),
    ('019ac000-0000-7000-8000-000000000002', 'en', 'For clients'),
    ('019ac000-0000-7000-8000-000000000003', 'ru', 'Внутреннее'),
    ('019ac000-0000-7000-8000-000000000003', 'uz', 'Ichki'),
    ('019ac000-0000-7000-8000-000000000003', 'en', 'Internal')
  ON CONFLICT DO NOTHING;
  INSERT INTO public.hdk_space_members (space_id, role, level)
  SELECT s.space_id, r.role, r.level
    FROM public.hdk_spaces s
   CROSS JOIN (VALUES ('agent_l1', 2), ('agent_l2', 4), ('care', 4), ('product', 1), ('admin', 5)) r(role, level)
   WHERE s.is_default
  ON CONFLICT DO NOTHING;
$$;
COMMENT ON FUNCTION app.hdk_default_spaces() IS 'Три пространства по умолчанию, их названия и уровни ролей как на этапе 1 (решение 0188, пункт 4). Повторный вызов ничего не меняет';

SELECT app.hdk_default_spaces();

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
ALTER TABLE hdk_spaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_spaces FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_spaces_staff_select ON hdk_spaces FOR SELECT TO hub_app USING (app.actor_type() = 'staff' AND app.kb_level(space_id) >= 1);
CREATE POLICY hdk_spaces_system_select ON hdk_spaces FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_spaces_client_select ON hdk_spaces FOR SELECT TO hub_app USING (app.actor_type() = 'client' AND max_audience IN ('public', 'clients'));
CREATE POLICY hdk_spaces_public_select ON hdk_spaces FOR SELECT TO hub_app USING (app.actor_type() = 'public' AND max_audience = 'public');
CREATE POLICY hdk_spaces_admin_insert ON hdk_spaces FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() = 'admin' AND NOT is_default);
CREATE POLICY hdk_spaces_manager_update ON hdk_spaces FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5) WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5);
CREATE POLICY hdk_spaces_owner_select ON hdk_spaces FOR SELECT TO hub_owner USING (true);
COMMENT ON POLICY hdk_spaces_staff_select ON hdk_spaces IS 'Сотрудник видит пространства, где его уровень не ниже 1 (читатель)';
COMMENT ON POLICY hdk_spaces_system_select ON hdk_spaces IS 'Система видит все пространства';
COMMENT ON POLICY hdk_spaces_client_select ON hdk_spaces IS 'Клиент видит пространства, открытые до clients или public';
COMMENT ON POLICY hdk_spaces_public_select ON hdk_spaces IS 'Посетитель без входа видит только публичные пространства (веха K3)';
COMMENT ON POLICY hdk_spaces_admin_insert ON hdk_spaces IS 'Новое пространство создаёт администратор портала; пространства по умолчанию только миграция';
COMMENT ON POLICY hdk_spaces_manager_update ON hdk_spaces IS 'Пространство правит управляющий (уровень 5): аудиторию, правило согласования, порядок';
COMMENT ON POLICY hdk_spaces_owner_select ON hdk_spaces IS 'Владелец читает пространства в функциях SECURITY DEFINER (уровень, проверка аудитории)';
GRANT SELECT, INSERT, UPDATE ON hdk_spaces TO hub_app;

ALTER TABLE hdk_space_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_space_translations FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_space_translations_actor_select ON hdk_space_translations FOR SELECT TO hub_app USING (app.kb_space_visible(space_id));
CREATE POLICY hdk_space_translations_manager_insert ON hdk_space_translations FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5);
CREATE POLICY hdk_space_translations_manager_update ON hdk_space_translations FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5) WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5);
COMMENT ON POLICY hdk_space_translations_actor_select ON hdk_space_translations IS 'Названия пространства видит тот, кому видно пространство (app.kb_space_visible)';
COMMENT ON POLICY hdk_space_translations_manager_insert ON hdk_space_translations IS 'Название на новом языке добавляет управляющий пространством';
COMMENT ON POLICY hdk_space_translations_manager_update ON hdk_space_translations IS 'Название правит управляющий пространством';
GRANT SELECT, INSERT, UPDATE ON hdk_space_translations TO hub_app;

ALTER TABLE hdk_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_sections FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_sections_actor_select ON hdk_sections FOR SELECT TO hub_app USING (app.kb_space_visible(space_id));
CREATE POLICY hdk_sections_manager_insert ON hdk_sections FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5));
CREATE POLICY hdk_sections_manager_update ON hdk_sections FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5) WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5);
CREATE POLICY hdk_sections_manager_delete ON hdk_sections FOR DELETE TO hub_app USING (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5);
CREATE POLICY hdk_sections_owner_select ON hdk_sections FOR SELECT TO hub_owner USING (true);
COMMENT ON POLICY hdk_sections_actor_select ON hdk_sections IS 'Разделы видит тот, кому видно пространство (app.kb_space_visible)';
COMMENT ON POLICY hdk_sections_manager_insert ON hdk_sections IS 'Раздел создаёт управляющий пространством; система создаёт разделы модулей при распределении решений (KB-35)';
COMMENT ON POLICY hdk_sections_manager_update ON hdk_sections IS 'Порядок и родителя раздела меняет управляющий пространством';
COMMENT ON POLICY hdk_sections_manager_delete ON hdk_sections IS 'Пустой раздел удаляет управляющий; раздел со статьями или вложенными разделами не удаляется (внешние ключи)';
COMMENT ON POLICY hdk_sections_owner_select ON hdk_sections IS 'Владелец читает разделы в функциях SECURITY DEFINER (глубина, цикл, раздел модуля)';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_sections TO hub_app;
GRANT USAGE ON SEQUENCE hdk_sections_number_sq TO hub_app;

ALTER TABLE hdk_section_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_section_translations FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_section_translations_actor_select ON hdk_section_translations FOR SELECT TO hub_app
  USING (EXISTS (SELECT 1 FROM hdk_sections s WHERE s.section_id = hdk_section_translations.section_id));
CREATE POLICY hdk_section_translations_manager_insert ON hdk_section_translations FOR INSERT TO hub_app
  WITH CHECK (EXISTS (SELECT 1 FROM hdk_sections s WHERE s.section_id = hdk_section_translations.section_id
                       AND (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.kb_level(s.space_id) = 5))));
CREATE POLICY hdk_section_translations_manager_update ON hdk_section_translations FOR UPDATE TO hub_app
  USING (EXISTS (SELECT 1 FROM hdk_sections s WHERE s.section_id = hdk_section_translations.section_id AND app.actor_type() = 'staff' AND app.kb_level(s.space_id) = 5))
  WITH CHECK (EXISTS (SELECT 1 FROM hdk_sections s WHERE s.section_id = hdk_section_translations.section_id AND app.actor_type() = 'staff' AND app.kb_level(s.space_id) = 5));
CREATE POLICY hdk_section_translations_manager_delete ON hdk_section_translations FOR DELETE TO hub_app
  USING (EXISTS (SELECT 1 FROM hdk_sections s WHERE s.section_id = hdk_section_translations.section_id AND app.actor_type() = 'staff' AND app.kb_level(s.space_id) = 5));
COMMENT ON POLICY hdk_section_translations_actor_select ON hdk_section_translations IS 'Названия раздела видит тот, кому виден раздел';
COMMENT ON POLICY hdk_section_translations_manager_insert ON hdk_section_translations IS 'Название раздела добавляет управляющий пространством и система (разделы модулей)';
COMMENT ON POLICY hdk_section_translations_manager_update ON hdk_section_translations IS 'Название раздела правит управляющий пространством';
COMMENT ON POLICY hdk_section_translations_manager_delete ON hdk_section_translations IS 'Название на языке убирает управляющий пространством';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_section_translations TO hub_app;

ALTER TABLE hdk_space_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_space_members FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_space_members_manager_select ON hdk_space_members FOR SELECT TO hub_app USING (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5);
CREATE POLICY hdk_space_members_system_select ON hdk_space_members FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_space_members_manager_insert ON hdk_space_members FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5);
CREATE POLICY hdk_space_members_manager_update ON hdk_space_members FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5) WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5);
CREATE POLICY hdk_space_members_manager_delete ON hdk_space_members FOR DELETE TO hub_app USING (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5);
CREATE POLICY hdk_space_members_owner_select ON hdk_space_members FOR SELECT TO hub_owner USING (true);
COMMENT ON POLICY hdk_space_members_manager_select ON hdk_space_members IS 'Уровни пространства видит управляющий (уровень 5). Свой уровень сотрудник узнаёт через app.kb_level';
COMMENT ON POLICY hdk_space_members_system_select ON hdk_space_members IS 'Система читает уровни';
COMMENT ON POLICY hdk_space_members_manager_insert ON hdk_space_members IS 'Запись роли или личную запись добавляет управляющий пространством';
COMMENT ON POLICY hdk_space_members_manager_update ON hdk_space_members IS 'Уровень меняет управляющий пространством; запись роли admin неизменна (триггер)';
COMMENT ON POLICY hdk_space_members_manager_delete ON hdk_space_members IS 'Личную запись или запись роли снимает управляющий; запись роли admin не удаляется (триггер)';
COMMENT ON POLICY hdk_space_members_owner_select ON hdk_space_members IS 'Владелец читает уровни в функции SECURITY DEFINER app.kb_level';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_space_members TO hub_app;
