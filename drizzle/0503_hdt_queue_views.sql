-- MR12 часть А (решение 0509): выбор столбцов очереди у сотрудника (правило интерфейса 5 ТЗ). Одна строка на
-- сотрудника: скрытые столбцы. Сотрудник видит и меняет только свою строку, клиент не видит ничего.

CREATE TABLE hdt_queue_views (
  owner_id       uuid        NOT NULL,
  hidden_columns text[]      NOT NULL DEFAULT '{}',
  created_by     text,
  created_on     timestamptz NOT NULL DEFAULT now(),
  modified_by    text,
  modified_on    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_queue_views_pk PRIMARY KEY (owner_id),
  CONSTRAINT hdt_queue_views_f1 FOREIGN KEY (owner_id) REFERENCES auth."user" ("id") ON DELETE CASCADE,
  CONSTRAINT hdt_queue_views_c1 CHECK (hidden_columns <@ ARRAY['priority', 'status', 'sla', 'assignee']::text[])
);

COMMENT ON TABLE hdt_queue_views IS 'Вид очереди сотрудника: какие столбцы скрыты в таблице и в выгрузке CSV';
COMMENT ON COLUMN hdt_queue_views.owner_id IS 'Сотрудник';
COMMENT ON COLUMN hdt_queue_views.hidden_columns IS 'Скрытые столбцы: priority, status, sla, assignee. Номер и тема видны всегда';
COMMENT ON COLUMN hdt_queue_views.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdt_queue_views.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdt_queue_views.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdt_queue_views.modified_on IS 'Когда строка изменена последний раз. Заполняет база';

CREATE TRIGGER t_hdt_queue_views_stamp
  BEFORE INSERT OR UPDATE ON hdt_queue_views
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdt_queue_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_queue_views FORCE ROW LEVEL SECURITY;

CREATE POLICY hdt_queue_views_staff_select ON hdt_queue_views FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND owner_id = app.user_uuid());
CREATE POLICY hdt_queue_views_staff_insert ON hdt_queue_views FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND owner_id = app.user_uuid());
CREATE POLICY hdt_queue_views_staff_update ON hdt_queue_views FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND owner_id = app.user_uuid())
  WITH CHECK (app.actor_type() = 'staff' AND owner_id = app.user_uuid());

GRANT SELECT, INSERT, UPDATE ON hdt_queue_views TO hub_app;
