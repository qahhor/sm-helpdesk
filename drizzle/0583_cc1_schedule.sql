-- CC1. Контакт из справочника, повторный отбор и отзыв запрета по новому согласию.
ALTER TABLE hdt_contact_tasks ADD COLUMN person_id uuid;
COMMENT ON COLUMN hdt_contact_tasks.person_id IS 'Адресат обзвона из справочника участников';
COMMENT ON COLUMN hdt_contact_tasks.dial_id IS 'Ключ зарезервированной команды набора';
COMMENT ON COLUMN hdt_contact_tasks.reminded_on IS 'Дата напоминания исполнителю';
ALTER TABLE hdt_contact_refusals ADD COLUMN released_on timestamptz;
COMMENT ON COLUMN hdt_contact_refusals.released_on IS 'Когда подтверждено новое согласие клиента';
ALTER TABLE hdt_contact_refusals DROP CONSTRAINT hdt_contact_refusals_u1;
CREATE UNIQUE INDEX hdt_contact_refusals_u1 ON hdt_contact_refusals(org_id,goal) WHERE released_on IS NULL;
CREATE POLICY hdt_contact_refusals_release ON hdt_contact_refusals FOR UPDATE TO hub_app
 USING (app.actor_type()='staff' AND app.staff_role()='admin' AND released_on IS NULL)
 WITH CHECK (app.actor_type()='staff' AND app.staff_role()='admin' AND released_on IS NOT NULL);
GRANT UPDATE(released_on) ON hdt_contact_refusals TO hub_app;

-- Фоновый подбор. Область кампании фиксируется при публикации, задача создаётся без звонка.
CREATE POLICY hdt_campaigns_scheduled_select ON hdt_campaigns FOR SELECT TO hub_app
 USING (app.actor_type()='system' AND current_setting('app.cc1_schedule',true)='1'
        AND status='active' AND rules->>'mode'='silent' AND rules->>'daily'='true');
CREATE POLICY hdt_contact_tasks_scheduled_select ON hdt_contact_tasks FOR SELECT TO hub_app
 USING (app.actor_type()='system' AND current_setting('app.cc1_schedule',true)='1'
        AND org_id::text=current_setting('app.cc1_org',true));
CREATE POLICY hdt_contact_tasks_scheduled_insert ON hdt_contact_tasks FOR INSERT TO hub_app
 WITH CHECK (app.actor_type()='system' AND current_setting('app.cc1_schedule',true)='1'
       AND org_id::text=current_setting('app.cc1_org',true) AND status='ready' AND attempts=0
       AND EXISTS (SELECT 1 FROM hdt_campaigns c WHERE c.campaign_id=hdt_contact_tasks.campaign_id
                   AND c.rules->'scope' ? hdt_contact_tasks.org_id::text AND c.goal=hdt_contact_tasks.goal));
CREATE POLICY hdt_contact_refusals_scheduled_select ON hdt_contact_refusals FOR SELECT TO hub_app
 USING (app.actor_type()='system' AND current_setting('app.cc1_schedule',true)='1'
        AND org_id::text=current_setting('app.cc1_org',true));
CREATE INDEX hdt_contact_tasks_i5 ON hdt_contact_tasks(org_id,due_on) WHERE finished_on IS NULL;
