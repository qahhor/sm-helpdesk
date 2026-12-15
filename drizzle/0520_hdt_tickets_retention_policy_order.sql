-- HDT1, пункт М11 (решение 0556; отдельное согласие владельца на правку политик 15.12.2026). Политики удаления по сроку
-- хранения (0506) звали app.hdt_org_expired(org_id) для каждой строки у любого актора: функция с SET search_path в запрос
-- не встраивается, и чтение тысяч строк сотрудником (счётчики, выгрузка) платило за вызов на строку. Смысл тот же:
-- функция и так истинна только у системы. Теперь сначала дешёвая проверка актора, функция только у системы.
-- Права никого не расширяются и не сужаются; тесты isolation и hdt-retention держат прежнее поведение.

SET LOCAL lock_timeout = '5s';

DROP POLICY hdt_tickets_retention_select ON hdt_tickets;
CREATE POLICY hdt_tickets_retention_select ON hdt_tickets FOR SELECT TO hub_app
  USING (app.actor_type() = 'system' AND app.hdt_org_expired(org_id));

DROP POLICY hdt_tickets_retention_delete ON hdt_tickets;
CREATE POLICY hdt_tickets_retention_delete ON hdt_tickets FOR DELETE TO hub_app
  USING (app.actor_type() = 'system' AND app.hdt_org_expired(org_id));

DROP POLICY hdt_tickets_retention_only ON hdt_tickets;
CREATE POLICY hdt_tickets_retention_only ON hdt_tickets AS RESTRICTIVE FOR DELETE TO hub_app
  USING (app.actor_type() = 'system' AND app.hdt_org_expired(org_id));
