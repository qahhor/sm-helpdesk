-- MET1 P1. Решение 0621. Структурные признаки для сравнения версий и выбор редактора выпуска.
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_api_profiles (
  catalog_id uuid NOT NULL,
  profiles jsonb NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_api_profiles_pk PRIMARY KEY (catalog_id),
  CONSTRAINT hdk_api_profiles_f1 FOREIGN KEY (catalog_id) REFERENCES hdk_api_catalogs (catalog_id) ON DELETE CASCADE
);
COMMENT ON TABLE hdk_api_profiles IS 'Структура операций для сравнения без примеров и значений параметров';
COMMENT ON COLUMN hdk_api_profiles.catalog_id IS 'Эталон API';
COMMENT ON COLUMN hdk_api_profiles.profiles IS 'Пути полей, ограничения и отпечатки зависимостей';
COMMENT ON COLUMN hdk_api_profiles.created_by IS 'Кто создал запись';
COMMENT ON COLUMN hdk_api_profiles.created_on IS 'Когда создана запись';
COMMENT ON COLUMN hdk_api_profiles.modified_by IS 'Кто менял запись';
COMMENT ON COLUMN hdk_api_profiles.modified_on IS 'Когда изменена запись';
CREATE TRIGGER t_hdk_api_profiles_stamp BEFORE INSERT OR UPDATE ON hdk_api_profiles FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdk_api_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_api_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_api_profiles_read ON hdk_api_profiles FOR SELECT TO hub_app
  USING (app.actor_type()='staff' AND EXISTS (SELECT FROM hdk_api_catalogs c WHERE c.catalog_id=hdk_api_profiles.catalog_id));
COMMENT ON POLICY hdk_api_profiles_read ON hdk_api_profiles IS 'Чтение в доступной области';
CREATE POLICY hdk_api_profiles_insert ON hdk_api_profiles FOR INSERT TO hub_app
  WITH CHECK (app.actor_type()='staff' AND EXISTS (SELECT FROM hdk_api_catalogs c WHERE c.catalog_id=hdk_api_profiles.catalog_id));
COMMENT ON POLICY hdk_api_profiles_insert ON hdk_api_profiles IS 'Запись от имени проверяющего';
CREATE POLICY hdk_api_profiles_cleanup ON hdk_api_profiles FOR DELETE TO hub_app
  USING (app.actor_type() = 'system');
COMMENT ON POLICY hdk_api_profiles_cleanup ON hdk_api_profiles IS 'Фоновая очистка';
GRANT SELECT, INSERT, DELETE ON hdk_api_profiles TO hub_app;
CREATE POLICY hdk_api_profiles_system_read ON hdk_api_profiles FOR SELECT TO hub_app USING (app.actor_type()='system');
COMMENT ON POLICY hdk_api_profiles_system_read ON hdk_api_profiles IS 'Системная очистка по сроку';

