-- CC1. Операторы Customer Care работают только в пределах пилота через API.
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdt_campaigns (
  campaign_id uuid NOT NULL DEFAULT uuidv7(),
  name text NOT NULL,
  goal text NOT NULL,
  status text NOT NULL,
  version integer NOT NULL,
  due_on timestamptz NOT NULL,
  rules jsonb NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_campaigns_pk PRIMARY KEY (campaign_id),
  CONSTRAINT hdt_campaigns_c1 CHECK (status IN ('draft','active','paused','cancelled','completed') AND version>0)
);
CREATE INDEX hdt_campaigns_i1 ON hdt_campaigns (status, due_on);
COMMENT ON TABLE hdt_campaigns IS 'Кампании обзвона';
COMMENT ON COLUMN hdt_campaigns.campaign_id IS 'Кампания';
COMMENT ON COLUMN hdt_campaigns.name IS 'Название';
COMMENT ON COLUMN hdt_campaigns.goal IS 'Цель';
COMMENT ON COLUMN hdt_campaigns.status IS 'Этап';
COMMENT ON COLUMN hdt_campaigns.version IS 'Версия';
COMMENT ON COLUMN hdt_campaigns.due_on IS 'Плановый срок';
COMMENT ON COLUMN hdt_campaigns.rules IS 'Условия и утверждённый список';
COMMENT ON COLUMN hdt_campaigns.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_campaigns.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_campaigns.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_campaigns.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_campaigns_stamp BEFORE INSERT OR UPDATE ON hdt_campaigns FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_campaigns FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_campaigns_internal_select ON hdt_campaigns FOR SELECT TO hub_app USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
CREATE POLICY hdt_campaigns_internal_insert ON hdt_campaigns FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
CREATE POLICY hdt_campaigns_internal_update ON hdt_campaigns FOR UPDATE TO hub_app USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin')) WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
GRANT SELECT, INSERT, UPDATE ON hdt_campaigns TO hub_app;

CREATE TABLE hdr_contact_scripts (
  script_id uuid NOT NULL DEFAULT uuidv7(),
  goal text NOT NULL,
  revision integer NOT NULL,
  status text NOT NULL,
  steps jsonb NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdr_contact_scripts_pk PRIMARY KEY (script_id),
  CONSTRAINT hdr_contact_scripts_u1 UNIQUE (goal, revision),
  CONSTRAINT hdr_contact_scripts_c1 CHECK (status IN ('draft','published','archived','revoked') AND revision>0)
);
CREATE INDEX hdr_contact_scripts_i1 ON hdr_contact_scripts (status,goal);
CREATE UNIQUE INDEX hdr_contact_scripts_u2 ON hdr_contact_scripts(goal) WHERE status='published';
COMMENT ON TABLE hdr_contact_scripts IS 'Версии сценариев';
COMMENT ON COLUMN hdr_contact_scripts.script_id IS 'Версия сценария';
COMMENT ON COLUMN hdr_contact_scripts.goal IS 'Цель';
COMMENT ON COLUMN hdr_contact_scripts.revision IS 'Номер версии';
COMMENT ON COLUMN hdr_contact_scripts.status IS 'Этап публикации';
COMMENT ON COLUMN hdr_contact_scripts.steps IS 'Шаги и условия';
COMMENT ON COLUMN hdr_contact_scripts.created_by IS 'Кто создал';
COMMENT ON COLUMN hdr_contact_scripts.created_on IS 'Когда создано';
COMMENT ON COLUMN hdr_contact_scripts.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdr_contact_scripts.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdr_contact_scripts_stamp BEFORE INSERT OR UPDATE ON hdr_contact_scripts FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdr_contact_scripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdr_contact_scripts FORCE ROW LEVEL SECURITY;
CREATE POLICY hdr_contact_scripts_internal_select ON hdr_contact_scripts FOR SELECT TO hub_app USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
CREATE POLICY hdr_contact_scripts_internal_insert ON hdr_contact_scripts FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
CREATE POLICY hdr_contact_scripts_internal_update ON hdr_contact_scripts FOR UPDATE TO hub_app USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin')) WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
GRANT SELECT, INSERT, UPDATE ON hdr_contact_scripts TO hub_app;

