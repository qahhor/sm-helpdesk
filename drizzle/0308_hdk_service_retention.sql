-- Очистка служебных данных знаний (разбор модуля hdk, план MR2, пункт Е; решение 0330, сроки и права утверждены
-- владельцем 11.12.2026). Ночная задача maintenance.cleanup под системным актором удаляет старые отчёты и замечания
-- проверки качества (13 месяцев, последний отчёт статьи остаётся), отметки обхода ссылок (90 дней), запуски и строки
-- импорта (13 месяцев), оценки статей после учёта в счётчиках (13 месяцев) и строки истёкших выгрузок (30 дней), а
-- файлы импорта в базе очищает через 30 дней.
--
-- Права только системе. Клиент и сотрудник ничего нового не получают: у отчётов качества, замечаний и отметок обхода
-- изменение строк и так открыто только системе (политики *_system_all), здесь выдаётся DELETE на таблицу. У импорта
-- есть политика управляющего на все действия (0240), поэтому удаление дополнительно ограничено политикой RESTRICTIVE:
-- удаляет только система.

SET LOCAL lock_timeout = '5s';

GRANT DELETE ON hdk_quality_reports, hdk_quality_findings, hdk_link_sweeps TO hub_app;

CREATE POLICY hdk_import_runs_system_select ON hdk_import_runs FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_import_runs_system_update ON hdk_import_runs FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdk_import_runs_system_delete ON hdk_import_runs FOR DELETE TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_import_runs_delete_system_only ON hdk_import_runs AS RESTRICTIVE FOR DELETE TO hub_app USING (app.actor_type() = 'system');
COMMENT ON POLICY hdk_import_runs_system_select ON hdk_import_runs IS 'Ночная очистка читает запуски импорта (решение 0330)';
COMMENT ON POLICY hdk_import_runs_system_update ON hdk_import_runs IS 'Ночная очистка стирает файл импорта через 30 дней (решение 0330)';
COMMENT ON POLICY hdk_import_runs_system_delete ON hdk_import_runs IS 'Ночная очистка удаляет запуски старше 13 месяцев (решение 0330)';
COMMENT ON POLICY hdk_import_runs_delete_system_only ON hdk_import_runs IS 'Удаляет только система: политика управляющего на все действия удаления не даёт (решение 0330)';
GRANT DELETE ON hdk_import_runs TO hub_app;

CREATE POLICY hdk_import_items_system_select ON hdk_import_items FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_import_items_system_delete ON hdk_import_items FOR DELETE TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_import_items_delete_system_only ON hdk_import_items AS RESTRICTIVE FOR DELETE TO hub_app USING (app.actor_type() = 'system');
COMMENT ON POLICY hdk_import_items_system_select ON hdk_import_items IS 'Ночная очистка читает строки импорта (решение 0330)';
COMMENT ON POLICY hdk_import_items_system_delete ON hdk_import_items IS 'Ночная очистка удаляет строки запусков старше 13 месяцев (решение 0330)';
COMMENT ON POLICY hdk_import_items_delete_system_only ON hdk_import_items IS 'Удаляет только система: политика управляющего на все действия удаления не даёт (решение 0330)';
GRANT DELETE ON hdk_import_items TO hub_app;

CREATE POLICY hdk_feedback_system_delete ON hdk_feedback FOR DELETE TO hub_app USING (app.actor_type() = 'system');
COMMENT ON POLICY hdk_feedback_system_delete ON hdk_feedback IS 'Ночная очистка удаляет учтённые оценки старше 13 месяцев (решение 0330)';
GRANT DELETE ON hdk_feedback TO hub_app;

CREATE POLICY hdk_exports_system_delete ON hdk_exports FOR DELETE TO hub_app USING (app.actor_type() = 'system');
COMMENT ON POLICY hdk_exports_system_delete ON hdk_exports IS 'Ночная очистка удаляет строки выгрузок через 30 дней после истечения (решение 0330)';
GRANT DELETE ON hdk_exports TO hub_app;
