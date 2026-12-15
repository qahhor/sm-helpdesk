-- HDT1 часть Б, пункт Б2 (FR-TK-15, решение 0551): напоминание и автозакрытие "Ждём вашего ответа" считаются от входа в
-- этот статус. Раньше отсчёт шёл от sla_paused_on, а смена приоритета на паузе переносит sla_paused_on на момент смены
-- (решение 0320): напоминание приходило второй раз, автозакрытие сдвигалось. Отдельная колонка ставится базой при входе
-- в "Ждём вашего ответа" и очищается при выходе, как очистка итога (0508): путей смены статуса больше десяти.
-- Момент входа: новое значение sla_paused_on, если его пишет то же обновление (пересчёт сроков пишет статус и паузу
-- одной строкой, время паузы берётся по событию статуса), иначе now(). Явно менять колонку может только суперпользователь
-- (тесты, перенос данных); остальным триггер возвращает прежнее значение. Политики и права не меняются.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdt_tickets ADD COLUMN waiting_customer_since timestamptz;
COMMENT ON COLUMN hdt_tickets.waiting_customer_since IS 'С какого момента обращение в "Ждём вашего ответа": от него напоминание и автозакрытие (FR-TK-15, решение 0551). Ставит база';

CREATE FUNCTION app.hdt_tickets_waiting_customer() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.status = 'waiting_customer' AND OLD.status IS DISTINCT FROM 'waiting_customer' THEN
    IF NEW.waiting_customer_since IS DISTINCT FROM OLD.waiting_customer_since AND current_setting('is_superuser') = 'on' THEN
      RETURN NEW;
    END IF;
    NEW.waiting_customer_since := CASE WHEN NEW.sla_paused_on IS DISTINCT FROM OLD.sla_paused_on AND NEW.sla_paused_on IS NOT NULL
                                       THEN NEW.sla_paused_on ELSE now() END;
  ELSIF NEW.status IS DISTINCT FROM 'waiting_customer' THEN
    NEW.waiting_customer_since := NULL;
  ELSIF current_setting('is_superuser') <> 'on' THEN
    NEW.waiting_customer_since := OLD.waiting_customer_since;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdt_tickets_waiting_customer() IS 'Триггер: при входе в "Ждём вашего ответа" ставит waiting_customer_since, при выходе очищает (FR-TK-15, решение 0551)';

CREATE TRIGGER t_hdt_tickets_waiting_customer
  BEFORE UPDATE OF status, sla_paused_on, waiting_customer_since ON hdt_tickets
  FOR EACH ROW EXECUTE FUNCTION app.hdt_tickets_waiting_customer();

UPDATE hdt_tickets SET waiting_customer_since = coalesce(sla_paused_on, modified_on) WHERE status = 'waiting_customer';

