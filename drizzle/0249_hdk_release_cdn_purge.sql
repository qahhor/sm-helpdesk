-- Адреса списка, страницы версии и RSS релизов попадают в очередь в транзакции публикации.
SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_cdn_purges ADD COLUMN release_version text;
ALTER TABLE hdk_cdn_purges DROP CONSTRAINT hdk_cdn_purges_c1;
ALTER TABLE hdk_cdn_purges DROP CONSTRAINT hdk_cdn_purges_c2;
ALTER TABLE hdk_cdn_purges ADD CONSTRAINT hdk_cdn_purges_c1 CHECK (kind IN ('article', 'section', 'home', 'release')) NOT VALID;
ALTER TABLE hdk_cdn_purges ADD CONSTRAINT hdk_cdn_purges_c2 CHECK (
  (kind = 'article' AND article_number IS NOT NULL AND slug IS NOT NULL AND section_number IS NULL AND section_slug IS NULL AND release_version IS NULL)
  OR (kind = 'section' AND section_number IS NOT NULL AND section_slug IS NOT NULL AND article_number IS NULL AND slug IS NULL AND release_version IS NULL)
  OR (kind = 'home' AND article_number IS NULL AND slug IS NULL AND section_number IS NULL AND section_slug IS NULL AND release_version IS NULL)
  OR (kind = 'release' AND article_number IS NULL AND slug IS NULL AND section_number IS NULL AND section_slug IS NULL AND locale IS NULL
      AND release_version IS NOT NULL AND release_version ~ '^[0-9]{1,2}[.][0-9]{1,3}([.][0-9]{1,4})?$')
) NOT VALID;
COMMENT ON COLUMN hdk_cdn_purges.kind IS 'Адреса открытой справки или публичного релиза для сброса кеша';
COMMENT ON COLUMN hdk_cdn_purges.release_version IS 'Опубликованная версия, её список и лента на трёх языках (kind = release)';
COMMENT ON CONSTRAINT hdk_cdn_purges_c1 ON hdk_cdn_purges IS 'Вид строки: статья, раздел, главная справки или релиз';
COMMENT ON CONSTRAINT hdk_cdn_purges_c2 ON hdk_cdn_purges IS 'У статьи и раздела свой номер и slug, у релиза версия';

CREATE FUNCTION app.hdk_release_cdn_purge() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.hdk_cdn_purges(kind, release_version) VALUES ('release', NEW.version);
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.hdk_release_cdn_purge() FROM PUBLIC;
CREATE TRIGGER t_hdk_release_cdn_purge AFTER UPDATE OF status ON hdk_releases
  FOR EACH ROW WHEN (OLD.status = 'draft' AND NEW.status = 'published' AND NEW.audience = 'public')
  EXECUTE FUNCTION app.hdk_release_cdn_purge();
