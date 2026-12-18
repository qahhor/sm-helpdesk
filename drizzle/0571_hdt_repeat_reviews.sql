-- MET1 P1. Решение 0617.
SET LOCAL lock_timeout = '5s';
CREATE TABLE hdt_repeat_reviews (
  review_id uuid NOT NULL DEFAULT uuidv7(),
  ticket_id uuid NOT NULL,
  next_id uuid NOT NULL,
  reviewer_id uuid NOT NULL,
  verdict text NOT NULL,
  basis text NOT NULL,
  expires_on timestamptz NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_repeat_reviews_pk PRIMARY KEY (review_id),
  CONSTRAINT hdt_repeat_reviews_f1 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets (ticket_id) ON DELETE CASCADE,
  CONSTRAINT hdt_repeat_reviews_f2 FOREIGN KEY (next_id) REFERENCES hdt_tickets (ticket_id) ON DELETE CASCADE,
  CONSTRAINT hdt_repeat_reviews_f3 FOREIGN KEY (reviewer_id) REFERENCES auth."user" ("id"),
  CONSTRAINT hdt_repeat_reviews_c1 CHECK (ticket_id <> next_id),
  CONSTRAINT hdt_repeat_reviews_c2 CHECK (verdict IN ('same','different','pending')),
  CONSTRAINT hdt_repeat_reviews_c3 CHECK (basis IN ('related','problem','signature','author')),
  CONSTRAINT hdt_repeat_reviews_u1 UNIQUE (ticket_id, next_id)
);
CREATE INDEX hdt_repeat_reviews_i1 ON hdt_repeat_reviews (next_id);
CREATE INDEX hdt_repeat_reviews_i2 ON hdt_repeat_reviews (reviewer_id);
CREATE INDEX hdt_repeat_reviews_i3 ON hdt_repeat_reviews (expires_on);
COMMENT ON TABLE hdt_repeat_reviews IS 'Решение сотрудника по паре обращений, MET1 P1';
COMMENT ON COLUMN hdt_repeat_reviews.review_id IS 'Номер проверки';
COMMENT ON COLUMN hdt_repeat_reviews.ticket_id IS 'Первое обращение';
COMMENT ON COLUMN hdt_repeat_reviews.next_id IS 'Следующее обращение';
COMMENT ON COLUMN hdt_repeat_reviews.reviewer_id IS 'Кто проверил';
COMMENT ON COLUMN hdt_repeat_reviews.verdict IS 'Та же тема, другая тема или нужен разбор';
COMMENT ON COLUMN hdt_repeat_reviews.basis IS 'Признак сопоставления';
COMMENT ON COLUMN hdt_repeat_reviews.expires_on IS 'Граница хранения от первого решения';
COMMENT ON COLUMN hdt_repeat_reviews.created_by IS 'Кто создал запись';
COMMENT ON COLUMN hdt_repeat_reviews.created_on IS 'Когда создана запись';
COMMENT ON COLUMN hdt_repeat_reviews.modified_by IS 'Кто менял запись';
COMMENT ON COLUMN hdt_repeat_reviews.modified_on IS 'Когда изменена запись';
CREATE TRIGGER t_hdt_repeat_reviews_stamp BEFORE INSERT OR UPDATE ON hdt_repeat_reviews FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_repeat_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_repeat_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_repeat_reviews_read ON hdt_repeat_reviews FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND (EXISTS (SELECT FROM hdt_tickets a JOIN hdt_tickets b ON b.org_id = a.org_id AND b.author_id = a.author_id WHERE a.ticket_id = hdt_repeat_reviews.ticket_id AND b.ticket_id = next_id)));
COMMENT ON POLICY hdt_repeat_reviews_read ON hdt_repeat_reviews IS 'Чтение в доступной области';
CREATE POLICY hdt_repeat_reviews_insert ON hdt_repeat_reviews FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND (app.staff_role() IN ('care','admin') AND reviewer_id = app.user_uuid() AND EXISTS (SELECT FROM hdt_tickets a JOIN hdt_tickets b ON b.org_id = a.org_id AND b.author_id = a.author_id WHERE a.ticket_id = hdt_repeat_reviews.ticket_id AND b.ticket_id = next_id)));
COMMENT ON POLICY hdt_repeat_reviews_insert ON hdt_repeat_reviews IS 'Запись от имени проверяющего';
CREATE POLICY hdt_repeat_reviews_update ON hdt_repeat_reviews FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND (EXISTS (SELECT FROM hdt_tickets a JOIN hdt_tickets b ON b.org_id = a.org_id AND b.author_id = a.author_id WHERE a.ticket_id = hdt_repeat_reviews.ticket_id AND b.ticket_id = next_id))) WITH CHECK (app.actor_type() = 'staff' AND (app.staff_role() IN ('care','admin') AND reviewer_id = app.user_uuid() AND EXISTS (SELECT FROM hdt_tickets a JOIN hdt_tickets b ON b.org_id = a.org_id AND b.author_id = a.author_id WHERE a.ticket_id = hdt_repeat_reviews.ticket_id AND b.ticket_id = next_id)));
COMMENT ON POLICY hdt_repeat_reviews_update ON hdt_repeat_reviews IS 'Исправление в доступной области';
CREATE POLICY hdt_repeat_reviews_cleanup ON hdt_repeat_reviews FOR DELETE TO hub_app
  USING (app.actor_type() = 'system');
COMMENT ON POLICY hdt_repeat_reviews_cleanup ON hdt_repeat_reviews IS 'Фоновая очистка';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdt_repeat_reviews TO hub_app;
