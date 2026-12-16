-- HDW1, часть Ж (решение 0580): "Не назначать мне до". Сотрудник отмечает день, до которого (включительно) правила
-- автоматизации не назначают ему обращения: распределение по кругу его пропускает, действие "Назначить" с ним
-- записывается отказом user_absent. Ручное назначение коллегой не запрещено: коллега видит отметку и решает сам.
--
-- Отдельная таблица под hub_app, а не колонка hdu_staff: таблицу сотрудников меняет только администратор под
-- hub_auth, и открывать её сотруднику ради одной даты нельзя. Отметку ставит и снимает сам сотрудник или
-- администратор. Читают сотрудники и система (hub_app), а под hub_auth система, которая собирает список сотрудников
-- для правил (staffDirectoryTx). Клиент не видит ни одной строки. Причина отсутствия не хранится (ТЗ 14.6).
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdu_staff_away (
  user_id      uuid        NOT NULL,
  away_until   date        NOT NULL,
  created_by   text,
  created_on   timestamptz NOT NULL DEFAULT now(),
  modified_by  text,
  modified_on  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdu_staff_away_pk PRIMARY KEY (user_id),
  CONSTRAINT hdu_staff_away_f1 FOREIGN KEY (user_id) REFERENCES auth."user" ("id")
);
COMMENT ON TABLE hdu_staff_away IS 'Не назначать сотруднику обращения правилами до дня включительно (HDW1, решение 0580)';
COMMENT ON COLUMN hdu_staff_away.user_id IS 'Сотрудник';
COMMENT ON COLUMN hdu_staff_away.away_until IS 'Последний день отсутствия, по поясу портала. Прошедшая дата ничего не меняет';
COMMENT ON COLUMN hdu_staff_away.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdu_staff_away.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdu_staff_away.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdu_staff_away.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
CREATE TRIGGER t_hdu_staff_away_stamp BEFORE INSERT OR UPDATE ON hdu_staff_away FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdu_staff_away ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdu_staff_away FORCE ROW LEVEL SECURITY;
CREATE POLICY hdu_staff_away_internal_select ON hdu_staff_away FOR SELECT TO hub_app USING (app.is_internal());
CREATE POLICY hdu_staff_away_staff_insert ON hdu_staff_away FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND (user_id = app.user_uuid() OR app.staff_role() = 'admin'));
CREATE POLICY hdu_staff_away_staff_update ON hdu_staff_away FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND (user_id = app.user_uuid() OR app.staff_role() = 'admin'))
  WITH CHECK (app.actor_type() = 'staff' AND (user_id = app.user_uuid() OR app.staff_role() = 'admin'));
CREATE POLICY hdu_staff_away_staff_delete ON hdu_staff_away FOR DELETE TO hub_app
  USING (app.actor_type() = 'staff' AND (user_id = app.user_uuid() OR app.staff_role() = 'admin'));
CREATE POLICY hdu_staff_away_directory_select ON hdu_staff_away FOR SELECT TO hub_auth USING (app.actor_type() = 'system');
COMMENT ON POLICY hdu_staff_away_internal_select ON hdu_staff_away IS 'Отметку видят сотрудники и система';
COMMENT ON POLICY hdu_staff_away_staff_insert ON hdu_staff_away IS 'Ставит сам сотрудник или администратор';
COMMENT ON POLICY hdu_staff_away_staff_update ON hdu_staff_away IS 'Меняет сам сотрудник или администратор';
COMMENT ON POLICY hdu_staff_away_staff_delete ON hdu_staff_away IS 'Снимает сам сотрудник или администратор';
COMMENT ON POLICY hdu_staff_away_directory_select ON hdu_staff_away IS 'Список сотрудников для правил собирает система под hub_auth';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdu_staff_away TO hub_app;
GRANT SELECT ON hdu_staff_away TO hub_auth;
