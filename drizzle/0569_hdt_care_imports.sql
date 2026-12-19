-- RET1 R07. Только добавление. Новая публикация не меняет прежние итоги.
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdt_care_imports (
  import_id uuid NOT NULL DEFAULT uuidv7(),
  period date NOT NULL,
  revision integer NOT NULL,
  source text NOT NULL,
  as_of date NOT NULL,
  digest text NOT NULL,
  controls jsonb NOT NULL,
  totals jsonb NOT NULL,
  approved_by uuid NOT NULL,
  reason text,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_care_imports_pk PRIMARY KEY (import_id),
  CONSTRAINT hdt_care_imports_f1 FOREIGN KEY (approved_by) REFERENCES auth."user" (id),
  CONSTRAINT hdt_care_imports_u1 UNIQUE (period, revision),
  CONSTRAINT hdt_care_imports_c1 CHECK (revision > 0 AND extract(day FROM period) = 1 AND digest ~ '^[a-f0-9]{64}$'),
  CONSTRAINT hdt_care_imports_c2 CHECK (revision = 1 OR (reason IS NOT NULL AND length(trim(reason)) BETWEEN 1 AND 300))
);
CREATE INDEX hdt_care_imports_i1 ON hdt_care_imports (approved_by);
COMMENT ON TABLE hdt_care_imports IS 'Публикации месячной сверки оплаты и продлений';
COMMENT ON COLUMN hdt_care_imports.import_id IS 'Идентификатор публикации';
COMMENT ON COLUMN hdt_care_imports.period IS 'Первое число месяца по Ташкенту';
COMMENT ON COLUMN hdt_care_imports.revision IS 'Номер версии за месяц, последняя действует';
COMMENT ON COLUMN hdt_care_imports.source IS 'Код источника';
COMMENT ON COLUMN hdt_care_imports.as_of IS 'Дата среза';
COMMENT ON COLUMN hdt_care_imports.digest IS 'Отпечаток файлов, параметров и привязок';
COMMENT ON COLUMN hdt_care_imports.controls IS 'Контрольные числа из исходного отчёта';
COMMENT ON COLUMN hdt_care_imports.totals IS 'Итоги по всем плательщикам без идентификаторов';
COMMENT ON COLUMN hdt_care_imports.approved_by IS 'Администратор, подтвердивший сверку';
COMMENT ON COLUMN hdt_care_imports.reason IS 'Причина исправления';
COMMENT ON COLUMN hdt_care_imports.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_care_imports.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_care_imports.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_care_imports.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_care_imports_stamp BEFORE INSERT OR UPDATE ON hdt_care_imports FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_care_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_care_imports FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_care_imports_staff_select ON hdt_care_imports FOR SELECT TO hub_app USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
CREATE POLICY hdt_care_imports_admin_insert ON hdt_care_imports FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() = 'admin' AND approved_by = app.user_uuid());
GRANT SELECT, INSERT ON hdt_care_imports TO hub_app;

CREATE TABLE hdt_care_outcomes (
  org_id uuid NOT NULL,
  outcome_id uuid NOT NULL DEFAULT uuidv7(),
  import_id uuid NOT NULL,
  payer_ref text NOT NULL,
  paid_open text NOT NULL,
  paid_close text NOT NULL,
  reason_code text,
  due_on date,
  renewal text,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_care_outcomes_pk PRIMARY KEY (outcome_id),
  CONSTRAINT hdt_care_outcomes_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations (org_id),
  CONSTRAINT hdt_care_outcomes_f2 FOREIGN KEY (import_id) REFERENCES hdt_care_imports (import_id),
  CONSTRAINT hdt_care_outcomes_u1 UNIQUE (import_id,org_id),
  CONSTRAINT hdt_care_outcomes_c1 CHECK (paid_open IN ('1','0','unknown') AND paid_close IN ('1','0','unknown')),
  CONSTRAINT hdt_care_outcomes_c2 CHECK ((due_on IS NULL) = (renewal IS NULL) AND renewal IN ('renewed','not_renewed','pending')),
  CONSTRAINT hdt_care_outcomes_c3 CHECK (payer_ref ~ '^[a-f0-9]{64}$')
);
CREATE INDEX hdt_care_outcomes_i1 ON hdt_care_outcomes (org_id,import_id);
COMMENT ON TABLE hdt_care_outcomes IS 'Статус плательщика для связанных организаций в версии месяца';
COMMENT ON COLUMN hdt_care_outcomes.org_id IS 'Организация в Hub';
COMMENT ON COLUMN hdt_care_outcomes.outcome_id IS 'Идентификатор строки';
COMMENT ON COLUMN hdt_care_outcomes.import_id IS 'Версия месяца';
COMMENT ON COLUMN hdt_care_outcomes.payer_ref IS 'Отпечаток плательщика для исключения повторов филиалов';
COMMENT ON COLUMN hdt_care_outcomes.paid_open IS 'Оплачено на начало';
COMMENT ON COLUMN hdt_care_outcomes.paid_close IS 'Оплачено на конец';
COMMENT ON COLUMN hdt_care_outcomes.reason_code IS 'Причина ухода по реестру';
COMMENT ON COLUMN hdt_care_outcomes.due_on IS 'Плановая дата продления';
COMMENT ON COLUMN hdt_care_outcomes.renewal IS 'Фактический исход продления';
COMMENT ON COLUMN hdt_care_outcomes.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_care_outcomes.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_care_outcomes.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_care_outcomes.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_care_outcomes_stamp BEFORE INSERT OR UPDATE ON hdt_care_outcomes FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_care_outcomes ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_care_outcomes FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_care_outcomes_staff_select ON hdt_care_outcomes FOR SELECT TO hub_app USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care','admin'));
CREATE POLICY hdt_care_outcomes_admin_insert ON hdt_care_outcomes FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
GRANT SELECT, INSERT ON hdt_care_outcomes TO hub_app;
