-- HDT1 часть Б, пункт Б1 (FR-AG-09): открытое заново обращение не несёт итог прежнего закрытия. Раньше итог, версия
-- исправления и даты решения и закрытия оставались после повторного открытия: после автозакрытия из "Ждём вашего
-- ответа" обращение считалось решённым со старым временем, итог "Вопрос снят клиентом" прятал оценку. Путей выхода из
-- "Решено" и "Закрыто" пять (сотрудник, клиент в портале, ответ клиента из канала, ответ Теза, правило), поэтому
-- очистку делает база, как снятие просьбы закрыть (0303). Срабатывает после защитных триггеров по имени: клиент сам
-- эти колонки не меняет, их меняет база. Сроки SLA от этих колонок не зависят (пауза считается по событиям статуса).
-- Политики и права не меняются.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION app.hdt_tickets_reopen_clear() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF OLD.status IN ('resolved', 'closed') AND NEW.status NOT IN ('resolved', 'closed') THEN
    NEW.resolution_type := NULL;
    NEW.resolved_version := NULL;
    NEW.resolved_on := NULL;
    NEW.closed_on := NULL;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdt_tickets_reopen_clear() IS 'Триггер: при выходе из "Решено" или "Закрыто" очищает итог, версию и даты решения и закрытия (FR-AG-09, решение 0550)';

CREATE TRIGGER t_hdt_tickets_reopen_clear
  BEFORE UPDATE OF status ON hdt_tickets
  FOR EACH ROW EXECUTE FUNCTION app.hdt_tickets_reopen_clear();
