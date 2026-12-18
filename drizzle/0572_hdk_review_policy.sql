-- MET1 P1. Решение 0617. Оценки и эталоны отделены от публикаций и не содержат их текстов.
SET LOCAL lock_timeout = '5s';
CREATE POLICY hdt_repeat_reviews_system_read ON hdt_repeat_reviews FOR SELECT TO hub_app USING (app.actor_type()='system');
COMMENT ON POLICY hdt_repeat_reviews_system_read ON hdt_repeat_reviews IS 'Системная очистка по сроку';

CREATE TABLE hdk_material_reviews (
  review_id uuid NOT NULL DEFAULT uuidv7(),
  article_id uuid NOT NULL,
  version_id uuid NOT NULL,
  fingerprint text NOT NULL,
  checks jsonb NOT NULL,
  reference text NOT NULL,
  verdict text NOT NULL,
  reviewer_id uuid NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_material_reviews_pk PRIMARY KEY (review_id),
  CONSTRAINT hdk_material_reviews_f1 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id) ON DELETE CASCADE,
  CONSTRAINT hdk_material_reviews_f2 FOREIGN KEY (version_id) REFERENCES hdk_article_versions (version_id) ON DELETE CASCADE,
  CONSTRAINT hdk_material_reviews_f3 FOREIGN KEY (reviewer_id) REFERENCES auth."user" ("id"),
  CONSTRAINT hdk_material_reviews_c1 CHECK (verdict IN ('passed','issue','critical','pending')),
  CONSTRAINT hdk_material_reviews_c2 CHECK (length(reference) between 1 and 64)
);
CREATE INDEX hdk_material_reviews_i1 ON hdk_material_reviews (article_id,version_id,created_on DESC);
CREATE INDEX hdk_material_reviews_i2 ON hdk_material_reviews (version_id);
CREATE INDEX hdk_material_reviews_i3 ON hdk_material_reviews (reviewer_id);
COMMENT ON TABLE hdk_material_reviews IS 'Результат проверки точной редакции и её зависимостей';
COMMENT ON COLUMN hdk_material_reviews.review_id IS 'Номер записи';
COMMENT ON COLUMN hdk_material_reviews.article_id IS 'Материал';
COMMENT ON COLUMN hdk_material_reviews.version_id IS 'Версия';
COMMENT ON COLUMN hdk_material_reviews.fingerprint IS 'Отпечаток публикации';
COMMENT ON COLUMN hdk_material_reviews.checks IS 'Итоги по критериям';
COMMENT ON COLUMN hdk_material_reviews.reference IS 'Версия продукта или процесса';
COMMENT ON COLUMN hdk_material_reviews.verdict IS 'Итог проверки';
COMMENT ON COLUMN hdk_material_reviews.reviewer_id IS 'Кто принял решение';
COMMENT ON COLUMN hdk_material_reviews.created_by IS 'Кто создал запись';
COMMENT ON COLUMN hdk_material_reviews.created_on IS 'Когда создана запись';
COMMENT ON COLUMN hdk_material_reviews.modified_by IS 'Кто менял запись';
COMMENT ON COLUMN hdk_material_reviews.modified_on IS 'Когда изменена запись';
CREATE TRIGGER t_hdk_material_reviews_stamp BEFORE INSERT OR UPDATE ON hdk_material_reviews FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdk_material_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_material_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_material_reviews_read ON hdk_material_reviews FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND (EXISTS (SELECT FROM hdk_articles a WHERE a.article_id=hdk_material_reviews.article_id AND app.kb_level(a.space_id)>=2)));
COMMENT ON POLICY hdk_material_reviews_read ON hdk_material_reviews IS 'Чтение в доступной области';
CREATE POLICY hdk_material_reviews_insert ON hdk_material_reviews FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND (EXISTS (SELECT FROM hdk_articles a WHERE a.article_id=hdk_material_reviews.article_id AND (app.kb_level(a.space_id)>=4 OR (app.kb_level(a.space_id)>=2 AND a.owner_id=app.user_uuid()))) AND reviewer_id=app.user_uuid()));
COMMENT ON POLICY hdk_material_reviews_insert ON hdk_material_reviews IS 'Запись от имени проверяющего';
CREATE POLICY hdk_material_reviews_cleanup ON hdk_material_reviews FOR DELETE TO hub_app
  USING (app.actor_type() = 'system');
