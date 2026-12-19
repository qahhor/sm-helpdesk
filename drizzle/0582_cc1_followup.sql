-- CC1. Одна опубликованная версия на набор условий. Старые массивы относятся к общей версии.
DROP INDEX hdr_contact_scripts_u2;
CREATE UNIQUE INDEX hdr_contact_scripts_u2 ON hdr_contact_scripts (goal, (coalesce(steps->'scope','{}'::jsonb))) WHERE status='published';

-- Обработчик сроков получает доступ только к незавершённым записям в своей транзакции.
ALTER TABLE hdt_contact_tasks ADD COLUMN reminded_on timestamptz;
ALTER TABLE hdt_contact_tasks ADD COLUMN dial_id uuid;
CREATE UNIQUE INDEX hdt_contact_tasks_u2 ON hdt_contact_tasks(dial_id) WHERE dial_id IS NOT NULL;
CREATE POLICY hdt_contact_tasks_due_select ON hdt_contact_tasks FOR SELECT TO hub_app
  USING (app.actor_type()='system' AND current_setting('app.cc1_due', true)='1' AND finished_on IS NULL);
CREATE POLICY hdt_contact_tasks_due_update ON hdt_contact_tasks FOR UPDATE TO hub_app
  USING (app.actor_type()='system' AND current_setting('app.cc1_due', true)='1' AND finished_on IS NULL)
  WITH CHECK (app.actor_type()='system' AND current_setting('app.cc1_due', true)='1' AND finished_on IS NULL);
CREATE POLICY hdt_contacts_due_select ON hdt_contacts FOR SELECT TO hub_app
  USING (app.actor_type()='system' AND current_setting('app.cc1_due', true)='1' AND status='open');
CREATE POLICY hdt_contacts_due_update ON hdt_contacts FOR UPDATE TO hub_app
  USING (app.actor_type()='system' AND current_setting('app.cc1_due', true)='1' AND status='open')
  WITH CHECK (app.actor_type()='system' AND current_setting('app.cc1_due', true)='1' AND status='open');
