-- CC1. Сотрудник другой линии проверяет наличие незавершённого контакта
-- в доступном обращении, без доступа к содержимому самого контакта.
SET LOCAL lock_timeout = '5s';
CREATE TABLE hdt_contact_gates (
  org_id uuid NOT NULL,
  contact_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_contact_gates_pk PRIMARY KEY (contact_id),
  CONSTRAINT hdt_contact_gates_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations(org_id),
  CONSTRAINT hdt_contact_gates_f2 FOREIGN KEY (org_id,contact_id) REFERENCES hdt_contacts(org_id,contact_id) ON DELETE CASCADE,
  CONSTRAINT hdt_contact_gates_f3 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets(ticket_id) ON DELETE CASCADE
);
CREATE INDEX hdt_contact_gates_i1 ON hdt_contact_gates (ticket_id,org_id);
CREATE INDEX hdt_contact_gates_i2 ON hdt_contact_gates (org_id,contact_id);
COMMENT ON TABLE hdt_contact_gates IS 'Открытые контакты, препятствующие закрытию обращения';
COMMENT ON COLUMN hdt_contact_gates.org_id IS 'Организация';
COMMENT ON COLUMN hdt_contact_gates.contact_id IS 'Контакт';
COMMENT ON COLUMN hdt_contact_gates.ticket_id IS 'Обращение';
COMMENT ON COLUMN hdt_contact_gates.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_contact_gates.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_contact_gates.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_contact_gates.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_contact_gates_stamp BEFORE INSERT OR UPDATE ON hdt_contact_gates FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_contact_gates ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_contact_gates FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_contact_gates_select ON hdt_contact_gates FOR SELECT TO hub_app
  USING ((app.actor_type()='staff' AND app.staff_role() IN ('care','admin','agent_l1','agent_l2','sales')
    AND EXISTS (SELECT 1 FROM hdt_tickets t WHERE t.ticket_id=hdt_contact_gates.ticket_id AND t.org_id=hdt_contact_gates.org_id))
    OR (app.actor_type()='system' AND current_setting('app.cc1_due',true)='1'));
CREATE POLICY hdt_contact_gates_insert ON hdt_contact_gates FOR INSERT TO hub_app
  WITH CHECK (((app.actor_type()='staff' AND pg_trigger_depth()>0)
    OR (app.actor_type()='system' AND current_setting('app.cc1_due',true)='1'))
    AND EXISTS (SELECT 1 FROM hdt_contacts c WHERE c.contact_id=hdt_contact_gates.contact_id
      AND c.org_id=hdt_contact_gates.org_id AND c.ticket_id=hdt_contact_gates.ticket_id AND c.status='open'));
CREATE POLICY hdt_contact_gates_delete ON hdt_contact_gates FOR DELETE TO hub_app
  USING (app.actor_type()='staff' AND pg_trigger_depth()>0 AND EXISTS (
    SELECT 1 FROM hdt_contacts c WHERE c.contact_id=hdt_contact_gates.contact_id
      AND c.org_id=hdt_contact_gates.org_id AND c.status='closed'));
GRANT SELECT, INSERT, DELETE ON hdt_contact_gates TO hub_app;

CREATE FUNCTION app.cc1_contact_gate() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.ticket_id IS NOT NULL THEN
    IF NEW.status='open' THEN
      INSERT INTO hdt_contact_gates(org_id,contact_id,ticket_id)
        VALUES(NEW.org_id,NEW.contact_id,NEW.ticket_id) ON CONFLICT DO NOTHING;
    ELSE
      DELETE FROM hdt_contact_gates WHERE contact_id=NEW.contact_id AND org_id=NEW.org_id;
    END IF;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.cc1_contact_gate() IS 'Обновить признак открытого контакта в транзакции сотрудника';
CREATE TRIGGER t_hdt_contacts_gate AFTER INSERT OR UPDATE OF status ON hdt_contacts
  FOR EACH ROW EXECUTE FUNCTION app.cc1_contact_gate();
