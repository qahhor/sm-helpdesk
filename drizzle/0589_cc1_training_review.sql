-- CC1.11-15. Один жизненный цикл у учебного задания, разбора и решения.
SET LOCAL lock_timeout = '5s';
ALTER TABLE hdt_contact_jobs
  ADD COLUMN source_org_id uuid,
  ADD COLUMN source_id uuid,
  ADD COLUMN source_version integer,
  ADD COLUMN decision jsonb,
  ADD CONSTRAINT hdt_contact_jobs_f2 FOREIGN KEY (source_org_id, source_id)
    REFERENCES hdt_contacts(org_id,contact_id) MATCH FULL ON DELETE CASCADE;
COMMENT ON COLUMN hdt_contact_jobs.source_org_id IS 'Организация учебного контакта';
COMMENT ON COLUMN hdt_contact_jobs.source_id IS 'Контакт с зарегистрированным учебным материалом';
COMMENT ON COLUMN hdt_contact_jobs.source_version IS 'Версия закрытого контакта при обработке';
COMMENT ON COLUMN hdt_contact_jobs.decision IS 'Решение проверяющего по критериям учебного разбора';
CREATE UNIQUE INDEX hdt_contact_jobs_u2 ON hdt_contact_jobs(owner_id,source_id) WHERE source_id IS NOT NULL;
CREATE INDEX hdt_contact_jobs_i4 ON hdt_contact_jobs(source_org_id,source_id) WHERE source_id IS NOT NULL;

CREATE POLICY hdt_contacts_training_select ON hdt_contacts FOR SELECT TO hub_app
  USING (app.actor_type()='system' AND current_setting('app.cc1_jobs',true)='1'
    AND EXISTS (SELECT 1 FROM hdt_contact_jobs j WHERE j.source_id=hdt_contacts.contact_id
      AND j.source_org_id=hdt_contacts.org_id AND j.kind='training' AND j.expires_on>now()));
CREATE POLICY hdt_contact_jobs_sign ON hdt_contact_jobs FOR UPDATE TO hub_app
  USING (app.actor_type()='staff' AND app.staff_role()='admin' AND owner_id=app.user_uuid()
    AND kind='training' AND status='done' AND decision IS NULL AND source_id IS NOT NULL AND expires_on>now())
  WITH CHECK (app.actor_type()='staff' AND app.staff_role()='admin' AND owner_id=app.user_uuid()
    AND kind='training' AND status='done' AND decision IS NOT NULL AND source_id IS NOT NULL AND expires_on>now());

CREATE FUNCTION app.cc1_decision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF app.actor_type()='staff' AND NEW.status='done' THEN
    IF OLD.status <> 'done' OR OLD.decision IS NOT NULL OR NEW.decision IS NULL
      OR (to_jsonb(NEW)-ARRAY['decision','modified_on','modified_by']) IS DISTINCT FROM
         (to_jsonb(OLD)-ARRAY['decision','modified_on','modified_by']) THEN
      RAISE EXCEPTION 'cc1_decision_invalid' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER t_hdt_contact_jobs_decision BEFORE UPDATE ON hdt_contact_jobs
  FOR EACH ROW EXECUTE FUNCTION app.cc1_decision_guard();
