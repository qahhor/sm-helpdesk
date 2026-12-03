-- Релизы и переводы (KB-15, KB-50).
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_releases (
  release_id uuid PRIMARY KEY DEFAULT uuidv7(),
  version text NOT NULL UNIQUE CHECK (version ~ '^[0-9]{1,2}[.][0-9]{1,3}([.][0-9]{1,4})?$'),
  released_at date NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  audience text NOT NULL CHECK (audience IN ('internal','clients','public')),
  module_ids uuid[] NOT NULL DEFAULT '{}',
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0)
);
CREATE TABLE hdk_release_translations (
  release_id uuid NOT NULL REFERENCES hdk_releases ON DELETE CASCADE,
  locale text NOT NULL CHECK (locale IN ('ru','uz','en')),
  title text NOT NULL CHECK (char_length(title) <= 200),
  intro text NOT NULL CHECK (char_length(intro) <= 4000),
  PRIMARY KEY(release_id, locale)
);
CREATE TABLE hdk_release_items (
  item_id uuid PRIMARY KEY DEFAULT uuidv7(),
  release_id uuid NOT NULL REFERENCES hdk_releases ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('new','improved','fixed')),
  module_id uuid REFERENCES hdr_product_modules(module_id),
  position integer NOT NULL CHECK (position >= 0),
  article_id uuid REFERENCES hdk_articles(article_id),
  idea_id uuid REFERENCES hdi_ideas(idea_id),
  known_problem_id uuid REFERENCES hdp_problems(problem_id),
  UNIQUE(release_id, position)
);
CREATE TABLE hdk_release_item_translations (
  item_id uuid NOT NULL REFERENCES hdk_release_items ON DELETE CASCADE,
  locale text NOT NULL CHECK (locale IN ('ru','uz','en')),
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 4000),
  PRIMARY KEY(item_id, locale)
);
CREATE INDEX hdk_releases_i1 ON hdk_releases(released_at DESC, release_id) WHERE status = 'published';

CREATE FUNCTION app.can_edit_releases() RETURNS boolean LANGUAGE sql STABLE PARALLEL SAFE
AS $$ SELECT app.actor_type() = 'staff' AND app.staff_role() IN ('product','admin') $$;
REVOKE ALL ON FUNCTION app.can_edit_releases() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.can_edit_releases() TO hub_app;

ALTER TABLE hdk_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_releases FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON hdk_releases TO hub_app;
CREATE POLICY hdk_releases_read ON hdk_releases FOR SELECT TO hub_app USING (
  app.can_edit_releases() OR (status = 'published' AND (
    app.actor_type() IN ('staff','system') OR (app.actor_type() = 'client' AND audience IN ('public','clients')) OR
    (app.actor_type() = 'public' AND audience = 'public')
  ))
);
CREATE POLICY hdk_releases_add ON hdk_releases FOR INSERT TO hub_app WITH CHECK (app.can_edit_releases() AND status = 'draft');
CREATE POLICY hdk_releases_change ON hdk_releases FOR UPDATE TO hub_app USING (app.can_edit_releases() AND status = 'draft') WITH CHECK (app.can_edit_releases());

ALTER TABLE hdk_release_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_release_translations FORCE ROW LEVEL SECURITY;
ALTER TABLE hdk_release_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_release_items FORCE ROW LEVEL SECURITY;
ALTER TABLE hdk_release_item_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_release_item_translations FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON hdk_release_translations, hdk_release_items, hdk_release_item_translations TO hub_app;
CREATE POLICY hdk_release_translations_read ON hdk_release_translations FOR SELECT TO hub_app
  USING (EXISTS (SELECT FROM hdk_releases r WHERE r.release_id = hdk_release_translations.release_id));
CREATE POLICY hdk_release_items_read ON hdk_release_items FOR SELECT TO hub_app
  USING (EXISTS (SELECT FROM hdk_releases r WHERE r.release_id = hdk_release_items.release_id));
CREATE POLICY hdk_release_item_translations_read ON hdk_release_item_translations FOR SELECT TO hub_app
  USING (EXISTS (SELECT FROM hdk_release_items i WHERE i.item_id = hdk_release_item_translations.item_id));
CREATE POLICY hdk_release_translations_write ON hdk_release_translations FOR ALL TO hub_app
  USING (app.can_edit_releases() AND EXISTS (SELECT FROM hdk_releases r WHERE r.release_id = hdk_release_translations.release_id AND r.status = 'draft'));
CREATE POLICY hdk_release_items_write ON hdk_release_items FOR ALL TO hub_app
  USING (app.can_edit_releases() AND EXISTS (SELECT FROM hdk_releases r WHERE r.release_id = hdk_release_items.release_id AND r.status = 'draft'));
CREATE POLICY hdk_release_item_translations_write ON hdk_release_item_translations FOR ALL TO hub_app
  USING (app.can_edit_releases() AND EXISTS (SELECT FROM hdk_release_items i JOIN hdk_releases r USING (release_id) WHERE i.item_id = hdk_release_item_translations.item_id AND r.status = 'draft'));

COMMENT ON TABLE hdk_releases IS 'Выпуски Smartup. Черновики доступны продуктовой команде и администратору';
COMMENT ON COLUMN hdk_releases.release_id IS 'Идентификатор релиза';
COMMENT ON COLUMN hdk_releases.version IS 'Уникальная версия Smartup';
COMMENT ON COLUMN hdk_releases.released_at IS 'Дата выпуска';
COMMENT ON COLUMN hdk_releases.status IS 'Черновик или опубликован';
COMMENT ON COLUMN hdk_releases.audience IS 'Аудитория опубликованного выпуска';
COMMENT ON COLUMN hdk_releases.module_ids IS 'Затронутые модули справочника, включая модули пунктов';
COMMENT ON COLUMN hdk_releases.revision IS 'Ревизия формы для защиты от одновременной записи';
COMMENT ON TABLE hdk_release_translations IS 'Переводы заголовка и вступления релиза';
COMMENT ON COLUMN hdk_release_translations.release_id IS 'Релиз';
COMMENT ON COLUMN hdk_release_translations.locale IS 'Язык перевода';
COMMENT ON COLUMN hdk_release_translations.title IS 'Заголовок';
COMMENT ON COLUMN hdk_release_translations.intro IS 'Вступление';
COMMENT ON TABLE hdk_release_items IS 'Пункты релиза и связанные материалы';
COMMENT ON COLUMN hdk_release_items.item_id IS 'Идентификатор пункта';
COMMENT ON COLUMN hdk_release_items.release_id IS 'Релиз';
COMMENT ON COLUMN hdk_release_items.kind IS 'Новое, улучшено или исправлено';
COMMENT ON COLUMN hdk_release_items.module_id IS 'Модуль этого пункта';
COMMENT ON COLUMN hdk_release_items.position IS 'Позиция в выпуске';
COMMENT ON COLUMN hdk_release_items.article_id IS 'Связанная статья';
COMMENT ON COLUMN hdk_release_items.idea_id IS 'Связанная идея';
COMMENT ON COLUMN hdk_release_items.known_problem_id IS 'Связанная известная проблема';
COMMENT ON TABLE hdk_release_item_translations IS 'Тексты пунктов релиза по языкам';
COMMENT ON COLUMN hdk_release_item_translations.item_id IS 'Пункт релиза';
COMMENT ON COLUMN hdk_release_item_translations.locale IS 'Язык перевода';
COMMENT ON COLUMN hdk_release_item_translations.text IS 'Текст для читателя';