CREATE TABLE hdt_contacts (
  org_id uuid NOT NULL,
  contact_id uuid NOT NULL DEFAULT uuidv7(),
  ticket_id uuid,
  call_id uuid,
  owner_id uuid NOT NULL,
  channel text NOT NULL,
  goal text NOT NULL,
  status text NOT NULL,
  version integer NOT NULL,
  script jsonb NOT NULL,
  answers jsonb NOT NULL,
  summary text,
  outcome text,
  started_on timestamptz NOT NULL,
  ended_on timestamptz,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_contacts_pk PRIMARY KEY (contact_id),
  CONSTRAINT hdt_contacts_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations(org_id),
  CONSTRAINT hdt_contacts_f2 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets(ticket_id) ON DELETE CASCADE,
  CONSTRAINT hdt_contacts_f3 FOREIGN KEY (call_id) REFERENCES hdh_calls(call_id) ON DELETE SET NULL,
  CONSTRAINT hdt_contacts_f4 FOREIGN KEY (owner_id) REFERENCES auth."user"(id),
  CONSTRAINT hdt_contacts_u1 UNIQUE (org_id, contact_id),
  CONSTRAINT hdt_contacts_u2 UNIQUE (call_id),
  CONSTRAINT hdt_contacts_c1 CHECK (channel IN ('phone','chat') AND (channel <> 'chat' OR ticket_id IS NOT NULL)),
  CONSTRAINT hdt_contacts_c2 CHECK (status IN ('open','closed') AND (status = 'closed') = (ended_on IS NOT NULL) AND version > 0)
);
CREATE INDEX hdt_contacts_i1 ON hdt_contacts (ticket_id);
CREATE INDEX hdt_contacts_i2 ON hdt_contacts (owner_id, status);
CREATE INDEX hdt_contacts_i3 ON hdt_contacts (org_id, started_on DESC, contact_id DESC);
CREATE UNIQUE INDEX hdt_contacts_u3 ON hdt_contacts(ticket_id) WHERE channel='chat' AND status='open';
COMMENT ON TABLE hdt_contacts IS 'Контакты операторов с клиентами';
COMMENT ON COLUMN hdt_contacts.org_id IS 'Организация';
COMMENT ON COLUMN hdt_contacts.contact_id IS 'Контакт';
COMMENT ON COLUMN hdt_contacts.ticket_id IS 'Связанное обращение';
COMMENT ON COLUMN hdt_contacts.call_id IS 'Подтверждённый звонок';
COMMENT ON COLUMN hdt_contacts.owner_id IS 'Ответственный сотрудник';
COMMENT ON COLUMN hdt_contacts.channel IS 'Канал';
COMMENT ON COLUMN hdt_contacts.goal IS 'Цель';
COMMENT ON COLUMN hdt_contacts.status IS 'Состояние';
COMMENT ON COLUMN hdt_contacts.version IS 'Версия';
COMMENT ON COLUMN hdt_contacts.script IS 'Версия сценария и шаги';
COMMENT ON COLUMN hdt_contacts.answers IS 'Путь и отметки';
COMMENT ON COLUMN hdt_contacts.summary IS 'Внутренний итог';
COMMENT ON COLUMN hdt_contacts.outcome IS 'Исход';
COMMENT ON COLUMN hdt_contacts.started_on IS 'Начало';
COMMENT ON COLUMN hdt_contacts.ended_on IS 'Завершение';
COMMENT ON COLUMN hdt_contacts.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_contacts.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_contacts.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_contacts.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_contacts_stamp BEFORE INSERT OR UPDATE ON hdt_contacts FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_contacts FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_contacts_internal_select ON hdt_contacts FOR SELECT TO hub_app USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
CREATE POLICY hdt_contacts_internal_insert ON hdt_contacts FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
CREATE POLICY hdt_contacts_internal_update ON hdt_contacts FOR UPDATE TO hub_app USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin')) WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
GRANT SELECT, INSERT, UPDATE ON hdt_contacts TO hub_app;

