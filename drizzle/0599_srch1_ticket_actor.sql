-- SRCH1, решение 0641. Скалярные подзапросы читают настройки актора не чаще раза на запрос.
-- Проверка срока хранения по-прежнему зависит от организации строки. WITH CHECK остаётся прежним.
SET LOCAL lock_timeout = '5s';

ALTER POLICY hdt_tickets_internal_write ON hdt_tickets
  USING ((SELECT app.staff_can_write_tickets()));

ALTER POLICY hdt_tickets_retention_select ON hdt_tickets
  USING ((SELECT app.actor_type()) = 'system' AND app.hdt_org_expired(org_id));

ALTER POLICY hdt_tickets_internal_select ON hdt_tickets
  USING ((SELECT app.is_internal()));
