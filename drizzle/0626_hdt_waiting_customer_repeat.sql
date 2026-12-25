-- HDT2, Б20 (часть Ж, вопрос 2; FR-TK-15): новый вопрос сотрудника с отметкой "Ждём ответа клиента", когда обращение уже
-- ждёт, начинает отсчёт напоминания и автозакрытия заново. До этого колонку мог сдвинуть только суперпользователь
-- (0516), и вопрос на шестой день не отменял закрытие на седьмой. Теперь её двигает и сотрудник, но только вперёд и
-- только на текущий момент: своё значение триггер не принимает. Система и клиент отсчёт по-прежнему не меняют.
-- Политики, права и триггер прежние, меняется только тело функции.

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION app.hdt_tickets_waiting_customer() RETURNS trigger LANGUAGE plpgsql AS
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
    NEW.waiting_customer_since := CASE WHEN app.actor_type() = 'staff' AND NEW.waiting_customer_since > OLD.waiting_customer_since
                                       THEN greatest(now(), OLD.waiting_customer_since) ELSE OLD.waiting_customer_since END;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdt_tickets_waiting_customer() IS 'Триггер: при входе в "Ждём вашего ответа" ставит waiting_customer_since, при выходе очищает, новый вопрос сотрудника переносит на текущий момент (FR-TK-15, решения 0551 и 0678)';