CREATE TABLE hdk_release_api_pairs (
  pair_id uuid NOT NULL DEFAULT uuidv7(),
  release_id uuid NOT NULL,
  base_id uuid NOT NULL,
  target_id uuid NOT NULL,
  reviewer_id uuid NOT NULL,
  revision integer NOT NULL,
  is_active boolean NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_release_api_pairs_pk PRIMARY KEY (pair_id),
  CONSTRAINT hdk_release_api_pairs_f1 FOREIGN KEY (release_id) REFERENCES hdk_releases (release_id) ON DELETE CASCADE,
  CONSTRAINT hdk_release_api_pairs_f2 FOREIGN KEY (base_id) REFERENCES hdk_api_catalogs (catalog_id) ON DELETE CASCADE,
  CONSTRAINT hdk_release_api_pairs_f3 FOREIGN KEY (target_id) REFERENCES hdk_api_catalogs (catalog_id) ON DELETE CASCADE,
  CONSTRAINT hdk_release_api_pairs_f4 FOREIGN KEY (reviewer_id) REFERENCES auth."user" ("id"),
  CONSTRAINT hdk_release_api_pairs_c1 CHECK (base_id<>target_id)
);
CREATE INDEX hdk_release_api_pairs_i1 ON hdk_release_api_pairs (release_id,revision,created_on DESC);
CREATE INDEX hdk_release_api_pairs_i2 ON hdk_release_api_pairs (base_id);
CREATE INDEX hdk_release_api_pairs_i3 ON hdk_release_api_pairs (target_id);
CREATE INDEX hdk_release_api_pairs_i4 ON hdk_release_api_pairs (reviewer_id);
COMMENT ON TABLE hdk_release_api_pairs IS 'История выбора версий API для проверки черновика выпуска';
COMMENT ON COLUMN hdk_release_api_pairs.pair_id IS 'Номер записи';
COMMENT ON COLUMN hdk_release_api_pairs.release_id IS 'Выпуск';
COMMENT ON COLUMN hdk_release_api_pairs.base_id IS 'Исходный эталон';
COMMENT ON COLUMN hdk_release_api_pairs.target_id IS 'Новый эталон';
COMMENT ON COLUMN hdk_release_api_pairs.reviewer_id IS 'Редактор выпуска';
COMMENT ON COLUMN hdk_release_api_pairs.revision IS 'Редакция выпуска';
COMMENT ON COLUMN hdk_release_api_pairs.is_active IS 'Пара выбрана для проверки';
COMMENT ON COLUMN hdk_release_api_pairs.created_by IS 'Кто создал запись';
COMMENT ON COLUMN hdk_release_api_pairs.created_on IS 'Когда создана запись';
COMMENT ON COLUMN hdk_release_api_pairs.modified_by IS 'Кто менял запись';
COMMENT ON COLUMN hdk_release_api_pairs.modified_on IS 'Когда изменена запись';
CREATE TRIGGER t_hdk_release_api_pairs_stamp BEFORE INSERT OR UPDATE ON hdk_release_api_pairs FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdk_release_api_pairs ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_release_api_pairs FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_release_api_pairs_read ON hdk_release_api_pairs FOR SELECT TO hub_app
  USING (app.actor_type()='staff' AND app.staff_role() IN ('product','admin') AND EXISTS (
    SELECT FROM hdk_api_catalogs a JOIN hdk_api_catalogs b USING(space_id,service,audience)
      CROSS JOIN hdk_releases r WHERE a.catalog_id=base_id AND b.catalog_id=target_id
      AND r.release_id=hdk_release_api_pairs.release_id));
COMMENT ON POLICY hdk_release_api_pairs_read ON hdk_release_api_pairs IS 'Чтение в доступной области';
CREATE POLICY hdk_release_api_pairs_insert ON hdk_release_api_pairs FOR INSERT TO hub_app
  WITH CHECK (app.actor_type()='staff' AND reviewer_id=app.user_uuid() AND app.staff_role() IN ('product','admin') AND EXISTS (
    SELECT FROM hdk_api_catalogs a JOIN hdk_api_catalogs b USING(space_id,service,audience)
      CROSS JOIN hdk_releases r WHERE a.catalog_id=base_id AND b.catalog_id=target_id
      AND r.release_id=hdk_release_api_pairs.release_id AND r.status='draft'
      AND r.revision=hdk_release_api_pairs.revision AND a.complete AND b.complete));
COMMENT ON POLICY hdk_release_api_pairs_insert ON hdk_release_api_pairs IS 'Запись от имени проверяющего';
CREATE POLICY hdk_release_api_pairs_cleanup ON hdk_release_api_pairs FOR DELETE TO hub_app
  USING (app.actor_type() = 'system');
COMMENT ON POLICY hdk_release_api_pairs_cleanup ON hdk_release_api_pairs IS 'Фоновая очистка';
GRANT SELECT, INSERT, DELETE ON hdk_release_api_pairs TO hub_app;
CREATE POLICY hdk_release_api_pairs_system_read ON hdk_release_api_pairs FOR SELECT TO hub_app USING (app.actor_type()='system');
COMMENT ON POLICY hdk_release_api_pairs_system_read ON hdk_release_api_pairs IS 'Системная очистка по сроку';
