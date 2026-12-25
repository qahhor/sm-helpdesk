-- Область системного актора (план HDC2, 2.2; решение 0671). Согласие владельца на ограничивающие политики для этих
-- 15 таблиц: 25.12.2026, предложение docs/plans/HDC2-rls-scope.md.
--
-- Система видит строки всех организаций. Когда она работает по запросу одного клиента, код передаёт организацию
-- (поле orgId у SystemActor), и база отдаёт и принимает строки только этой организации. Политики ограничивающие: они
-- только сужают доступ, действующие политики не меняются. Без переданной организации и у остальных акторов условие
-- всегда истинно. Строка без организации (неопознанный звонок) системе с областью не видна.
--
-- CASE, а не OR: у OR планировщик перемножал две оценки по org_id, ждал в десятки раз меньше строк и вместо чтения
-- по индексу даты сортировал все обращения организации.
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION app.system_scope() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT CASE WHEN app.actor_type() = 'system' THEN nullif(current_setting('app.system_org_id', true), '')::uuid END $$;
COMMENT ON FUNCTION app.system_scope() IS 'Организация, которой ограничена система. Пусто: ограничения нет. У остальных акторов всегда пусто';
GRANT EXECUTE ON FUNCTION app.system_scope() TO hub_app, hub_auth;

CREATE POLICY hdt_tickets_system_scope ON hdt_tickets AS RESTRICTIVE FOR ALL TO hub_app
  USING (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END)
  WITH CHECK (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END);
CREATE POLICY hdt_ticket_messages_system_scope ON hdt_ticket_messages AS RESTRICTIVE FOR ALL TO hub_app
  USING (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END)
  WITH CHECK (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END);
CREATE POLICY hdt_message_originals_system_scope ON hdt_message_originals AS RESTRICTIVE FOR ALL TO hub_app
  USING (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END)
  WITH CHECK (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END);
CREATE POLICY hdt_ticket_events_system_scope ON hdt_ticket_events AS RESTRICTIVE FOR ALL TO hub_app
  USING (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END)
  WITH CHECK (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END);
CREATE POLICY hdt_ticket_watchers_system_scope ON hdt_ticket_watchers AS RESTRICTIVE FOR ALL TO hub_app
  USING (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END)
  WITH CHECK (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END);
CREATE POLICY hdt_attachments_system_scope ON hdt_attachments AS RESTRICTIVE FOR ALL TO hub_app
  USING (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END)
  WITH CHECK (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END);
CREATE POLICY hdt_nps_responses_system_scope ON hdt_nps_responses AS RESTRICTIVE FOR ALL TO hub_app
  USING (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END)
  WITH CHECK (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END);
CREATE POLICY hda_ticket_summaries_system_scope ON hda_ticket_summaries AS RESTRICTIVE FOR ALL TO hub_app
  USING (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END)
  WITH CHECK (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END);
CREATE POLICY hda_message_translations_system_scope ON hda_message_translations AS RESTRICTIVE FOR ALL TO hub_app
  USING (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END)
  WITH CHECK (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END);
CREATE POLICY hdh_calls_system_scope ON hdh_calls AS RESTRICTIVE FOR ALL TO hub_app
  USING (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END)
  WITH CHECK (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END);
CREATE POLICY hdh_threads_system_scope ON hdh_threads AS RESTRICTIVE FOR ALL TO hub_app
  USING (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END)
  WITH CHECK (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END);
CREATE POLICY hdn_notifications_system_scope ON hdn_notifications AS RESTRICTIVE FOR ALL TO hub_app
  USING (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END)
  WITH CHECK (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END);
CREATE POLICY hdu_memberships_system_scope ON hdu_memberships AS RESTRICTIVE FOR ALL TO hub_app, hub_auth
  USING (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END)
  WITH CHECK (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END);
CREATE POLICY hdu_invitations_system_scope ON hdu_invitations AS RESTRICTIVE FOR ALL TO hub_app, hub_auth
  USING (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END)
  WITH CHECK (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END);
CREATE POLICY hdu_organizations_system_scope ON hdu_organizations AS RESTRICTIVE FOR ALL TO hub_app, hub_auth
  USING (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END)
  WITH CHECK (CASE WHEN (SELECT app.system_scope()) IS NULL THEN true ELSE org_id = (SELECT app.system_scope()) END);
