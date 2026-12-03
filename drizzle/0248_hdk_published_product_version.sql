SET LOCAL lock_timeout = '5s';
-- Сохраняем установленный администратором ориентир для порталов, где ещё нет релизов.
ALTER FUNCTION app.kb_current_product_version() RENAME TO kb_product_version_setting;
CREATE FUNCTION app.kb_current_product_version() RETURNS text LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE((
    SELECT r.version FROM public.hdk_releases r WHERE r.status = 'published'
    ORDER BY r.released_at DESC, string_to_array(r.version, '.')::integer[] DESC, r.release_id DESC LIMIT 1
  ), app.kb_product_version_setting())
  WHERE app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND cardinality(app.kb_spaces(1)) > 0)
$$;
REVOKE ALL ON FUNCTION app.kb_current_product_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.kb_current_product_version() TO hub_app;
COMMENT ON FUNCTION app.kb_current_product_version() IS 'Последний опубликованный релиз для проверки снимков. Пока релизов нет, используется исходная настройка портала';
