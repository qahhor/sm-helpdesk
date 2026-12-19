-- CC1. Части импорта и ключи учебных примеров. Текст разговоров и аудио в очередь не поступают.
SET LOCAL lock_timeout = '5s';
CREATE TABLE hdt_contact_jobs (
  item_id uuid NOT NULL DEFAULT uuidv7(),
  job_id uuid NOT NULL,
  part integer NOT NULL,
  owner_id uuid NOT NULL,
  kind text NOT NULL,
  status text NOT NULL,
  total integer NOT NULL,
  amount integer NOT NULL,
  digest text NOT NULL,
  payload jsonb NOT NULL,
  result jsonb NOT NULL DEFAULT '{}'::jsonb,
  lease_id uuid,
  lease_until timestamptz,
  expires_on timestamptz NOT NULL DEFAULT now()+interval '24 hours',
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_contact_jobs_pk PRIMARY KEY (item_id),
  CONSTRAINT hdt_contact_jobs_f1 FOREIGN KEY (owner_id) REFERENCES auth."user"(id),
  CONSTRAINT hdt_contact_jobs_u1 UNIQUE (job_id,part),
  CONSTRAINT hdt_contact_jobs_c1 CHECK (kind IN ('import','training') AND status IN ('queued','processing','done','cancelled','imported')
    AND total BETWEEN 1 AND 10000 AND amount BETWEEN 1 AND 500 AND part BETWEEN 0 AND 19
    AND amount = least(500,total-part*500) AND (kind='import' OR total=1)
    AND (status='processing')=(lease_id IS NOT NULL) AND (lease_id IS NULL)=(lease_until IS NULL)
    AND jsonb_typeof(payload)='object' AND jsonb_typeof(result)='object')
);
CREATE INDEX hdt_contact_jobs_i1 ON hdt_contact_jobs(owner_id,created_on);
CREATE INDEX hdt_contact_jobs_i2 ON hdt_contact_jobs(expires_on);
CREATE INDEX hdt_contact_jobs_i3 ON hdt_contact_jobs(status,created_on,item_id);
COMMENT ON TABLE hdt_contact_jobs IS 'Фоновая проверка списков обзвона и учебная очередь разбора';
COMMENT ON COLUMN hdt_contact_jobs.item_id IS 'Строка очереди';
COMMENT ON COLUMN hdt_contact_jobs.job_id IS 'Ключ команды';
COMMENT ON COLUMN hdt_contact_jobs.part IS 'Номер части с нуля';
COMMENT ON COLUMN hdt_contact_jobs.owner_id IS 'Инициатор';
COMMENT ON COLUMN hdt_contact_jobs.kind IS 'Назначение';
COMMENT ON COLUMN hdt_contact_jobs.status IS 'Состояние обработки';
COMMENT ON COLUMN hdt_contact_jobs.total IS 'Размер исходного набора';
COMMENT ON COLUMN hdt_contact_jobs.amount IS 'Размер части';
COMMENT ON COLUMN hdt_contact_jobs.digest IS 'Отпечаток входных данных';
COMMENT ON COLUMN hdt_contact_jobs.payload IS 'Нормализованные строки или ключ учебного примера';
COMMENT ON COLUMN hdt_contact_jobs.result IS 'Проверенные строки или учебный разбор';
COMMENT ON COLUMN hdt_contact_jobs.lease_id IS 'Ключ текущего исполнителя';
COMMENT ON COLUMN hdt_contact_jobs.lease_until IS 'Граница повторного захвата';
COMMENT ON COLUMN hdt_contact_jobs.expires_on IS 'Срок удаления';
COMMENT ON COLUMN hdt_contact_jobs.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_contact_jobs.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_contact_jobs.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_contact_jobs.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_contact_jobs_stamp BEFORE INSERT OR UPDATE ON hdt_contact_jobs FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_contact_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_contact_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_contact_jobs_own_select ON hdt_contact_jobs FOR SELECT TO hub_app
  USING (app.actor_type()='staff' AND app.staff_role() IN ('care','admin') AND owner_id=app.user_uuid() AND expires_on>now());
CREATE POLICY hdt_contact_jobs_own_insert ON hdt_contact_jobs FOR INSERT TO hub_app
  WITH CHECK (app.actor_type()='staff' AND app.staff_role() IN ('care','admin') AND owner_id=app.user_uuid()
    AND status='queued' AND expires_on>now() AND expires_on<=now()+interval '24 hours');
CREATE POLICY hdt_contact_jobs_own_close ON hdt_contact_jobs FOR UPDATE TO hub_app
  USING (app.actor_type()='staff' AND app.staff_role() IN ('care','admin') AND owner_id=app.user_uuid() AND expires_on>now()
    AND status IN ('queued','processing','done'))
  WITH CHECK (app.actor_type()='staff' AND app.staff_role() IN ('care','admin') AND owner_id=app.user_uuid()
    AND status IN ('cancelled','imported') AND payload='{}'::jsonb);
CREATE POLICY hdt_contact_jobs_worker_select ON hdt_contact_jobs FOR SELECT TO hub_app
  USING (app.actor_type()='system' AND current_setting('app.cc1_jobs',true)='1');
CREATE POLICY hdt_contact_jobs_worker_update ON hdt_contact_jobs FOR UPDATE TO hub_app
  USING (app.actor_type()='system' AND current_setting('app.cc1_jobs',true)='1' AND status IN ('queued','processing','done'))
  WITH CHECK (app.actor_type()='system' AND current_setting('app.cc1_jobs',true)='1' AND status IN ('queued','processing','done','cancelled'));
CREATE POLICY hdt_contact_jobs_expired ON hdt_contact_jobs FOR DELETE TO hub_app
  USING (app.actor_type()='system' AND current_setting('app.cc1_jobs',true)='1' AND expires_on<=now());
GRANT SELECT,INSERT,UPDATE,DELETE ON hdt_contact_jobs TO hub_app;
