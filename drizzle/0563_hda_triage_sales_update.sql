-- HDA2, часть Ж (0564, ответ владельца на вопрос 9; решение 0568): роль sales меняет модуль и вид обращения своей линии
-- (STAFF_WRITE_ROLES), но политика UPDATE предложений разбора её не пускала: ручная правка не закрывала предложение,
-- оно оставалось ждущим. Политика пересоздаётся с sales; product по-прежнему только читает.
SET LOCAL lock_timeout = '5s';
DROP POLICY hda_triage_suggestions_staff_update ON hda_triage_suggestions;
CREATE POLICY hda_triage_suggestions_staff_update ON hda_triage_suggestions FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1', 'agent_l2', 'care', 'admin', 'sales'))
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1', 'agent_l2', 'care', 'admin', 'sales'));
COMMENT ON POLICY hda_triage_suggestions_staff_update ON hda_triage_suggestions IS 'Принять или отклонить могут сотрудники, которые ведут обращения, и sales на своей линии (HDA2); product только читает';
