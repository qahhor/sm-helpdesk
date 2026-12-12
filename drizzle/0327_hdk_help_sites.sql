-- Несколько справок (план EXT1-4, шаг 4d, KX-2; решение 0347). Открытое пространство может стать отдельной справкой:
-- своя главная /{язык}/kb/{code}, своя строка оформления (акцент из списка цветов токенов, раздел 8.11 ТЗ), свои
-- llms.txt и карта сайта /sites/{code}/... Адреса статей и разделов не меняются (/{язык}/kb/a/..., /{язык}/kb/s/...):
-- прежние ссылки и выдача поисковиков остаются, перенаправления не нужны. Главная, поиск, карта сайта и llms.txt общей
-- справки статьи отдельной справки не показывают.
--
-- Кто что может:
-- - посетитель и клиент видят строку справки, если им видно её пространство (политика hdk_spaces под их актором);
-- - сотрудник видит строки пространств, где его уровень не ниже 1; заводит, меняет и удаляет менеджер пространства (5);
-- - система читает всё (профиль чата сайта, сборка карты сайта и llms.txt).
-- Чат сайта (профиль канала, EXT1-3) может искать статьи только в одной справке: help_site_id профиля.
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_help_sites (
  site_id     uuid        NOT NULL DEFAULT uuidv7(),
  space_id    uuid        NOT NULL,
  code        text        NOT NULL,
  accent      text        NOT NULL DEFAULT 'brand',
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_help_sites_pk PRIMARY KEY (site_id),
  CONSTRAINT hdk_help_sites_u1 UNIQUE (space_id),
  CONSTRAINT hdk_help_sites_u2 UNIQUE (code),
  CONSTRAINT hdk_help_sites_f1 FOREIGN KEY (space_id) REFERENCES hdk_spaces (space_id) ON DELETE CASCADE,
  -- Адрес справки рядом с /kb/a, /kb/s и /kb/search: строчные латинские буквы, цифры и дефис, от двух знаков.
  CONSTRAINT hdk_help_sites_c1 CHECK (code ~ '^[a-z][a-z0-9-]{1,29}$' AND code NOT IN ('search', 'releases', 'feed')),
  CONSTRAINT hdk_help_sites_c2 CHECK (accent IN ('brand', 'blue', 'green', 'orange', 'purple', 'teal'))
);

COMMENT ON TABLE hdk_help_sites IS 'Отдельная справка на основе открытого пространства (план EXT1-4, шаг 4d; решение 0347)';
COMMENT ON COLUMN hdk_help_sites.site_id IS 'Идентификатор справки';
COMMENT ON COLUMN hdk_help_sites.space_id IS 'Пространство справки: одно пространство, одна справка';
COMMENT ON COLUMN hdk_help_sites.code IS 'Адрес главной справки /{язык}/kb/{code} и файлов /sites/{code}/llms.txt, /sites/{code}/sitemap.xml';
COMMENT ON COLUMN hdk_help_sites.accent IS 'Цвет полосы справки из списка цветов токенов (brand, blue, green, orange, purple, teal), без своих цветов';
COMMENT ON COLUMN hdk_help_sites.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_help_sites.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_help_sites.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_help_sites.modified_on IS 'Когда строка изменена последний раз. Заполняет база';

CREATE TRIGGER t_hdk_help_sites_stamp
  BEFORE INSERT OR UPDATE ON hdk_help_sites
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdk_help_sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_help_sites FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_help_sites_reader_select ON hdk_help_sites FOR SELECT TO hub_app
  USING (app.actor_type() IN ('public', 'client') AND EXISTS (SELECT 1 FROM public.hdk_spaces s WHERE s.space_id = hdk_help_sites.space_id));
CREATE POLICY hdk_help_sites_staff_select ON hdk_help_sites FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_level(space_id) >= 1);
CREATE POLICY hdk_help_sites_system_select ON hdk_help_sites FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_help_sites_manager_insert ON hdk_help_sites FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5);
CREATE POLICY hdk_help_sites_manager_update ON hdk_help_sites FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5) WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5);
CREATE POLICY hdk_help_sites_manager_delete ON hdk_help_sites FOR DELETE TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_level(space_id) = 5);
COMMENT ON POLICY hdk_help_sites_reader_select ON hdk_help_sites IS 'Посетитель и клиент видят справку, если им видно её пространство (политики hdk_spaces)';
COMMENT ON POLICY hdk_help_sites_staff_select ON hdk_help_sites IS 'Сотрудник видит справки пространств, где его уровень не ниже 1';
COMMENT ON POLICY hdk_help_sites_system_select ON hdk_help_sites IS 'Система читает справки: профиль чата сайта, карта сайта, llms.txt';
COMMENT ON POLICY hdk_help_sites_manager_insert ON hdk_help_sites IS 'Справку заводит менеджер пространства (уровень 5)';
COMMENT ON POLICY hdk_help_sites_manager_update ON hdk_help_sites IS 'Адрес и цвет справки меняет менеджер пространства (уровень 5)';
COMMENT ON POLICY hdk_help_sites_manager_delete ON hdk_help_sites IS 'Справку убирает менеджер пространства (уровень 5): статьи возвращаются в общую справку';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_help_sites TO hub_app;

-- Справка чата сайта (решение 0342, перенесено в EXT1-4): поиск и ответ справки в чате идут только по её пространству.
-- Пусто: общая открытая справка без отдельных справок.
ALTER TABLE hdh_account_profiles ADD COLUMN help_site_id uuid;
ALTER TABLE hdh_account_profiles ADD CONSTRAINT hdh_account_profiles_f2 FOREIGN KEY (help_site_id) REFERENCES hdk_help_sites (site_id) ON DELETE SET NULL;
CREATE INDEX hdh_account_profiles_i1 ON hdh_account_profiles (help_site_id) WHERE help_site_id IS NOT NULL;
COMMENT ON COLUMN hdh_account_profiles.help_site_id IS 'Справка чата сайта (EXT1-4d): поиск и ответ справки только по её пространству; пусто: общая открытая справка';
COMMENT ON INDEX hdh_account_profiles_i1 IS 'Профили, которые ссылаются на справку (удаление справки)';
