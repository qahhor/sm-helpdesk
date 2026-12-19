SET LOCAL lock_timeout = '5s';
CREATE TABLE hdt_team_items (
  item_id uuid NOT NULL DEFAULT uuidv7(),
  ticket_id uuid NOT NULL,
  kind text NOT NULL,
  body text,
  done boolean NOT NULL DEFAULT false,
  related_id uuid,
  message_id uuid,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_team_items_pk PRIMARY KEY (item_id),
  CONSTRAINT hdt_team_items_f1 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets (ticket_id) ON DELETE CASCADE,
  CONSTRAINT hdt_team_items_f2 FOREIGN KEY (related_id) REFERENCES hdt_tickets (ticket_id) ON DELETE CASCADE,
  CONSTRAINT hdt_team_items_c1 CHECK (
    (kind IN ('step','draft') AND body IS NOT NULL AND length(body) BETWEEN 1 AND 5000 AND related_id IS NULL AND message_id IS NULL)
    OR (kind IN ('link','split') AND related_id IS NOT NULL AND related_id <> ticket_id AND body IS NULL AND (kind = 'split') = (message_id IS NOT NULL))
  ),
  CONSTRAINT hdt_team_items_c2 CHECK (NOT done OR kind = 'step')
);
CREATE INDEX hdt_team_items_i1 ON hdt_team_items (ticket_id, created_on);
CREATE INDEX hdt_team_items_i2 ON hdt_team_items (related_id);
CREATE UNIQUE INDEX hdt_team_items_u1 ON hdt_team_items (message_id) WHERE message_id IS NOT NULL;
CREATE UNIQUE INDEX hdt_team_items_u2 ON hdt_team_items (least(ticket_id, related_id), greatest(ticket_id, related_id)) WHERE related_id IS NOT NULL;
COMMENT ON TABLE hdt_team_items IS 'Задачи, переданные ответы и связи обращений, ZC3';
COMMENT ON COLUMN hdt_team_items.item_id IS 'Идентификатор записи';
COMMENT ON COLUMN hdt_team_items.ticket_id IS 'Исходное обращение';
COMMENT ON COLUMN hdt_team_items.kind IS 'Действие команды';
COMMENT ON COLUMN hdt_team_items.body IS 'Текст шага или черновика';
COMMENT ON COLUMN hdt_team_items.done IS 'Шаг выполнен';
COMMENT ON COLUMN hdt_team_items.related_id IS 'Второе обращение';
COMMENT ON COLUMN hdt_team_items.message_id IS 'Идентификатор разделённого сообщения для защиты от повтора';
COMMENT ON COLUMN hdt_team_items.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_team_items.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_team_items.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_team_items.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_team_items_stamp BEFORE INSERT OR UPDATE ON hdt_team_items FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_team_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_team_items FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_team_items_read ON hdt_team_items FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','admin','care','sales')
    AND EXISTS (SELECT FROM hdt_tickets a WHERE a.ticket_id = hdt_team_items.ticket_id
      AND (app.staff_role() IN ('admin','care') OR (a.queue = 'sales') = (app.staff_role() = 'sales'))
      AND (hdt_team_items.related_id IS NULL OR EXISTS (SELECT FROM hdt_tickets b WHERE b.ticket_id = hdt_team_items.related_id AND b.org_id = a.org_id
        AND (app.staff_role() IN ('admin','care') OR (b.queue = 'sales') = (app.staff_role() = 'sales'))))));
COMMENT ON POLICY hdt_team_items_read ON hdt_team_items IS 'Доступные обращения одной организации';
CREATE POLICY hdt_team_items_insert ON hdt_team_items FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','admin','care','sales')
    AND EXISTS (SELECT FROM hdt_tickets a WHERE a.ticket_id = hdt_team_items.ticket_id
      AND (app.staff_role() IN ('admin','care') OR (a.queue = 'sales') = (app.staff_role() = 'sales'))
      AND (hdt_team_items.related_id IS NULL OR EXISTS (SELECT FROM hdt_tickets b WHERE b.ticket_id = hdt_team_items.related_id AND b.org_id = a.org_id
        AND (app.staff_role() IN ('admin','care') OR (b.queue = 'sales') = (app.staff_role() = 'sales'))))));
COMMENT ON POLICY hdt_team_items_insert ON hdt_team_items IS 'Запись в пределах своей линии';
CREATE POLICY hdt_team_items_update ON hdt_team_items FOR UPDATE TO hub_app
  USING (kind = 'step' AND app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','admin','care','sales')
    AND EXISTS (SELECT FROM hdt_tickets a WHERE a.ticket_id = hdt_team_items.ticket_id
      AND (app.staff_role() IN ('admin','care') OR (a.queue = 'sales') = (app.staff_role() = 'sales'))
      AND (hdt_team_items.related_id IS NULL OR EXISTS (SELECT FROM hdt_tickets b WHERE b.ticket_id = hdt_team_items.related_id AND b.org_id = a.org_id
        AND (app.staff_role() IN ('admin','care') OR (b.queue = 'sales') = (app.staff_role() = 'sales')))))) WITH CHECK (kind = 'step' AND app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','admin','care','sales')
    AND EXISTS (SELECT FROM hdt_tickets a WHERE a.ticket_id = hdt_team_items.ticket_id
      AND (app.staff_role() IN ('admin','care') OR (a.queue = 'sales') = (app.staff_role() = 'sales'))
      AND (hdt_team_items.related_id IS NULL OR EXISTS (SELECT FROM hdt_tickets b WHERE b.ticket_id = hdt_team_items.related_id AND b.org_id = a.org_id
        AND (app.staff_role() IN ('admin','care') OR (b.queue = 'sales') = (app.staff_role() = 'sales'))))));
COMMENT ON POLICY hdt_team_items_update ON hdt_team_items IS 'Отметка выполнения шага';
CREATE POLICY hdt_team_items_delete ON hdt_team_items FOR DELETE TO hub_app
  USING (app.actor_type() = 'system' OR (kind IN ('draft','step','link') AND app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1','agent_l2','admin','care','sales')
    AND EXISTS (SELECT FROM hdt_tickets a WHERE a.ticket_id = hdt_team_items.ticket_id
      AND (app.staff_role() IN ('admin','care') OR (a.queue = 'sales') = (app.staff_role() = 'sales'))
      AND (hdt_team_items.related_id IS NULL OR EXISTS (SELECT FROM hdt_tickets b WHERE b.ticket_id = hdt_team_items.related_id AND b.org_id = a.org_id
        AND (app.staff_role() IN ('admin','care') OR (b.queue = 'sales') = (app.staff_role() = 'sales')))))));
COMMENT ON POLICY hdt_team_items_delete ON hdt_team_items IS 'Отзыв текста и удаление шага или связи';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdt_team_items TO hub_app;
