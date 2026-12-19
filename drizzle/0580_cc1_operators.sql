-- CC1. Исполнитель работает только с собственными контактами, обещаниями и оценками.
-- По ролям поддержки и продаж права на кампании и общий список Customer Care не выдаются.
CREATE POLICY hdr_contact_scripts_operator_select ON hdr_contact_scripts FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','sales') AND status IN ('published','archived','revoked'));
CREATE POLICY hdt_contact_events_operator_select ON hdt_contact_events FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','sales') AND actor_id = app.user_uuid());
CREATE POLICY hdt_contact_events_operator_insert ON hdt_contact_events FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','sales') AND actor_id = app.user_uuid());
CREATE POLICY hdt_contact_reviews_operator_select ON hdt_contact_reviews FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','sales') AND agent_id = app.user_uuid());
CREATE POLICY hdt_contact_reviews_operator_insert ON hdt_contact_reviews FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','sales') AND agent_id = app.user_uuid() AND status = 'disputed');
CREATE POLICY hdt_contacts_operator_select ON hdt_contacts FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','sales') AND owner_id = app.user_uuid());
CREATE POLICY hdt_contacts_operator_insert ON hdt_contacts FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','sales') AND owner_id = app.user_uuid());
CREATE POLICY hdt_contacts_operator_update ON hdt_contacts FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','sales') AND owner_id = app.user_uuid())
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','sales') AND owner_id = app.user_uuid());
CREATE POLICY hdt_contact_tasks_operator_select ON hdt_contact_tasks FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','sales') AND owner_id = app.user_uuid() AND campaign_id IS NULL);
CREATE POLICY hdt_contact_tasks_operator_insert ON hdt_contact_tasks FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','sales') AND owner_id = app.user_uuid() AND campaign_id IS NULL);
CREATE POLICY hdt_contact_tasks_operator_update ON hdt_contact_tasks FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','sales') AND owner_id = app.user_uuid() AND campaign_id IS NULL)
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','sales') AND owner_id = app.user_uuid() AND campaign_id IS NULL);