COMMENT ON POLICY hdk_material_reviews_cleanup ON hdk_material_reviews IS 'Фоновая очистка';
GRANT SELECT, INSERT, DELETE ON hdk_material_reviews TO hub_app;
CREATE POLICY hdk_material_reviews_system_read ON hdk_material_reviews FOR SELECT TO hub_app USING (app.actor_type()='system');
COMMENT ON POLICY hdk_material_reviews_system_read ON hdk_material_reviews IS 'Системная очистка по сроку';

CREATE TABLE hdk_review_scopes (
  scope_id uuid NOT NULL DEFAULT uuidv7(),
  space_id uuid NOT NULL,
  settings jsonb NOT NULL,
  reviewer_id uuid NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_review_scopes_pk PRIMARY KEY (scope_id),
  CONSTRAINT hdk_review_scopes_f1 FOREIGN KEY (space_id) REFERENCES hdk_spaces (space_id) ON DELETE CASCADE,
  CONSTRAINT hdk_review_scopes_f2 FOREIGN KEY (reviewer_id) REFERENCES auth."user" ("id")
);
CREATE INDEX hdk_review_scopes_i1 ON hdk_review_scopes (space_id,created_on DESC);
CREATE INDEX hdk_review_scopes_i2 ON hdk_review_scopes (reviewer_id);
COMMENT ON TABLE hdk_review_scopes IS 'Рабочие языки пространства и перечень обязательных процессов';
COMMENT ON COLUMN hdk_review_scopes.scope_id IS 'Номер записи';
COMMENT ON COLUMN hdk_review_scopes.space_id IS 'Пространство';
COMMENT ON COLUMN hdk_review_scopes.settings IS 'Языки и обязательные процессы';
COMMENT ON COLUMN hdk_review_scopes.reviewer_id IS 'Кто принял решение';
COMMENT ON COLUMN hdk_review_scopes.created_by IS 'Кто создал запись';
COMMENT ON COLUMN hdk_review_scopes.created_on IS 'Когда создана запись';
COMMENT ON COLUMN hdk_review_scopes.modified_by IS 'Кто менял запись';
COMMENT ON COLUMN hdk_review_scopes.modified_on IS 'Когда изменена запись';
CREATE TRIGGER t_hdk_review_scopes_stamp BEFORE INSERT OR UPDATE ON hdk_review_scopes FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdk_review_scopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_review_scopes FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_review_scopes_read ON hdk_review_scopes FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND (app.kb_level(space_id)>=2));
COMMENT ON POLICY hdk_review_scopes_read ON hdk_review_scopes IS 'Чтение в доступной области';
CREATE POLICY hdk_review_scopes_insert ON hdk_review_scopes FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND (app.kb_level(space_id)>=5 AND reviewer_id=app.user_uuid()));
COMMENT ON POLICY hdk_review_scopes_insert ON hdk_review_scopes IS 'Запись от имени проверяющего';
CREATE POLICY hdk_review_scopes_cleanup ON hdk_review_scopes FOR DELETE TO hub_app
  USING (app.actor_type() = 'system');
COMMENT ON POLICY hdk_review_scopes_cleanup ON hdk_review_scopes IS 'Фоновая очистка';
GRANT SELECT, INSERT, DELETE ON hdk_review_scopes TO hub_app;
CREATE POLICY hdk_review_scopes_system_read ON hdk_review_scopes FOR SELECT TO hub_app USING (app.actor_type()='system');
COMMENT ON POLICY hdk_review_scopes_system_read ON hdk_review_scopes IS 'Системная очистка по сроку';

