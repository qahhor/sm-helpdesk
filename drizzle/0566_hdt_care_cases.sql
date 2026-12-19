-- RET1, R02. Дела Customer Care отделены от обращений и их сроков хранения.
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdt_care_cases (
  org_id uuid NOT NULL,
  case_id uuid NOT NULL DEFAULT uuidv7(),
  previous_case_id uuid,
  owner_id uuid,
  category text,
  status text NOT NULL,
  detected_on timestamptz NOT NULL,
  contact_due_on timestamptz NOT NULL,
  contacted_on timestamptz,
  next_due_on timestamptz,
  escalation_on timestamptz,
  reported_on timestamptz,
  closed_on timestamptz,
  reason_code text,
  outcome_code text,
  version integer NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_care_cases_pk PRIMARY KEY (case_id),
  CONSTRAINT hdt_care_cases_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations (org_id),
  CONSTRAINT hdt_care_cases_u1 UNIQUE (org_id, case_id),
  CONSTRAINT hdt_care_cases_f2 FOREIGN KEY (org_id, previous_case_id) REFERENCES hdt_care_cases (org_id, case_id),
  CONSTRAINT hdt_care_cases_f3 FOREIGN KEY (owner_id) REFERENCES auth."user" (id),
  CONSTRAINT hdt_care_cases_c1 CHECK (status IN ('new','contact','working','review','closed')),
  CONSTRAINT hdt_care_cases_c2 CHECK ((status = 'closed') = (closed_on IS NOT NULL) AND (closed_on IS NULL) = (outcome_code IS NULL)),
  CONSTRAINT hdt_care_cases_c3 CHECK (version > 0 AND contact_due_on = detected_on + interval '24 hours' AND (contacted_on IS NULL OR contacted_on >= detected_on)),
  CONSTRAINT hdt_care_cases_c4 CHECK (status <> 'contact' OR owner_id IS NOT NULL)
);
CREATE UNIQUE INDEX hdt_care_cases_u2 ON hdt_care_cases (org_id) WHERE closed_on IS NULL;
CREATE INDEX hdt_care_cases_i1 ON hdt_care_cases (owner_id, status, next_due_on, case_id);
CREATE INDEX hdt_care_cases_i2 ON hdt_care_cases (previous_case_id);
CREATE INDEX hdt_care_cases_i3 ON hdt_care_cases (status, contact_due_on);
COMMENT ON TABLE hdt_care_cases IS 'Работа Customer Care по одному эпизоду риска';
COMMENT ON COLUMN hdt_care_cases.org_id IS 'Организация клиента';
COMMENT ON COLUMN hdt_care_cases.case_id IS 'Идентификатор записи';
COMMENT ON COLUMN hdt_care_cases.previous_case_id IS 'Предыдущее закрытое дело';
COMMENT ON COLUMN hdt_care_cases.owner_id IS 'Ответственный сотрудник Customer Care';
COMMENT ON COLUMN hdt_care_cases.category IS 'Категория при последней сверке';
COMMENT ON COLUMN hdt_care_cases.status IS 'Этап обработки';
COMMENT ON COLUMN hdt_care_cases.detected_on IS 'Время первого обнаружения';
COMMENT ON COLUMN hdt_care_cases.contact_due_on IS 'Исходный срок контакта';
COMMENT ON COLUMN hdt_care_cases.contacted_on IS 'Первый двусторонний контакт';
COMMENT ON COLUMN hdt_care_cases.next_due_on IS 'Обещанный срок или дата проверки';
COMMENT ON COLUMN hdt_care_cases.escalation_on IS 'Начало эскалации A';
COMMENT ON COLUMN hdt_care_cases.reported_on IS 'Отметка передачи CEO';
COMMENT ON COLUMN hdt_care_cases.closed_on IS 'Завершение дела';
COMMENT ON COLUMN hdt_care_cases.reason_code IS 'Причина со слов клиента';
COMMENT ON COLUMN hdt_care_cases.outcome_code IS 'Итог проверки';
COMMENT ON COLUMN hdt_care_cases.version IS 'Номер версии для защиты от потери изменений';
COMMENT ON COLUMN hdt_care_cases.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_care_cases.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_care_cases.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_care_cases.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_care_cases_stamp BEFORE INSERT OR UPDATE ON hdt_care_cases FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_care_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_care_cases FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_care_cases_internal_select ON hdt_care_cases FOR SELECT TO hub_app USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin')));
CREATE POLICY hdt_care_cases_internal_insert ON hdt_care_cases FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin')));
CREATE POLICY hdt_care_cases_internal_update ON hdt_care_cases FOR UPDATE TO hub_app
  USING ((app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'))) AND (app.actor_type() = 'system' OR app.staff_role() = 'admin' OR owner_id IS NULL OR owner_id = app.user_uuid())) WITH CHECK (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin')));
