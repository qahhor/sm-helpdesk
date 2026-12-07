-- Веха C5, поток В (ТЗ 19.8 "Расходы", 19.13 "channel_usage", CH-34, C-T10; план C5, решение 6; решение 0270): учёт
-- платных сообщений WhatsApp по месяцам и категориям. Строку пишет система по состоянию доставки Meta с отметкой
-- "платное" (pricing.billable): число сообщений и оценка расходов по цене категории из настроек на момент доставки.
-- Читает только администратор портала.

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdh_channel_usage (
  usage_id     uuid          NOT NULL DEFAULT uuidv7(),
  account_id   uuid          NOT NULL,
  month        date          NOT NULL,
  category     text          NOT NULL,
  count        integer       NOT NULL DEFAULT 0,
  est_cost     numeric(12,4) NOT NULL DEFAULT 0,
  created_by   text,
  created_on   timestamptz   NOT NULL DEFAULT now(),
  modified_by  text,
  modified_on  timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT hdh_channel_usage_pk PRIMARY KEY (usage_id),
  CONSTRAINT hdh_channel_usage_u1 UNIQUE (account_id, month, category),
  CONSTRAINT hdh_channel_usage_f1 FOREIGN KEY (account_id) REFERENCES hdh_accounts (account_id) ON DELETE CASCADE,
  CONSTRAINT hdh_channel_usage_c1 CHECK (extract(day FROM month) = 1),
  CONSTRAINT hdh_channel_usage_c2 CHECK (category ~ '^[a-z_]+$' AND char_length(category) <= 40),
  CONSTRAINT hdh_channel_usage_c3 CHECK (count >= 0 AND est_cost >= 0)
);

COMMENT ON TABLE hdh_channel_usage IS 'Платные сообщения WhatsApp по месяцам и категориям (C5, CH-34): число и оценка расходов';
COMMENT ON COLUMN hdh_channel_usage.usage_id IS 'Строка учёта';
COMMENT ON COLUMN hdh_channel_usage.account_id IS 'Номер WhatsApp';
COMMENT ON COLUMN hdh_channel_usage.month IS 'Первый день месяца (по UTC)';
COMMENT ON COLUMN hdh_channel_usage.category IS 'Категория Meta в нижнем регистре: service, utility, marketing, authentication';
COMMENT ON COLUMN hdh_channel_usage.count IS 'Платных доставленных сообщений';
COMMENT ON COLUMN hdh_channel_usage.est_cost IS 'Оценка расходов в долларах по цене категории из настроек на момент доставки';
COMMENT ON COLUMN hdh_channel_usage.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdh_channel_usage.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdh_channel_usage.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdh_channel_usage.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdh_channel_usage_u1 ON hdh_channel_usage IS 'Одна строка на номер, месяц и категорию';
COMMENT ON CONSTRAINT hdh_channel_usage_c1 ON hdh_channel_usage IS 'Месяц задаётся первым днём';
COMMENT ON CONSTRAINT hdh_channel_usage_c2 ON hdh_channel_usage IS 'Категория Meta в нижнем регистре';
COMMENT ON CONSTRAINT hdh_channel_usage_c3 ON hdh_channel_usage IS 'Число и расходы не отрицательные';

CREATE TRIGGER t_hdh_channel_usage_stamp
  BEFORE INSERT OR UPDATE ON hdh_channel_usage
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdh_channel_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdh_channel_usage FORCE ROW LEVEL SECURITY;
CREATE POLICY hdh_channel_usage_admin_select ON hdh_channel_usage FOR SELECT TO hub_app
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.staff_role() = 'admin'));
COMMENT ON POLICY hdh_channel_usage_admin_select ON hdh_channel_usage IS 'Учёт расходов читают администратор портала и система';
CREATE POLICY hdh_channel_usage_system_write ON hdh_channel_usage FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
COMMENT ON POLICY hdh_channel_usage_system_write ON hdh_channel_usage IS 'Учёт пишет только система по состояниям доставки';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdh_channel_usage TO hub_app;
