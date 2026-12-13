-- Сотрудники портала в HRM Verifix (план INT1, шаг INT1-6; решения 0430, 0436).
--
-- hdu_staff_hrm: привязка сотрудника портала к сотруднику Verifix. Ставит и снимает администратор.
-- hdu_staff_workdays: дни "на работе / нет на работе" с плановыми минутами из графика Verifix, пишет ночная сверка
-- от имени системы. Причина отсутствия (отпуск, больничный) сюда не попадает: для сроков и распределения она не нужна,
-- а сведения о здоровье чувствительные (ТЗ 14.6). Клиент и AI-сотрудник не видят ни одной строки.
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdu_staff_hrm (
  user_id      uuid        NOT NULL,
  employee_id  bigint      NOT NULL,
  linked_by    uuid        NOT NULL,
  created_by   text,
  created_on   timestamptz NOT NULL DEFAULT now(),
  modified_by  text,
  modified_on  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdu_staff_hrm_pk PRIMARY KEY (user_id),
  CONSTRAINT hdu_staff_hrm_f1 FOREIGN KEY (user_id) REFERENCES auth."user" ("id"),
  CONSTRAINT hdu_staff_hrm_f2 FOREIGN KEY (linked_by) REFERENCES auth."user" ("id"),
  CONSTRAINT hdu_staff_hrm_c1 CHECK (employee_id > 0)
);
CREATE UNIQUE INDEX hdu_staff_hrm_u1 ON hdu_staff_hrm (employee_id);
CREATE INDEX hdu_staff_hrm_i1 ON hdu_staff_hrm (linked_by);
COMMENT ON INDEX hdu_staff_hrm_u1 IS 'Один сотрудник Verifix привязан к одному сотруднику портала';
COMMENT ON INDEX hdu_staff_hrm_i1 IS 'Внешний ключ: кто привязал';
COMMENT ON TABLE hdu_staff_hrm IS 'Привязка сотрудника портала к сотруднику HRM Verifix (INT1-6, решение 0436)';
COMMENT ON COLUMN hdu_staff_hrm.user_id IS 'Сотрудник портала';
COMMENT ON COLUMN hdu_staff_hrm.employee_id IS 'Идентификатор сотрудника в Verifix';
COMMENT ON COLUMN hdu_staff_hrm.linked_by IS 'Администратор, который привязал';
COMMENT ON COLUMN hdu_staff_hrm.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdu_staff_hrm.created_on IS 'Когда привязали. Заполняет база';
COMMENT ON COLUMN hdu_staff_hrm.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdu_staff_hrm.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
CREATE TRIGGER t_hdu_staff_hrm_stamp BEFORE INSERT OR UPDATE ON hdu_staff_hrm FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdu_staff_hrm ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdu_staff_hrm FORCE ROW LEVEL SECURITY;
CREATE POLICY hdu_staff_hrm_internal_select ON hdu_staff_hrm FOR SELECT TO hub_app USING (app.is_internal());
CREATE POLICY hdu_staff_hrm_admin_insert ON hdu_staff_hrm FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() = 'admin' AND linked_by::text = app.user_id());
CREATE POLICY hdu_staff_hrm_admin_delete ON hdu_staff_hrm FOR DELETE TO hub_app USING (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
COMMENT ON POLICY hdu_staff_hrm_internal_select ON hdu_staff_hrm IS 'Привязки читают сотрудники и система';
COMMENT ON POLICY hdu_staff_hrm_admin_insert ON hdu_staff_hrm IS 'Привязку ставит администратор от своего имени';
COMMENT ON POLICY hdu_staff_hrm_admin_delete ON hdu_staff_hrm IS 'Привязку снимает администратор';
GRANT SELECT, INSERT, DELETE ON hdu_staff_hrm TO hub_app;

CREATE TABLE hdu_staff_workdays (
  user_id          uuid        NOT NULL,
  day              date        NOT NULL,
  at_work          boolean     NOT NULL,
  planned_minutes  smallint,
  synced_on        timestamptz NOT NULL DEFAULT now(),
  created_by       text,
  created_on       timestamptz NOT NULL DEFAULT now(),
  modified_by      text,
  modified_on      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdu_staff_workdays_pk PRIMARY KEY (user_id, day),
  CONSTRAINT hdu_staff_workdays_f1 FOREIGN KEY (user_id) REFERENCES auth."user" ("id"),
  CONSTRAINT hdu_staff_workdays_c1 CHECK (planned_minutes IS NULL OR planned_minutes BETWEEN 0 AND 1440)
);
CREATE INDEX hdu_staff_workdays_i1 ON hdu_staff_workdays (day);
COMMENT ON INDEX hdu_staff_workdays_i1 IS 'Отбор дней периода для показателей и очистка старых дней';
COMMENT ON TABLE hdu_staff_workdays IS 'Дни сотрудника на работе или нет по графику Verifix, без причины отсутствия (INT1-6, решение 0436)';
COMMENT ON COLUMN hdu_staff_workdays.user_id IS 'Сотрудник портала';
COMMENT ON COLUMN hdu_staff_workdays.day IS 'День в поясе календаря поддержки';
COMMENT ON COLUMN hdu_staff_workdays.at_work IS 'По графику Verifix сотрудник в этот день работает';
COMMENT ON COLUMN hdu_staff_workdays.planned_minutes IS 'Плановые минуты работы в этот день по графику';
COMMENT ON COLUMN hdu_staff_workdays.synced_on IS 'Когда день сверен с Verifix последний раз';
COMMENT ON COLUMN hdu_staff_workdays.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdu_staff_workdays.created_on IS 'Когда строка создана. Заполняет база';
COMMENT ON COLUMN hdu_staff_workdays.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdu_staff_workdays.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
CREATE TRIGGER t_hdu_staff_workdays_stamp BEFORE INSERT OR UPDATE ON hdu_staff_workdays FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdu_staff_workdays ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdu_staff_workdays FORCE ROW LEVEL SECURITY;
CREATE POLICY hdu_staff_workdays_internal_select ON hdu_staff_workdays FOR SELECT TO hub_app USING (app.is_internal());
CREATE POLICY hdu_staff_workdays_system_write ON hdu_staff_workdays FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
COMMENT ON POLICY hdu_staff_workdays_internal_select ON hdu_staff_workdays IS 'Дни читают сотрудники и система';
COMMENT ON POLICY hdu_staff_workdays_system_write ON hdu_staff_workdays IS 'Дни пишет и удаляет только ночная сверка от имени системы';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdu_staff_workdays TO hub_app;