CREATE TABLE hdk_api_catalogs (
  catalog_id uuid NOT NULL DEFAULT uuidv7(),
  space_id uuid NOT NULL,
  service text NOT NULL,
  version text NOT NULL,
  audience text NOT NULL,
  fingerprint text NOT NULL,
  operations jsonb NOT NULL,
  expected integer NOT NULL,
  complete boolean NOT NULL,
  reviewer_id uuid NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_api_catalogs_pk PRIMARY KEY (catalog_id),
  CONSTRAINT hdk_api_catalogs_f1 FOREIGN KEY (space_id) REFERENCES hdk_spaces (space_id) ON DELETE CASCADE,
  CONSTRAINT hdk_api_catalogs_f2 FOREIGN KEY (reviewer_id) REFERENCES auth."user" ("id"),
  CONSTRAINT hdk_api_catalogs_c1 CHECK (audience IN ('internal','clients','public')),
  CONSTRAINT hdk_api_catalogs_c2 CHECK (expected>0),
  CONSTRAINT hdk_api_catalogs_u1 UNIQUE (space_id,service,version,audience,fingerprint,expected)
);
CREATE INDEX hdk_api_catalogs_i1 ON hdk_api_catalogs (reviewer_id);
COMMENT ON TABLE hdk_api_catalogs IS 'Утверждённые списки операций API без примеров и значений параметров';
COMMENT ON COLUMN hdk_api_catalogs.catalog_id IS 'Номер записи';
COMMENT ON COLUMN hdk_api_catalogs.space_id IS 'Пространство';
COMMENT ON COLUMN hdk_api_catalogs.service IS 'Сервис';
COMMENT ON COLUMN hdk_api_catalogs.version IS 'Версия контракта';
COMMENT ON COLUMN hdk_api_catalogs.audience IS 'Кому доступен контракт';
COMMENT ON COLUMN hdk_api_catalogs.fingerprint IS 'Отпечаток спецификации';
COMMENT ON COLUMN hdk_api_catalogs.operations IS 'Метод, путь и отпечаток операции';
COMMENT ON COLUMN hdk_api_catalogs.expected IS 'Контрольное количество';
COMMENT ON COLUMN hdk_api_catalogs.complete IS 'Список проверен и полон';
COMMENT ON COLUMN hdk_api_catalogs.reviewer_id IS 'Кто принял решение';
COMMENT ON COLUMN hdk_api_catalogs.created_by IS 'Кто создал запись';
COMMENT ON COLUMN hdk_api_catalogs.created_on IS 'Когда создана запись';
COMMENT ON COLUMN hdk_api_catalogs.modified_by IS 'Кто менял запись';
COMMENT ON COLUMN hdk_api_catalogs.modified_on IS 'Когда изменена запись';
CREATE TRIGGER t_hdk_api_catalogs_stamp BEFORE INSERT OR UPDATE ON hdk_api_catalogs FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdk_api_catalogs ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_api_catalogs FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_api_catalogs_read ON hdk_api_catalogs FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND (app.kb_level(space_id)>=5));
COMMENT ON POLICY hdk_api_catalogs_read ON hdk_api_catalogs IS 'Чтение в доступной области';
CREATE POLICY hdk_api_catalogs_insert ON hdk_api_catalogs FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND (app.kb_level(space_id)>=5 AND reviewer_id=app.user_uuid()));
COMMENT ON POLICY hdk_api_catalogs_insert ON hdk_api_catalogs IS 'Запись от имени проверяющего';
CREATE POLICY hdk_api_catalogs_cleanup ON hdk_api_catalogs FOR DELETE TO hub_app
  USING (app.actor_type() = 'system');
COMMENT ON POLICY hdk_api_catalogs_cleanup ON hdk_api_catalogs IS 'Фоновая очистка';
GRANT SELECT, INSERT, DELETE ON hdk_api_catalogs TO hub_app;
CREATE POLICY hdk_api_catalogs_system_read ON hdk_api_catalogs FOR SELECT TO hub_app USING (app.actor_type()='system');
COMMENT ON POLICY hdk_api_catalogs_system_read ON hdk_api_catalogs IS 'Системная очистка по сроку';

