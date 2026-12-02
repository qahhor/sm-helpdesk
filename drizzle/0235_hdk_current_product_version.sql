-- Текущая версия Smartup для напоминания о старых снимках (веха K5, поток Г, задача 13; UX-W-19, решение 19 плана K5,
-- ответ владельца 0245; решение 0243). Значение хранится настройкой kb.current_product_version (hdc_settings), её
-- задаёт администратор до релизов K6. Пункт готовности "снимки из старой версии" работает в транзакции сотрудника, а
-- настройки сотруднику закрыты политиками hdc_settings, вторая транзакция внутри первой запрещена. Функция отдаёт
-- только это одно значение: системе и сотруднику с уровнем 1 хотя бы в одном пространстве; остальным пусто, как без
-- настройки (решение 0224). Значение хранится объектом {"version": "5.12"}; значение неверного вида тоже пусто.
--
-- hdc_settings под FORCE ROW LEVEL SECURITY, а функция работает правами владельца базы: владельцу дана политика чтения
-- одной этой строки (как hdp_problems_owner_select и hdk_feedback_owner_select). Ролям приложения политики не меняются.

SET LOCAL lock_timeout = '5s';

CREATE POLICY hdc_settings_owner_select ON hdc_settings FOR SELECT TO hub_owner
  USING (code = 'kb.current_product_version');
COMMENT ON POLICY hdc_settings_owner_select ON hdc_settings IS 'Владелец базы читает только настройку kb.current_product_version в функции app.kb_current_product_version()';

CREATE FUNCTION app.kb_current_product_version() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT v.value
    FROM (SELECT s.value ->> 'version' AS value FROM public.hdc_settings s WHERE s.code = 'kb.current_product_version' AND jsonb_typeof(s.value) = 'object') v
   WHERE v.value ~ '^[0-9]{1,2}\.[0-9]{1,3}(\.[0-9]{1,4})?$'
     AND (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND cardinality(app.kb_spaces(1)) > 0))
$$;
COMMENT ON FUNCTION app.kb_current_product_version() IS 'Текущая версия Smartup из настройки kb.current_product_version, поле version (5.12 или 5.12.3) для пункта готовности о старых снимках. Системе и сотруднику с уровнем 1 хотя бы в одном пространстве; остальным и без настройки пусто';
REVOKE ALL ON FUNCTION app.kb_current_product_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.kb_current_product_version() TO hub_app;
