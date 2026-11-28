-- Повтор отправки из очереди писем (FR-ADM-08; план W9, задача 1b, решение 4; согласование владельца 28.11.2026,
-- решение 0186). Администратор портала возвращает в очередь письмо, которое не ушло: строка failed, которую почтовый
-- сервис так и не принял (sent_on пусто), становится queued с нулём попыток, дальше её отправляет фоновая задача как
-- обычно. Письмо, принятое сервисом и потом отклонённое или с жалобой, не повторяется: повтор жалобы вредит адресу
-- отправителя, а сервис по тому же ключу идемпотентности (outbox_id) сутки отдаёт прежний ответ без отправки.
-- Существующие политики hdn_outbox не меняются: отправку и статусы по-прежнему ведёт система.

CREATE POLICY hdn_outbox_admin_update ON hdn_outbox FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() = 'admin' AND status = 'failed' AND sent_on IS NULL)
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() = 'admin' AND status = 'queued' AND attempts = 0);
COMMENT ON POLICY hdn_outbox_admin_update ON hdn_outbox IS 'Повтор отправки: администратор переводит не принятое сервисом письмо из failed в queued с нулём попыток';

-- Политика ограничивает строки и итоговый статус, но не колонки. Сотрудник меняет в строке только статус, попытки и
-- время следующей попытки: получатель, шаблон, данные письма и сведения об отправке остаются как были.
CREATE FUNCTION app.hdn_outbox_staff_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  v_editable CONSTANT text[] := ARRAY['status', 'attempts', 'next_attempt_on', 'modified_by', 'modified_on'];
BEGIN
  IF app.actor_type() = 'staff' AND (to_jsonb(NEW) - v_editable) IS DISTINCT FROM (to_jsonb(OLD) - v_editable) THEN
    RAISE EXCEPTION 'Очередь писем: при повторе отправки меняются только статус, попытки и время попытки' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdn_outbox_staff_guard() IS 'Триггер: сотрудник меняет в строке очереди только статус, попытки и время следующей попытки (повтор отправки)';
CREATE TRIGGER t_hdn_outbox_staff_guard
  BEFORE UPDATE ON hdn_outbox
  FOR EACH ROW EXECUTE FUNCTION app.hdn_outbox_staff_guard();