CREATE TABLE hdk_api_links (
  link_id uuid NOT NULL DEFAULT uuidv7(),
  catalog_id uuid NOT NULL,
  operation text NOT NULL,
  article_id uuid NOT NULL,
  version_id uuid NOT NULL,
  fingerprint text NOT NULL,
  section text NOT NULL,
  checks jsonb NOT NULL,
  verdict text NOT NULL,
  reviewer_id uuid NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_api_links_pk PRIMARY KEY (link_id),
  CONSTRAINT hdk_api_links_f1 FOREIGN KEY (catalog_id) REFERENCES hdk_api_catalogs (catalog_id) ON DELETE CASCADE,
  CONSTRAINT hdk_api_links_f2 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id) ON DELETE CASCADE,
  CONSTRAINT hdk_api_links_f3 FOREIGN KEY (version_id) REFERENCES hdk_article_versions (version_id) ON DELETE CASCADE,
  CONSTRAINT hdk_api_links_f4 FOREIGN KEY (reviewer_id) REFERENCES auth."user" ("id")
);
CREATE INDEX hdk_api_links_i1 ON hdk_api_links (catalog_id,operation,created_on DESC);
CREATE INDEX hdk_api_links_i2 ON hdk_api_links (article_id);
CREATE INDEX hdk_api_links_i3 ON hdk_api_links (version_id);
CREATE INDEX hdk_api_links_i4 ON hdk_api_links (reviewer_id);
COMMENT ON TABLE hdk_api_links IS 'Проверка описания операции на языке публикации';
COMMENT ON COLUMN hdk_api_links.link_id IS 'Номер записи';
COMMENT ON COLUMN hdk_api_links.catalog_id IS 'Снимок';
COMMENT ON COLUMN hdk_api_links.operation IS 'Метод и путь';
COMMENT ON COLUMN hdk_api_links.article_id IS 'Материал';
COMMENT ON COLUMN hdk_api_links.version_id IS 'Редакция';
COMMENT ON COLUMN hdk_api_links.fingerprint IS 'Отпечаток публикации';
COMMENT ON COLUMN hdk_api_links.section IS 'Раздел статьи';
COMMENT ON COLUMN hdk_api_links.checks IS 'Пункты проверки';
COMMENT ON COLUMN hdk_api_links.verdict IS 'Итог';
COMMENT ON COLUMN hdk_api_links.reviewer_id IS 'Кто принял решение';
COMMENT ON COLUMN hdk_api_links.created_by IS 'Кто создал запись';
COMMENT ON COLUMN hdk_api_links.created_on IS 'Когда создана запись';
COMMENT ON COLUMN hdk_api_links.modified_by IS 'Кто менял запись';
COMMENT ON COLUMN hdk_api_links.modified_on IS 'Когда изменена запись';
CREATE TRIGGER t_hdk_api_links_stamp BEFORE INSERT OR UPDATE ON hdk_api_links FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdk_api_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_api_links FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_api_links_read ON hdk_api_links FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND (EXISTS (SELECT FROM hdk_api_catalogs c JOIN hdk_articles a ON a.space_id=c.space_id WHERE c.catalog_id=hdk_api_links.catalog_id AND a.article_id=hdk_api_links.article_id)));
COMMENT ON POLICY hdk_api_links_read ON hdk_api_links IS 'Чтение в доступной области';
CREATE POLICY hdk_api_links_insert ON hdk_api_links FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND (EXISTS (SELECT FROM hdk_api_catalogs c JOIN hdk_articles a ON a.space_id=c.space_id WHERE c.catalog_id=hdk_api_links.catalog_id AND a.article_id=hdk_api_links.article_id) AND reviewer_id=app.user_uuid()));
COMMENT ON POLICY hdk_api_links_insert ON hdk_api_links IS 'Запись от имени проверяющего';
CREATE POLICY hdk_api_links_cleanup ON hdk_api_links FOR DELETE TO hub_app
  USING (app.actor_type() = 'system');
COMMENT ON POLICY hdk_api_links_cleanup ON hdk_api_links IS 'Фоновая очистка';
GRANT SELECT, INSERT, DELETE ON hdk_api_links TO hub_app;
CREATE POLICY hdk_api_links_system_read ON hdk_api_links FOR SELECT TO hub_app USING (app.actor_type()='system');
COMMENT ON POLICY hdk_api_links_system_read ON hdk_api_links IS 'Системная очистка по сроку';

