-- HDN1, часть Е (решение 0562): адреса, которые не принимают письма. Постоянная недоставка (bounce с типом Permanent)
-- или жалоба получателя (complaint) ставят адрес в список, и следующие письма на него не уходят: поставщики почты
-- снижают доверие к отправителю, который пишет на мёртвые адреса и тем, кто нажал "спам". Адрес снимает
-- администратор портала (свежий вход, журнал аудита). Новая таблица без строк: блокировок прежних строк нет.

CREATE TABLE hdn_suppressions (
  address          text        NOT NULL,
  reason           text        NOT NULL,
  detail           text,
  source_outbox_id uuid,
  created_by       text,
  created_on       timestamptz NOT NULL DEFAULT now(),
  modified_by      text,
  modified_on      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdn_suppressions_pk PRIMARY KEY (address),
  CONSTRAINT hdn_suppressions_c1 CHECK (address = lower(address) AND char_length(address) BETWEEN 3 AND 320 AND position('@' IN address) > 1),
  CONSTRAINT hdn_suppressions_c2 CHECK (reason IN ('bounce', 'complaint')),
  CONSTRAINT hdn_suppressions_c3 CHECK (detail IS NULL OR char_length(detail) <= 500)
);
COMMENT ON TABLE hdn_suppressions IS 'Адреса, которые не принимают письма: постоянная недоставка или жалоба. Письма на них не отправляются';
COMMENT ON COLUMN hdn_suppressions.address IS 'Адрес получателя строчными буквами';
COMMENT ON COLUMN hdn_suppressions.reason IS 'Причина: bounce (постоянная недоставка) или complaint (жалоба получателя)';
COMMENT ON COLUMN hdn_suppressions.detail IS 'Текст отказа почтового сервиса, до 500 знаков, адреса в нём скрывает экран';
COMMENT ON COLUMN hdn_suppressions.source_outbox_id IS 'Строка очереди, письмо которой вернулось. Без внешнего ключа: очередь чистится через 30 суток';
COMMENT ON COLUMN hdn_suppressions.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdn_suppressions.created_on IS 'Когда адрес попал в список. Заполняет база';
COMMENT ON COLUMN hdn_suppressions.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdn_suppressions.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
CREATE TRIGGER t_hdn_suppressions_stamp BEFORE INSERT OR UPDATE ON hdn_suppressions FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdn_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdn_suppressions FORCE ROW LEVEL SECURITY;
CREATE POLICY hdn_suppressions_internal_select ON hdn_suppressions FOR SELECT TO hub_app USING (app.is_internal());
CREATE POLICY hdn_suppressions_system_insert ON hdn_suppressions FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdn_suppressions_system_update ON hdn_suppressions FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system')
  WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdn_suppressions_admin_delete ON hdn_suppressions FOR DELETE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
COMMENT ON POLICY hdn_suppressions_internal_select ON hdn_suppressions IS 'Список видят сотрудники и система (отметка "Адрес не принимает письма" в обращении)';
COMMENT ON POLICY hdn_suppressions_system_insert ON hdn_suppressions IS 'Адрес ставит система по событию доставки';
COMMENT ON POLICY hdn_suppressions_system_update ON hdn_suppressions IS 'Повторное событие обновляет причину и текст';
COMMENT ON POLICY hdn_suppressions_admin_delete ON hdn_suppressions IS 'Из списка снимает администратор портала';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdn_suppressions TO hub_app;