CREATE TABLE hdt_contact_tasks (
  org_id uuid NOT NULL,
  task_id uuid NOT NULL DEFAULT uuidv7(),
  contact_id uuid,
  owner_id uuid,
  campaign_id uuid,
  goal text NOT NULL,
  note text NOT NULL,
  status text NOT NULL,
  version integer NOT NULL,
  initial_due_on timestamptz NOT NULL,
  due_on timestamptz NOT NULL,
  attempts integer NOT NULL,
  result text,
  finished_on timestamptz,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_contact_tasks_pk PRIMARY KEY (task_id),
  CONSTRAINT hdt_contact_tasks_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations(org_id),
  CONSTRAINT hdt_contact_tasks_f2 FOREIGN KEY (org_id, contact_id) REFERENCES hdt_contacts(org_id,contact_id) ON DELETE SET NULL (contact_id),
  CONSTRAINT hdt_contact_tasks_f3 FOREIGN KEY (owner_id) REFERENCES auth."user"(id),
  CONSTRAINT hdt_contact_tasks_f4 FOREIGN KEY (campaign_id) REFERENCES hdt_campaigns(campaign_id),
  CONSTRAINT hdt_contact_tasks_u1 UNIQUE (org_id, campaign_id),
  CONSTRAINT hdt_contact_tasks_c1 CHECK (status IN ('ready','scheduled','done','cancelled','verify') AND (status IN ('done','cancelled')) = (finished_on IS NOT NULL) AND version>0 AND attempts>=0)
);
CREATE INDEX hdt_contact_tasks_i1 ON hdt_contact_tasks (org_id, contact_id);
CREATE INDEX hdt_contact_tasks_i2 ON hdt_contact_tasks (owner_id, due_on);
CREATE INDEX hdt_contact_tasks_i3 ON hdt_contact_tasks (campaign_id);
CREATE INDEX hdt_contact_tasks_i4 ON hdt_contact_tasks (due_on, task_id);
COMMENT ON TABLE hdt_contact_tasks IS 'Задания и обещания клиентам';
COMMENT ON COLUMN hdt_contact_tasks.org_id IS 'Организация';
COMMENT ON COLUMN hdt_contact_tasks.task_id IS 'Задание';
COMMENT ON COLUMN hdt_contact_tasks.contact_id IS 'Исходный контакт';
COMMENT ON COLUMN hdt_contact_tasks.owner_id IS 'Ответственный';
COMMENT ON COLUMN hdt_contact_tasks.campaign_id IS 'Кампания';
COMMENT ON COLUMN hdt_contact_tasks.goal IS 'Цель';
COMMENT ON COLUMN hdt_contact_tasks.note IS 'Действие';
COMMENT ON COLUMN hdt_contact_tasks.status IS 'Состояние';
COMMENT ON COLUMN hdt_contact_tasks.version IS 'Версия';
COMMENT ON COLUMN hdt_contact_tasks.initial_due_on IS 'Первоначальный срок';
COMMENT ON COLUMN hdt_contact_tasks.due_on IS 'Текущий срок';
COMMENT ON COLUMN hdt_contact_tasks.attempts IS 'Попытки';
COMMENT ON COLUMN hdt_contact_tasks.result IS 'Последний исход';
COMMENT ON COLUMN hdt_contact_tasks.finished_on IS 'Завершение';
COMMENT ON COLUMN hdt_contact_tasks.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_contact_tasks.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_contact_tasks.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_contact_tasks.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_contact_tasks_stamp BEFORE INSERT OR UPDATE ON hdt_contact_tasks FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_contact_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_contact_tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_contact_tasks_internal_select ON hdt_contact_tasks FOR SELECT TO hub_app USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
CREATE POLICY hdt_contact_tasks_internal_insert ON hdt_contact_tasks FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
CREATE POLICY hdt_contact_tasks_internal_update ON hdt_contact_tasks FOR UPDATE TO hub_app USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin')) WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
GRANT SELECT, INSERT, UPDATE ON hdt_contact_tasks TO hub_app;

CREATE TABLE hdt_contact_events (
  org_id uuid NOT NULL,
  event_id uuid NOT NULL DEFAULT uuidv7(),
  actor_id uuid NOT NULL,
  command_id uuid NOT NULL,
  object_id uuid NOT NULL,
  event_kind text NOT NULL,
  digest text NOT NULL,
  version integer NOT NULL,
  details jsonb NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_contact_events_pk PRIMARY KEY (event_id),
  CONSTRAINT hdt_contact_events_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations(org_id),
  CONSTRAINT hdt_contact_events_f2 FOREIGN KEY (actor_id) REFERENCES auth."user"(id),
  CONSTRAINT hdt_contact_events_u1 UNIQUE (org_id,command_id)
);
CREATE INDEX hdt_contact_events_i1 ON hdt_contact_events (actor_id);
CREATE INDEX hdt_contact_events_i2 ON hdt_contact_events (object_id, created_on);
CREATE INDEX hdt_contact_events_i3 ON hdt_contact_events (org_id, created_on DESC);
COMMENT ON TABLE hdt_contact_events IS 'Команды и история контактов';
COMMENT ON COLUMN hdt_contact_events.org_id IS 'Организация';
COMMENT ON COLUMN hdt_contact_events.event_id IS 'Событие';
COMMENT ON COLUMN hdt_contact_events.actor_id IS 'Исполнитель';
COMMENT ON COLUMN hdt_contact_events.command_id IS 'Идентификатор повтора';
COMMENT ON COLUMN hdt_contact_events.object_id IS 'Объект действия';
COMMENT ON COLUMN hdt_contact_events.event_kind IS 'Действие';
COMMENT ON COLUMN hdt_contact_events.digest IS 'Контроль повторной отправки';
COMMENT ON COLUMN hdt_contact_events.version IS 'Версия после изменения';
COMMENT ON COLUMN hdt_contact_events.details IS 'Данные перехода';
COMMENT ON COLUMN hdt_contact_events.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_contact_events.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_contact_events.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_contact_events.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_contact_events_stamp BEFORE INSERT OR UPDATE ON hdt_contact_events FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_contact_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_contact_events FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_contact_events_internal_select ON hdt_contact_events FOR SELECT TO hub_app USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
CREATE POLICY hdt_contact_events_internal_insert ON hdt_contact_events FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin') AND actor_id = app.user_uuid());
GRANT SELECT, INSERT ON hdt_contact_events TO hub_app;