GRANT SELECT, INSERT, UPDATE ON hdt_care_cases TO hub_app;

CREATE TABLE hdt_care_signals (
  org_id uuid NOT NULL,
  signal_id uuid NOT NULL DEFAULT uuidv7(),
  case_id uuid NOT NULL,
  signal_kind text NOT NULL,
  evidence_key text NOT NULL,
  detected_on timestamptz NOT NULL,
  cleared_on timestamptz,
  stats jsonb NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_care_signals_pk PRIMARY KEY (signal_id),
  CONSTRAINT hdt_care_signals_f1 FOREIGN KEY (org_id, case_id) REFERENCES hdt_care_cases (org_id, case_id),
  CONSTRAINT hdt_care_signals_u1 UNIQUE (org_id, signal_kind, evidence_key)
);
CREATE INDEX hdt_care_signals_i1 ON hdt_care_signals (case_id);
CREATE INDEX hdt_care_signals_i2 ON hdt_care_signals (org_id, signal_kind) WHERE cleared_on IS NULL;
COMMENT ON TABLE hdt_care_signals IS 'Основания дела без текста обращения';
COMMENT ON COLUMN hdt_care_signals.org_id IS 'Организация клиента';
COMMENT ON COLUMN hdt_care_signals.signal_id IS 'Идентификатор записи';
COMMENT ON COLUMN hdt_care_signals.case_id IS 'Дело организации';
COMMENT ON COLUMN hdt_care_signals.signal_kind IS 'Признак риска';
COMMENT ON COLUMN hdt_care_signals.evidence_key IS 'Устойчивый ключ события';
COMMENT ON COLUMN hdt_care_signals.detected_on IS 'Первое обнаружение признака';
COMMENT ON COLUMN hdt_care_signals.cleared_on IS 'Окончание эпизода';
COMMENT ON COLUMN hdt_care_signals.stats IS 'Снимок чисел и версия правила';
COMMENT ON COLUMN hdt_care_signals.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_care_signals.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_care_signals.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_care_signals.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_care_signals_stamp BEFORE INSERT OR UPDATE ON hdt_care_signals FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_care_signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_care_signals FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_care_signals_internal_select ON hdt_care_signals FOR SELECT TO hub_app USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin')));
CREATE POLICY hdt_care_signals_internal_insert ON hdt_care_signals FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin')));
CREATE POLICY hdt_care_signals_internal_update ON hdt_care_signals FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
GRANT SELECT, INSERT, UPDATE ON hdt_care_signals TO hub_app;

