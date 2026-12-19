-- RET1. Версии срезов и защита от повторов календарных уведомлений.
SET LOCAL lock_timeout = '5s';
CREATE TABLE hdt_care_feeds (
  feed_id uuid NOT NULL DEFAULT uuidv7(),
  feed_kind text NOT NULL,
  snapshot_on date NOT NULL,
  revision integer NOT NULL,
  source text NOT NULL,
  digest text NOT NULL,
  records jsonb NOT NULL,
  import_id uuid,
  approved_by uuid NOT NULL,
  reason text,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_care_feeds_pk PRIMARY KEY (feed_id),
  CONSTRAINT hdt_care_feeds_f1 FOREIGN KEY (approved_by) REFERENCES auth."user" (id),
  CONSTRAINT hdt_care_feeds_f2 FOREIGN KEY (import_id) REFERENCES hdt_care_imports (import_id),
  CONSTRAINT hdt_care_feeds_u1 UNIQUE (feed_kind, snapshot_on, revision),
  CONSTRAINT hdt_care_feeds_c1 CHECK (feed_kind IN ('usage','schedule','amounts') AND revision > 0 AND digest ~ '^[a-f0-9]{64}$'),
  CONSTRAINT hdt_care_feeds_c2 CHECK ((feed_kind='amounts') = (import_id IS NOT NULL) AND jsonb_typeof(records)='array' AND jsonb_array_length(records) BETWEEN 1 AND 50000),
  CONSTRAINT hdt_care_feeds_c3 CHECK (revision=1 OR (reason IS NOT NULL AND length(trim(reason)) BETWEEN 1 AND 300))
);
CREATE INDEX hdt_care_feeds_i1 ON hdt_care_feeds (approved_by);
CREATE INDEX hdt_care_feeds_i2 ON hdt_care_feeds (import_id);
COMMENT ON TABLE hdt_care_feeds IS 'Подтверждённые версии источников удержания клиентов';
COMMENT ON COLUMN hdt_care_feeds.feed_id IS 'Идентификатор среза';
COMMENT ON COLUMN hdt_care_feeds.feed_kind IS 'Лицензии и входы, план продлений или стоимость ушедших договоров';
COMMENT ON COLUMN hdt_care_feeds.snapshot_on IS 'Дата наблюдения по Ташкенту';
COMMENT ON COLUMN hdt_care_feeds.revision IS 'Номер версии на дату';
COMMENT ON COLUMN hdt_care_feeds.source IS 'Код источника';
COMMENT ON COLUMN hdt_care_feeds.digest IS 'Отпечаток проверенных данных';
COMMENT ON COLUMN hdt_care_feeds.records IS 'Проверенные показатели по внутренним ключам без исходного файла';
COMMENT ON COLUMN hdt_care_feeds.import_id IS 'Версия месячной сверки для сумм';
COMMENT ON COLUMN hdt_care_feeds.approved_by IS 'Администратор, проверивший пакет';
COMMENT ON COLUMN hdt_care_feeds.reason IS 'Причина замены';
COMMENT ON COLUMN hdt_care_feeds.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_care_feeds.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_care_feeds.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_care_feeds.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_care_feeds_stamp BEFORE INSERT OR UPDATE ON hdt_care_feeds FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_care_feeds ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_care_feeds FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON hdt_care_feeds TO hub_app;
CREATE POLICY hdt_care_feeds_read ON hdt_care_feeds FOR SELECT TO hub_app USING (
  (app.actor_type()='staff' AND app.staff_role()='admin') OR
  (feed_kind<>'amounts' AND (app.actor_type()='system' OR (app.actor_type()='staff' AND app.staff_role()='care')))
);
CREATE POLICY hdt_care_feeds_add ON hdt_care_feeds FOR INSERT TO hub_app WITH CHECK
  (app.actor_type()='staff' AND app.staff_role()='admin' AND approved_by=app.user_uuid());

CREATE TABLE hdt_care_calendar (
  calendar_id uuid NOT NULL DEFAULT uuidv7(),
  org_id uuid NOT NULL,
  due_on date NOT NULL,
  days_before integer NOT NULL,
  recipient_id uuid NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_care_calendar_pk PRIMARY KEY (calendar_id),
  CONSTRAINT hdt_care_calendar_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations (org_id),
  CONSTRAINT hdt_care_calendar_f2 FOREIGN KEY (recipient_id) REFERENCES auth."user" (id),
  CONSTRAINT hdt_care_calendar_u1 UNIQUE (org_id, due_on, days_before, recipient_id),
  CONSTRAINT hdt_care_calendar_c1 CHECK (days_before IN (30,14,7))
);
CREATE INDEX hdt_care_calendar_i1 ON hdt_care_calendar (recipient_id);
COMMENT ON TABLE hdt_care_calendar IS 'Адресные напоминания о ближайшем продлении';
COMMENT ON COLUMN hdt_care_calendar.calendar_id IS 'Идентификатор напоминания';
COMMENT ON COLUMN hdt_care_calendar.org_id IS 'Организация пилота';
COMMENT ON COLUMN hdt_care_calendar.due_on IS 'Плановая дата продления';
COMMENT ON COLUMN hdt_care_calendar.days_before IS 'Ступень предупреждения в днях';
COMMENT ON COLUMN hdt_care_calendar.recipient_id IS 'Получатель напоминания';
COMMENT ON COLUMN hdt_care_calendar.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_care_calendar.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_care_calendar.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_care_calendar.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_care_calendar_stamp BEFORE INSERT OR UPDATE ON hdt_care_calendar FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_care_calendar ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_care_calendar FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON hdt_care_calendar TO hub_app;
CREATE POLICY hdt_care_calendar_read ON hdt_care_calendar FOR SELECT TO hub_app USING (app.actor_type()='system' OR (app.actor_type()='staff' AND app.staff_role() IN ('care','admin')));
CREATE POLICY hdt_care_calendar_add ON hdt_care_calendar FOR INSERT TO hub_app WITH CHECK (app.actor_type()='system');
