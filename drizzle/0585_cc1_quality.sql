-- CC1. Личный черновик не входит в историю публикаций или средний балл.
SET LOCAL lock_timeout = '5s';
CREATE TABLE hdt_contact_review_drafts (
  org_id uuid NOT NULL,
  draft_id uuid NOT NULL DEFAULT uuidv7(),
  contact_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  reviewer_id uuid NOT NULL,
  version integer NOT NULL,
  revision integer NOT NULL,
  fields jsonb NOT NULL,
  expires_on timestamptz NOT NULL DEFAULT now()+interval '24 hours',
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_contact_review_drafts_pk PRIMARY KEY (draft_id),
  CONSTRAINT hdt_contact_review_drafts_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations(org_id),
  CONSTRAINT hdt_contact_review_drafts_f2 FOREIGN KEY (org_id,contact_id) REFERENCES hdt_contacts(org_id,contact_id) ON DELETE CASCADE,
  CONSTRAINT hdt_contact_review_drafts_f3 FOREIGN KEY (agent_id) REFERENCES auth."user"(id),
  CONSTRAINT hdt_contact_review_drafts_f4 FOREIGN KEY (reviewer_id) REFERENCES auth."user"(id),
  CONSTRAINT hdt_contact_review_drafts_u1 UNIQUE (contact_id,agent_id,reviewer_id,version,expires_on),
  CONSTRAINT hdt_contact_review_drafts_c1 CHECK (agent_id<>reviewer_id AND version>=0 AND revision>0 AND jsonb_typeof(fields)='object')
);
CREATE INDEX hdt_contact_review_drafts_i1 ON hdt_contact_review_drafts (org_id,contact_id);
CREATE INDEX hdt_contact_review_drafts_i2 ON hdt_contact_review_drafts (agent_id);
CREATE INDEX hdt_contact_review_drafts_i3 ON hdt_contact_review_drafts (reviewer_id);
CREATE INDEX hdt_contact_review_drafts_i4 ON hdt_contact_review_drafts (expires_on);
COMMENT ON TABLE hdt_contact_review_drafts IS 'Личные черновики оценок';
COMMENT ON COLUMN hdt_contact_review_drafts.org_id IS 'Организация';
COMMENT ON COLUMN hdt_contact_review_drafts.draft_id IS 'Черновик';
COMMENT ON COLUMN hdt_contact_review_drafts.contact_id IS 'Контакт';
COMMENT ON COLUMN hdt_contact_review_drafts.agent_id IS 'Оцениваемый сотрудник';
COMMENT ON COLUMN hdt_contact_review_drafts.reviewer_id IS 'Автор';
COMMENT ON COLUMN hdt_contact_review_drafts.version IS 'Последняя известная редакция оценки';
COMMENT ON COLUMN hdt_contact_review_drafts.revision IS 'Редакция черновика';
COMMENT ON COLUMN hdt_contact_review_drafts.fields IS 'Сохранённые поля';
COMMENT ON COLUMN hdt_contact_review_drafts.expires_on IS 'Срок удаления';
COMMENT ON COLUMN hdt_contact_review_drafts.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_contact_review_drafts.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_contact_review_drafts.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_contact_review_drafts.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_contact_review_drafts_stamp BEFORE INSERT OR UPDATE ON hdt_contact_review_drafts FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_contact_review_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_contact_review_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_contact_review_drafts_staff_all ON hdt_contact_review_drafts FOR ALL TO hub_app
  USING (app.actor_type()='staff' AND app.staff_role() IN ('care','admin') AND reviewer_id=app.user_uuid() AND expires_on>now())
  WITH CHECK (app.actor_type()='staff' AND app.staff_role() IN ('care','admin') AND reviewer_id=app.user_uuid() AND expires_on>now() AND expires_on<=now()+interval '24 hours');
CREATE POLICY hdt_contact_review_drafts_system_select ON hdt_contact_review_drafts FOR SELECT TO hub_app
  USING (app.actor_type()='system' AND current_setting('app.cc1_due',true)='1' AND expires_on<=now());
CREATE POLICY hdt_contact_review_drafts_system_delete ON hdt_contact_review_drafts FOR DELETE TO hub_app
  USING (app.actor_type()='system' AND current_setting('app.cc1_due',true)='1' AND expires_on<=now());
GRANT SELECT,INSERT,UPDATE,DELETE ON hdt_contact_review_drafts TO hub_app;
