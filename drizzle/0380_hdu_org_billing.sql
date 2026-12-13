-- Снимок установки клиента из биллинга Smartup (план INT1, шаг INT1-2; решения 0430, 0433).
--
-- hdu_org_billing: одна строка на организацию портала, привязанную к установке (instance) в биллинге Smartup.
-- Привязку ставят и снимают Customer Care и администратор, снимок (состояние, лицензии, версия, дата окончания
-- лицензии, ответственные) пишет сверка: ночная задача или кнопка "Обновить" от имени системы.
-- Денег здесь нет: ни цен лицензий, ни ежемесячной суммы, ни долга (решение 0430, п. 4). Клиент и AI-сотрудник не
-- видят ни одной строки. Таблица предметной области, не идентичности: читается и пишется под ролью hub_app (withActor).
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdu_org_billing (
  org_id               uuid        NOT NULL,
  instance_id          bigint      NOT NULL,
  linked_by            uuid        NOT NULL,
  instance_name        text,
  instance_code        text,
  instance_url         text,
  state_code           text,
  state_name           text,
  category_name        text,
  version_name         text,
  licence_end_on       date,
  server_online        boolean,
  client_person_id     bigint,
  tin                  text,
  sales_manager        text,
  onboarding_manager   text,
  responsible_manager  text,
  activity_types       text,
  licences             jsonb       NOT NULL DEFAULT '[]',
  synced_on            timestamptz,
  sync_error           text,
  created_by           text,
  created_on           timestamptz NOT NULL DEFAULT now(),
  modified_by          text,
  modified_on          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdu_org_billing_pk PRIMARY KEY (org_id),
  CONSTRAINT hdu_org_billing_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations (org_id),
  CONSTRAINT hdu_org_billing_f2 FOREIGN KEY (linked_by) REFERENCES auth."user" ("id"),
  CONSTRAINT hdu_org_billing_c1 CHECK (instance_id > 0),
  CONSTRAINT hdu_org_billing_c2 CHECK (jsonb_typeof(licences) = 'array' AND jsonb_array_length(licences) <= 200),
  CONSTRAINT hdu_org_billing_c3 CHECK (tin IS NULL OR tin ~ '^[0-9]{9,14}$'),
  CONSTRAINT hdu_org_billing_c4 CHECK (sync_error IS NULL OR sync_error ~ '^[a-z0-9_-]{1,60}$'),
  CONSTRAINT hdu_org_billing_c5 CHECK (
    coalesce(length(instance_name), 0) <= 300 AND coalesce(length(instance_code), 0) <= 100 AND coalesce(length(instance_url), 0) <= 500
    AND coalesce(length(state_code), 0) <= 20 AND coalesce(length(state_name), 0) <= 100 AND coalesce(length(category_name), 0) <= 100
    AND coalesce(length(version_name), 0) <= 100 AND coalesce(length(sales_manager), 0) <= 200 AND coalesce(length(onboarding_manager), 0) <= 200
    AND coalesce(length(responsible_manager), 0) <= 200 AND coalesce(length(activity_types), 0) <= 300),
  CONSTRAINT hdu_org_billing_c6 CHECK (client_person_id IS NULL OR client_person_id > 0)
);

CREATE UNIQUE INDEX hdu_org_billing_u1 ON hdu_org_billing (instance_id);
CREATE INDEX hdu_org_billing_i1 ON hdu_org_billing (linked_by);
CREATE INDEX hdu_org_billing_i2 ON hdu_org_billing (synced_on NULLS FIRST);
COMMENT ON INDEX hdu_org_billing_u1 IS 'Одна установка биллинга привязана к одной организации портала';
COMMENT ON INDEX hdu_org_billing_i1 IS 'Внешний ключ: кто привязал';
COMMENT ON INDEX hdu_org_billing_i2 IS 'Ночная сверка берёт сначала давно не сверенные';

