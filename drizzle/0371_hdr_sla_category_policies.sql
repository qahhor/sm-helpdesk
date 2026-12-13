-- Сроки SLA по категории клиента (план SQ1, шаг SQ1-4; решения 0420 и 0424).
--
-- hdr_sla_category_policies: переопределение срока первого ответа и срока решения общих сроков (hdr_sla_policies) для
-- организаций категории A-D. Строки нет: действует общий срок приоритета, поэтому до настройки ничего не меняется.
-- Режим отсчёта (рабочее время или круглосуточно) и календарь берутся из общего срока приоритета. Справочник без
-- данных клиентов: читают те же акторы, что общие сроки (сроки обращения пересчитываются и в транзакции клиента),
-- меняет только администратор портала.
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdr_sla_category_policies (
  category               text        NOT NULL,
  priority               text        NOT NULL,
  first_response_minutes integer     NOT NULL,
  resolution_minutes     integer,
  resolution_days        integer,
  created_by             text,
  created_on             timestamptz NOT NULL DEFAULT now(),
  modified_by            text,
  modified_on            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdr_sla_category_policies_pk PRIMARY KEY (category, priority),
  CONSTRAINT hdr_sla_category_policies_c1 CHECK (category IN ('A', 'B', 'C', 'D')),
  CONSTRAINT hdr_sla_category_policies_c2 CHECK (priority IN ('p1', 'p2', 'p3', 'p4')),
  CONSTRAINT hdr_sla_category_policies_c3 CHECK (first_response_minutes > 0),
  CONSTRAINT hdr_sla_category_policies_c4 CHECK ((resolution_minutes IS NULL) <> (resolution_days IS NULL)),
  CONSTRAINT hdr_sla_category_policies_c5 CHECK (resolution_minutes IS NULL OR resolution_minutes > 0),
  CONSTRAINT hdr_sla_category_policies_c6 CHECK (resolution_days IS NULL OR resolution_days > 0)
);

COMMENT ON TABLE hdr_sla_category_policies IS 'Сроки SLA для категории клиента A-D вместо общих сроков приоритета (план SQ1, решение 0424). Нет строки: общий срок';
COMMENT ON COLUMN hdr_sla_category_policies.category IS 'Категория организации-клиента: A, B, C или D';
COMMENT ON COLUMN hdr_sla_category_policies.priority IS 'Приоритет обращения: p1-p4';
COMMENT ON COLUMN hdr_sla_category_policies.first_response_minutes IS 'Срок первого ответа в минутах';
COMMENT ON COLUMN hdr_sla_category_policies.resolution_minutes IS 'Срок решения в минутах; задан либо он, либо срок в рабочих днях';
COMMENT ON COLUMN hdr_sla_category_policies.resolution_days IS 'Срок решения в рабочих днях; задан либо он, либо срок в минутах';
COMMENT ON COLUMN hdr_sla_category_policies.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdr_sla_category_policies.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdr_sla_category_policies.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdr_sla_category_policies.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdr_sla_category_policies_c4 ON hdr_sla_category_policies IS 'Срок решения задан ровно одним способом: минутами или рабочими днями';

CREATE TRIGGER t_hdr_sla_category_policies_stamp
  BEFORE INSERT OR UPDATE ON hdr_sla_category_policies
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdr_sla_category_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdr_sla_category_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY hdr_sla_category_policies_actor_select ON hdr_sla_category_policies FOR SELECT TO hub_app
  USING (app.actor_type() IN ('client', 'staff', 'system', 'agent'));
CREATE POLICY hdr_sla_category_policies_admin_insert ON hdr_sla_category_policies FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
CREATE POLICY hdr_sla_category_policies_admin_update ON hdr_sla_category_policies FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() = 'admin')
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
CREATE POLICY hdr_sla_category_policies_admin_delete ON hdr_sla_category_policies FOR DELETE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
COMMENT ON POLICY hdr_sla_category_policies_actor_select ON hdr_sla_category_policies IS 'Сроки по категории читают клиент, сотрудник, система и AI-сотрудник, как общие сроки. Посетителю закрыты';
COMMENT ON POLICY hdr_sla_category_policies_admin_insert ON hdr_sla_category_policies IS 'Сроки по категории задаёт только администратор портала';
COMMENT ON POLICY hdr_sla_category_policies_admin_update ON hdr_sla_category_policies IS 'Сроки по категории меняет только администратор портала';
COMMENT ON POLICY hdr_sla_category_policies_admin_delete ON hdr_sla_category_policies IS 'Снять срок категории (вернуть общий) может только администратор портала';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdr_sla_category_policies TO hub_app;