CREATE TABLE hdt_contact_reviews (
  org_id uuid NOT NULL,
  review_id uuid NOT NULL DEFAULT uuidv7(),
  contact_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  reviewer_id uuid NOT NULL,
  version integer NOT NULL,
  status text NOT NULL,
  points jsonb NOT NULL,
  score integer,
  is_critical boolean NOT NULL,
  evidence text NOT NULL,
  advice text NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_contact_reviews_pk PRIMARY KEY (review_id),
  CONSTRAINT hdt_contact_reviews_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations(org_id),
  CONSTRAINT hdt_contact_reviews_f2 FOREIGN KEY (org_id,contact_id) REFERENCES hdt_contacts(org_id,contact_id) ON DELETE CASCADE,
  CONSTRAINT hdt_contact_reviews_f3 FOREIGN KEY (agent_id) REFERENCES auth."user"(id),
  CONSTRAINT hdt_contact_reviews_f4 FOREIGN KEY (reviewer_id) REFERENCES auth."user"(id),
  CONSTRAINT hdt_contact_reviews_u1 UNIQUE (contact_id,agent_id,version),
  CONSTRAINT hdt_contact_reviews_c1 CHECK (agent_id <> reviewer_id AND status IN ('published','disputed','final','insufficient') AND version>0 AND (score IS NULL) = (status='insufficient') AND score BETWEEN 0 AND 100)
);
CREATE INDEX hdt_contact_reviews_i1 ON hdt_contact_reviews (org_id, contact_id);
CREATE INDEX hdt_contact_reviews_i2 ON hdt_contact_reviews (agent_id);
CREATE INDEX hdt_contact_reviews_i3 ON hdt_contact_reviews (reviewer_id);
COMMENT ON TABLE hdt_contact_reviews IS 'Редакции оценок контакта';
COMMENT ON COLUMN hdt_contact_reviews.org_id IS 'Организация';
COMMENT ON COLUMN hdt_contact_reviews.review_id IS 'Редакция';
COMMENT ON COLUMN hdt_contact_reviews.contact_id IS 'Контакт';
COMMENT ON COLUMN hdt_contact_reviews.agent_id IS 'Сотрудник';
COMMENT ON COLUMN hdt_contact_reviews.reviewer_id IS 'Проверяющий';
COMMENT ON COLUMN hdt_contact_reviews.version IS 'Номер редакции';
COMMENT ON COLUMN hdt_contact_reviews.status IS 'Состояние оценки';
COMMENT ON COLUMN hdt_contact_reviews.points IS 'Критерии';
COMMENT ON COLUMN hdt_contact_reviews.score IS 'Итог';
COMMENT ON COLUMN hdt_contact_reviews.is_critical IS 'Критическая ошибка';
COMMENT ON COLUMN hdt_contact_reviews.evidence IS 'Обоснование';
COMMENT ON COLUMN hdt_contact_reviews.advice IS 'Рекомендация';
COMMENT ON COLUMN hdt_contact_reviews.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_contact_reviews.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_contact_reviews.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_contact_reviews.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_contact_reviews_stamp BEFORE INSERT OR UPDATE ON hdt_contact_reviews FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_contact_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_contact_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_contact_reviews_internal_select ON hdt_contact_reviews FOR SELECT TO hub_app USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
CREATE POLICY hdt_contact_reviews_internal_insert ON hdt_contact_reviews FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin') AND (CASE WHEN status='disputed' THEN agent_id ELSE reviewer_id END) = app.user_uuid());
GRANT SELECT, INSERT ON hdt_contact_reviews TO hub_app;