COMMENT ON TABLE hdu_org_billing IS 'Снимок установки клиента из биллинга Smartup без денег (INT1-2, решение 0433). Только сотрудникам';
COMMENT ON COLUMN hdu_org_billing.org_id IS 'Организация портала';
COMMENT ON COLUMN hdu_org_billing.instance_id IS 'Идентификатор установки в биллинге Smartup';
COMMENT ON COLUMN hdu_org_billing.linked_by IS 'Сотрудник, который привязал установку';
COMMENT ON COLUMN hdu_org_billing.instance_name IS 'Название установки в биллинге';
COMMENT ON COLUMN hdu_org_billing.instance_code IS 'Код установки в биллинге';
COMMENT ON COLUMN hdu_org_billing.instance_url IS 'Адрес Smartup клиента по биллингу';
COMMENT ON COLUMN hdu_org_billing.state_code IS 'Код состояния установки в биллинге';
COMMENT ON COLUMN hdu_org_billing.state_name IS 'Состояние установки словами биллинга';
COMMENT ON COLUMN hdu_org_billing.category_name IS 'Категория клиента в биллинге (категорию портала не меняет)';
COMMENT ON COLUMN hdu_org_billing.version_name IS 'Версия Smartup по биллингу';
COMMENT ON COLUMN hdu_org_billing.licence_end_on IS 'Дата окончания последней лицензии (дату окончания договора портала не меняет)';
COMMENT ON COLUMN hdu_org_billing.server_online IS 'Сервер клиента в сети по биллингу';
COMMENT ON COLUMN hdu_org_billing.client_person_id IS 'Клиент (юрлицо) установки в Smartup: по нему ищутся задачи клиента в таск-менеджере';
COMMENT ON COLUMN hdu_org_billing.tin IS 'ИНН ответственного клиента по биллингу';
COMMENT ON COLUMN hdu_org_billing.sales_manager IS 'Менеджер продаж Smartup';
COMMENT ON COLUMN hdu_org_billing.onboarding_manager IS 'Менеджер внедрения Smartup';
COMMENT ON COLUMN hdu_org_billing.responsible_manager IS 'Ответственный менеджер Smartup';
COMMENT ON COLUMN hdu_org_billing.activity_types IS 'Виды деятельности клиента по биллингу';
COMMENT ON COLUMN hdu_org_billing.licences IS 'Лицензии и услуги: name, kind, quantity, state. Без цен';
COMMENT ON COLUMN hdu_org_billing.synced_on IS 'Когда снимок сверен с биллингом последний раз';
COMMENT ON COLUMN hdu_org_billing.sync_error IS 'Код последней неудачной сверки; пусто после удачной';
COMMENT ON COLUMN hdu_org_billing.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdu_org_billing.created_on IS 'Когда установку привязали. Заполняет база';
COMMENT ON COLUMN hdu_org_billing.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdu_org_billing.modified_on IS 'Когда строка изменена последний раз. Заполняет база';

CREATE TRIGGER t_hdu_org_billing_stamp
  BEFORE INSERT OR UPDATE ON hdu_org_billing
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdu_org_billing ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdu_org_billing FORCE ROW LEVEL SECURITY;
CREATE POLICY hdu_org_billing_internal_select ON hdu_org_billing FOR SELECT TO hub_app USING (app.is_internal());
CREATE POLICY hdu_org_billing_care_insert ON hdu_org_billing FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('care', 'admin') AND linked_by::text = app.user_id());
CREATE POLICY hdu_org_billing_care_delete ON hdu_org_billing FOR DELETE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care', 'admin'));
CREATE POLICY hdu_org_billing_update ON hdu_org_billing FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.staff_role() IN ('care', 'admin')))
  WITH CHECK (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.staff_role() IN ('care', 'admin')));
COMMENT ON POLICY hdu_org_billing_internal_select ON hdu_org_billing IS 'Снимок читают сотрудники и система. Клиент и AI-сотрудник не читают';
COMMENT ON POLICY hdu_org_billing_care_insert ON hdu_org_billing IS 'Привязку ставят Customer Care и администратор от своего имени';
COMMENT ON POLICY hdu_org_billing_care_delete ON hdu_org_billing IS 'Привязку снимают Customer Care и администратор';
COMMENT ON POLICY hdu_org_billing_update ON hdu_org_billing IS 'Снимок пишет сверка: система или Customer Care и администратор по кнопке "Обновить"';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdu_org_billing TO hub_app;
