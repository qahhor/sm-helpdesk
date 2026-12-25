-- План HDK3, Г2. Исправление текста опубликованного релиза. Согласие владельца: ответ на вопрос 9 плана, 25.12.2026
-- ("Да, только текст, с причиной и журналом, без повторной рассылки"); решение 0670.
--
-- Текст релиза лежит в двух таблицах переводов, поэтому политики самой hdk_releases (миграция 0243) и пунктов
-- hdk_release_items не меняются: версия, дата, аудитория, статус, модули, вид пункта и ссылки после публикации
-- закрыты, как раньше. Новое право только на столбцы с текстом; добавить или удалить перевод или пункт у
-- опубликованного релиза по-прежнему нельзя. Причину, запись в журнал и запрет пустого текста держит модуль hdk
-- (api/release-correction.ts) в той же транзакции.
SET LOCAL lock_timeout = '5s';

GRANT UPDATE (title, intro) ON hdk_release_translations TO hub_app;
GRANT UPDATE (text) ON hdk_release_item_translations TO hub_app;

CREATE POLICY hdk_release_translations_fix ON hdk_release_translations FOR UPDATE TO hub_app
  USING (app.can_edit_releases() AND EXISTS (
    SELECT FROM hdk_releases r WHERE r.release_id = hdk_release_translations.release_id AND r.status = 'published'))
  WITH CHECK (app.can_edit_releases() AND EXISTS (
    SELECT FROM hdk_releases r WHERE r.release_id = hdk_release_translations.release_id AND r.status = 'published'));
CREATE POLICY hdk_release_item_translations_fix ON hdk_release_item_translations FOR UPDATE TO hub_app
  USING (app.can_edit_releases() AND EXISTS (
    SELECT FROM hdk_release_items i JOIN hdk_releases r USING (release_id)
     WHERE i.item_id = hdk_release_item_translations.item_id AND r.status = 'published'))
  WITH CHECK (app.can_edit_releases() AND EXISTS (
    SELECT FROM hdk_release_items i JOIN hdk_releases r USING (release_id)
     WHERE i.item_id = hdk_release_item_translations.item_id AND r.status = 'published'));
COMMENT ON POLICY hdk_release_translations_fix ON hdk_release_translations IS
  'Product и admin исправляют заголовок и вступление опубликованного релиза (HDK3, Г2); право только на столбцы title и intro';
COMMENT ON POLICY hdk_release_item_translations_fix ON hdk_release_item_translations IS
  'Product и admin исправляют текст пункта опубликованного релиза (HDK3, Г2); право только на столбец text';

-- Исправленный открытый релиз сбрасывает кеш своих страниц, как публикация (миграция 0249). Очередь кладёт только
-- владелец базы, а релиз видит только редактор, поэтому функций две: первая читает релиз от редактора, вторая кладёт
-- строку от владельца и вне триггера не работает.
CREATE FUNCTION app.hdk_release_purge_add(p_version text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF pg_trigger_depth() = 0 THEN
    RAISE EXCEPTION 'Очередь сброса кеша пополняет только триггер' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.hdk_cdn_purges(kind, release_version) VALUES ('release', p_version);
END
$$;
REVOKE ALL ON FUNCTION app.hdk_release_purge_add(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.hdk_release_purge_add(text) TO hub_app;
COMMENT ON FUNCTION app.hdk_release_purge_add(text) IS 'Адреса релиза в очередь сброса кеша; только из триггера';

CREATE FUNCTION app.hdk_release_text_purge() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'hdk_release_translations' THEN
    PERFORM app.hdk_release_purge_add(r.version) FROM public.hdk_releases r
     WHERE r.status = 'published' AND r.audience = 'public' AND r.release_id IN (SELECT c.release_id FROM changed c);
  ELSE
    PERFORM app.hdk_release_purge_add(r.version) FROM public.hdk_releases r
     WHERE r.status = 'published' AND r.audience = 'public'
       AND r.release_id IN (SELECT i.release_id FROM changed c JOIN public.hdk_release_items i USING (item_id));
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.hdk_release_text_purge() FROM PUBLIC;
COMMENT ON FUNCTION app.hdk_release_text_purge() IS 'Правка текста открытого опубликованного релиза: сброс кеша его страниц';
CREATE TRIGGER t_hdk_release_translations_purge AFTER UPDATE ON hdk_release_translations
  REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION app.hdk_release_text_purge();
CREATE TRIGGER t_hdk_release_item_translations_purge AFTER UPDATE ON hdk_release_item_translations
  REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION app.hdk_release_text_purge();
