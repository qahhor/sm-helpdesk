-- RET1. На плательщика приходится одна строка за публикацию, в том числе без организации в Hub.
SET LOCAL lock_timeout = '5s';
CREATE TABLE hdt_care_losses (
  loss_id uuid NOT NULL DEFAULT uuidv7(),
  import_id uuid NOT NULL,
  payer_ref text NOT NULL,
  payer_key text NOT NULL,
  hub_scope text NOT NULL,
  reason_code text NOT NULL,
  due_on date,
  renewal text,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_care_losses_pk PRIMARY KEY (loss_id),
  CONSTRAINT hdt_care_losses_f1 FOREIGN KEY (import_id) REFERENCES hdt_care_imports (import_id),
  CONSTRAINT hdt_care_losses_u1 UNIQUE (import_id,payer_ref),
  CONSTRAINT hdt_care_losses_u2 UNIQUE (import_id,payer_key),
  CONSTRAINT hdt_care_losses_c1 CHECK (payer_ref ~ '^[a-f0-9]{64}$' AND payer_key ~ '^[a-zA-Z0-9_-]{1,64}$'),
  CONSTRAINT hdt_care_losses_c2 CHECK (hub_scope IN ('linked','outside','unresolved')),
  CONSTRAINT hdt_care_losses_c3 CHECK (reason_code IN ('product','service','onboarding','price','business','other','unknown')),
  CONSTRAINT hdt_care_losses_c4 CHECK ((due_on IS NULL) = (renewal IS NULL) AND renewal IN ('renewed','not_renewed','pending'))
);
COMMENT ON TABLE hdt_care_losses IS 'Ушедшие плательщики по версии месячной сверки';
COMMENT ON COLUMN hdt_care_losses.loss_id IS 'Идентификатор ухода';
COMMENT ON COLUMN hdt_care_losses.import_id IS 'Версия реестра';
COMMENT ON COLUMN hdt_care_losses.payer_ref IS 'Месячный отпечаток для связи с филиалами';
COMMENT ON COLUMN hdt_care_losses.payer_key IS 'Условный код ушедшего плательщика';
COMMENT ON COLUMN hdt_care_losses.hub_scope IS 'Наличие связи с организациями Hub';
COMMENT ON COLUMN hdt_care_losses.reason_code IS 'Причина ухода из реестра договоров';
COMMENT ON COLUMN hdt_care_losses.due_on IS 'Плановая дата продления';
COMMENT ON COLUMN hdt_care_losses.renewal IS 'Результат продления по реестру';
COMMENT ON COLUMN hdt_care_losses.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_care_losses.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_care_losses.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_care_losses.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_care_losses_stamp BEFORE INSERT OR UPDATE ON hdt_care_losses FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_care_losses ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_care_losses FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_care_losses_staff_select ON hdt_care_losses FOR SELECT TO hub_app USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
CREATE POLICY hdt_care_losses_admin_insert ON hdt_care_losses FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
GRANT SELECT, INSERT ON hdt_care_losses TO hub_app;