CREATE TABLE hdk_release_scopes (
  scope_id uuid NOT NULL DEFAULT uuidv7(),
  release_id uuid NOT NULL,
  revision integer NOT NULL,
  published boolean NOT NULL,
  items jsonb NOT NULL,
  reviewer_id uuid NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_release_scopes_pk PRIMARY KEY (scope_id),
  CONSTRAINT hdk_release_scopes_f1 FOREIGN KEY (release_id) REFERENCES hdk_releases (release_id) ON DELETE CASCADE,
  CONSTRAINT hdk_release_scopes_f2 FOREIGN KEY (reviewer_id) REFERENCES auth."user" ("id")
);
CREATE INDEX hdk_release_scopes_i1 ON hdk_release_scopes (release_id,revision,created_on DESC);
CREATE INDEX hdk_release_scopes_i2 ON hdk_release_scopes (reviewer_id);
COMMENT ON TABLE hdk_release_scopes IS 'Классификация пунктов и состояние комплекта на дату публикации';
COMMENT ON COLUMN hdk_release_scopes.scope_id IS 'Номер записи';
COMMENT ON COLUMN hdk_release_scopes.release_id IS 'Выпуск';
COMMENT ON COLUMN hdk_release_scopes.revision IS 'Редакция выпуска';
COMMENT ON COLUMN hdk_release_scopes.published IS 'Снимок при публикации';
COMMENT ON COLUMN hdk_release_scopes.items IS 'Решения по пунктам без текстов и названий статей';
COMMENT ON COLUMN hdk_release_scopes.reviewer_id IS 'Кто принял решение';
COMMENT ON COLUMN hdk_release_scopes.created_by IS 'Кто создал запись';
COMMENT ON COLUMN hdk_release_scopes.created_on IS 'Когда создана запись';
COMMENT ON COLUMN hdk_release_scopes.modified_by IS 'Кто менял запись';
COMMENT ON COLUMN hdk_release_scopes.modified_on IS 'Когда изменена запись';
CREATE TRIGGER t_hdk_release_scopes_stamp BEFORE INSERT OR UPDATE ON hdk_release_scopes FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdk_release_scopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_release_scopes FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_release_scopes_read ON hdk_release_scopes FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND (app.staff_role() IN ('product','admin')));
COMMENT ON POLICY hdk_release_scopes_read ON hdk_release_scopes IS 'Чтение в доступной области';
CREATE POLICY hdk_release_scopes_insert ON hdk_release_scopes FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND (app.staff_role() IN ('product','admin') AND reviewer_id=app.user_uuid()));
COMMENT ON POLICY hdk_release_scopes_insert ON hdk_release_scopes IS 'Запись от имени проверяющего';
CREATE POLICY hdk_release_scopes_cleanup ON hdk_release_scopes FOR DELETE TO hub_app
  USING (app.actor_type() = 'system');
COMMENT ON POLICY hdk_release_scopes_cleanup ON hdk_release_scopes IS 'Фоновая очистка';
GRANT SELECT, INSERT, DELETE ON hdk_release_scopes TO hub_app;
CREATE POLICY hdk_release_scopes_system_read ON hdk_release_scopes FOR SELECT TO hub_app USING (app.actor_type()='system');
COMMENT ON POLICY hdk_release_scopes_system_read ON hdk_release_scopes IS 'Системная очистка по сроку';