CREATE TABLE hdt_care_events (
  org_id uuid NOT NULL,
  event_id uuid NOT NULL DEFAULT uuidv7(),
  case_id uuid NOT NULL,
  actor_id uuid,
  event_kind text NOT NULL,
  event_on timestamptz NOT NULL,
  command_id uuid NOT NULL,
  payload_hash text NOT NULL,
  channel text,
  note text,
  ticket_id uuid,
  details jsonb NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_care_events_pk PRIMARY KEY (event_id),
  CONSTRAINT hdt_care_events_f1 FOREIGN KEY (org_id, case_id) REFERENCES hdt_care_cases (org_id, case_id),
  CONSTRAINT hdt_care_events_u1 UNIQUE (org_id, command_id),
  CONSTRAINT hdt_care_events_f2 FOREIGN KEY (actor_id) REFERENCES auth."user" (id),
  CONSTRAINT hdt_care_events_f3 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets (ticket_id) ON DELETE SET NULL,
  CONSTRAINT hdt_care_events_c1 CHECK (char_length(note) BETWEEN 1 AND 500)
);
CREATE INDEX hdt_care_events_i1 ON hdt_care_events (case_id,event_on);
CREATE INDEX hdt_care_events_i2 ON hdt_care_events (ticket_id);
CREATE INDEX hdt_care_events_i3 ON hdt_care_events (actor_id);
COMMENT ON TABLE hdt_care_events IS 'История действий по делу';
COMMENT ON COLUMN hdt_care_events.org_id IS 'Организация клиента';
COMMENT ON COLUMN hdt_care_events.event_id IS 'Идентификатор записи';
COMMENT ON COLUMN hdt_care_events.case_id IS 'Дело организации';
COMMENT ON COLUMN hdt_care_events.actor_id IS 'Автор действия, пусто для системы';
COMMENT ON COLUMN hdt_care_events.event_kind IS 'Действие';
COMMENT ON COLUMN hdt_care_events.event_on IS 'Время события';
COMMENT ON COLUMN hdt_care_events.command_id IS 'Идентификатор команды';
COMMENT ON COLUMN hdt_care_events.payload_hash IS 'Отпечаток для повтора команды';
COMMENT ON COLUMN hdt_care_events.channel IS 'Канал связи';
COMMENT ON COLUMN hdt_care_events.note IS 'Внутренняя заметка';
COMMENT ON COLUMN hdt_care_events.ticket_id IS 'Связанное обращение той же организации';
COMMENT ON COLUMN hdt_care_events.details IS 'Изменения по делу';
COMMENT ON COLUMN hdt_care_events.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_care_events.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_care_events.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_care_events.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_care_events_stamp BEFORE INSERT OR UPDATE ON hdt_care_events FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_care_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_care_events FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_care_events_internal_select ON hdt_care_events FOR SELECT TO hub_app USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin')));
CREATE POLICY hdt_care_events_internal_insert ON hdt_care_events FOR INSERT TO hub_app WITH CHECK ((app.actor_type() = 'system' AND actor_id IS NULL) OR (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin') AND actor_id = app.user_uuid()));
GRANT SELECT, INSERT ON hdt_care_events TO hub_app;

CREATE TABLE hdt_care_reminders (
  org_id uuid NOT NULL,
  reminder_id uuid NOT NULL DEFAULT uuidv7(),
  case_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  reminder_kind text NOT NULL,
  due_on timestamptz NOT NULL,
  sent_on timestamptz NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_care_reminders_pk PRIMARY KEY (reminder_id),
  CONSTRAINT hdt_care_reminders_f1 FOREIGN KEY (org_id, case_id) REFERENCES hdt_care_cases (org_id, case_id),
  CONSTRAINT hdt_care_reminders_f2 FOREIGN KEY (recipient_id) REFERENCES auth."user" (id),
  CONSTRAINT hdt_care_reminders_u1 UNIQUE (case_id, recipient_id, reminder_kind, due_on)
);
CREATE INDEX hdt_care_reminders_i1 ON hdt_care_reminders (recipient_id);
CREATE INDEX hdt_care_reminders_i2 ON hdt_care_reminders (org_id,case_id);
COMMENT ON TABLE hdt_care_reminders IS 'Отправленные напоминания по срокам дела';
COMMENT ON COLUMN hdt_care_reminders.org_id IS 'Организация клиента';
COMMENT ON COLUMN hdt_care_reminders.reminder_id IS 'Идентификатор записи';
COMMENT ON COLUMN hdt_care_reminders.case_id IS 'Дело организации';
COMMENT ON COLUMN hdt_care_reminders.recipient_id IS 'Получатель в портале';
COMMENT ON COLUMN hdt_care_reminders.reminder_kind IS 'Основание напоминания';
COMMENT ON COLUMN hdt_care_reminders.due_on IS 'Контрольный срок';
COMMENT ON COLUMN hdt_care_reminders.sent_on IS 'Время постановки уведомления';
COMMENT ON COLUMN hdt_care_reminders.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_care_reminders.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_care_reminders.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_care_reminders.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_care_reminders_stamp BEFORE INSERT OR UPDATE ON hdt_care_reminders FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_care_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_care_reminders FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_care_reminders_internal_select ON hdt_care_reminders FOR SELECT TO hub_app USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin')));
CREATE POLICY hdt_care_reminders_internal_insert ON hdt_care_reminders FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin')));
GRANT SELECT, INSERT ON hdt_care_reminders TO hub_app;
