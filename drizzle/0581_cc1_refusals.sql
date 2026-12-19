-- CC1. Исполнителю доступен только запрет, без чужого разговора или текста причины.
CREATE TABLE hdt_contact_refusals (
  org_id uuid NOT NULL,
  refusal_id uuid NOT NULL DEFAULT uuidv7(),
  goal text NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_contact_refusals_pk PRIMARY KEY (refusal_id),
  CONSTRAINT hdt_contact_refusals_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations(org_id),
  CONSTRAINT hdt_contact_refusals_u1 UNIQUE (org_id,goal)
);
COMMENT ON TABLE hdt_contact_refusals IS 'Запрет исходящего звонка по цели контакта';
COMMENT ON COLUMN hdt_contact_refusals.org_id IS 'Организация';
COMMENT ON COLUMN hdt_contact_refusals.refusal_id IS 'Запрет';
COMMENT ON COLUMN hdt_contact_refusals.goal IS 'Цель контакта';
COMMENT ON COLUMN hdt_contact_refusals.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_contact_refusals.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_contact_refusals.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_contact_refusals.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_contact_refusals_stamp BEFORE INSERT OR UPDATE ON hdt_contact_refusals FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_contact_refusals ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_contact_refusals FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_contact_refusals_staff_select ON hdt_contact_refusals FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','sales','care','admin'));
CREATE POLICY hdt_contact_refusals_staff_insert ON hdt_contact_refusals FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','sales','care','admin'));
GRANT SELECT, INSERT ON hdt_contact_refusals TO hub_app;