CREATE TABLE hdk_release_checks (
  check_id uuid NOT NULL DEFAULT uuidv7(),
  release_id uuid NOT NULL,
  revision integer NOT NULL,
  article_id uuid NOT NULL,
  locale text NOT NULL,
  initial_id uuid,
  due_on timestamptz NOT NULL,
  owner_id uuid,
  verdict text NOT NULL,
  final_id uuid,
  reviewer_id uuid,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_release_checks_pk PRIMARY KEY (check_id),
  CONSTRAINT hdk_release_checks_f1 FOREIGN KEY (release_id) REFERENCES hdk_releases (release_id) ON DELETE CASCADE,
  CONSTRAINT hdk_release_checks_f2 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id) ON DELETE CASCADE,
  CONSTRAINT hdk_release_checks_c1 CHECK (verdict IN ('pending','unchanged','updated','unaffected')),
  CONSTRAINT hdk_release_checks_u1 UNIQUE (release_id,revision,article_id,locale)
);
CREATE INDEX hdk_release_checks_i1 ON hdk_release_checks (article_id);
CREATE INDEX hdk_release_checks_i2 ON hdk_release_checks (reviewer_id);
COMMENT ON TABLE hdk_release_checks IS 'Независимые проверки статей по выпускам и языкам';
COMMENT ON COLUMN hdk_release_checks.check_id IS 'Номер записи';
COMMENT ON COLUMN hdk_release_checks.release_id IS 'Выпуск';
COMMENT ON COLUMN hdk_release_checks.revision IS 'Редакция выпуска';
COMMENT ON COLUMN hdk_release_checks.article_id IS 'Материал';
COMMENT ON COLUMN hdk_release_checks.locale IS 'Язык проверки';
COMMENT ON COLUMN hdk_release_checks.initial_id IS 'Редакция при публикации';
COMMENT ON COLUMN hdk_release_checks.due_on IS 'Первоначальный срок';
COMMENT ON COLUMN hdk_release_checks.owner_id IS 'Владелец при публикации';
COMMENT ON COLUMN hdk_release_checks.verdict IS 'Состояние проверки';
COMMENT ON COLUMN hdk_release_checks.final_id IS 'Проверенная редакция';
COMMENT ON COLUMN hdk_release_checks.reviewer_id IS 'Кто завершил проверку';
COMMENT ON COLUMN hdk_release_checks.created_by IS 'Кто создал запись';
COMMENT ON COLUMN hdk_release_checks.created_on IS 'Когда создана запись';
COMMENT ON COLUMN hdk_release_checks.modified_by IS 'Кто менял запись';
COMMENT ON COLUMN hdk_release_checks.modified_on IS 'Когда изменена запись';
CREATE TRIGGER t_hdk_release_checks_stamp BEFORE INSERT OR UPDATE ON hdk_release_checks FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdk_release_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_release_checks FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_release_checks_read ON hdk_release_checks FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND (EXISTS (SELECT FROM hdk_articles a WHERE a.article_id=hdk_release_checks.article_id AND app.kb_level(a.space_id)>=2)));
COMMENT ON POLICY hdk_release_checks_read ON hdk_release_checks IS 'Чтение в доступной области';
CREATE POLICY hdk_release_checks_insert ON hdk_release_checks FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND (((app.staff_role() IN ('product','admin')) AND verdict='pending' OR (EXISTS (SELECT FROM hdk_articles a WHERE a.article_id=hdk_release_checks.article_id AND (app.kb_level(a.space_id)>=4 OR (app.kb_level(a.space_id)>=2 AND a.owner_id=app.user_uuid())))) AND reviewer_id=app.user_uuid()) AND EXISTS (SELECT FROM hdk_articles a WHERE a.article_id=hdk_release_checks.article_id AND app.kb_level(a.space_id)>=2)));
COMMENT ON POLICY hdk_release_checks_insert ON hdk_release_checks IS 'Запись от имени проверяющего';
CREATE POLICY hdk_release_checks_update ON hdk_release_checks FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND (EXISTS (SELECT FROM hdk_articles a WHERE a.article_id=hdk_release_checks.article_id AND app.kb_level(a.space_id)>=2))) WITH CHECK (app.actor_type() = 'staff' AND (((app.staff_role() IN ('product','admin')) AND verdict='pending' OR (EXISTS (SELECT FROM hdk_articles a WHERE a.article_id=hdk_release_checks.article_id AND (app.kb_level(a.space_id)>=4 OR (app.kb_level(a.space_id)>=2 AND a.owner_id=app.user_uuid())))) AND reviewer_id=app.user_uuid()) AND EXISTS (SELECT FROM hdk_articles a WHERE a.article_id=hdk_release_checks.article_id AND app.kb_level(a.space_id)>=2)));
COMMENT ON POLICY hdk_release_checks_update ON hdk_release_checks IS 'Исправление в доступной области';
CREATE POLICY hdk_release_checks_cleanup ON hdk_release_checks FOR DELETE TO hub_app
  USING (app.actor_type() = 'system');
COMMENT ON POLICY hdk_release_checks_cleanup ON hdk_release_checks IS 'Фоновая очистка';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_release_checks TO hub_app;
CREATE POLICY hdk_release_checks_system_read ON hdk_release_checks FOR SELECT TO hub_app USING (app.actor_type()='system');
COMMENT ON POLICY hdk_release_checks_system_read ON hdk_release_checks IS 'Системная очистка по сроку';
