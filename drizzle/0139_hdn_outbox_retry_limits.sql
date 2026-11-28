-- Пределы повтора отправки в базе (FR-ADM-08; план W9, задача 1b; находка B7 проверки волны, 28.11.2026; решение 0186
-- п. 5). Политика hdn_outbox_admin_update (0136) пускает администратора вернуть строку failed в очередь, но не
-- проверяет время следующей попытки и возраст строки: одной командой строку можно было увести из вкладки ошибок на
-- годы вперёд, а письмо о сообщении многомесячной давности отправить снова. Строку Telegram, вместо которой уже ушло
-- запасное письмо (hdn_outbox.fallback_for, 0040), повтор доставил бы клиенту вторым уведомлением. Код
-- (retryOutboxTx) делает те же проверки и отвечает кодом ошибки; здесь защита в глубину. Политики RLS не меняются,
-- система триггером не ограничена.

CREATE FUNCTION app.hdn_outbox_retry_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF app.actor_type() <> 'staff' OR NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;
  IF NEW.next_attempt_on > now() + interval '1 minute' THEN
    RAISE EXCEPTION 'Очередь писем: при повторе отправки время попытки не позже чем через минуту' USING ERRCODE = '42501';
  END IF;
  IF OLD.created_on <= now() - interval '7 days' THEN
    RAISE EXCEPTION 'Очередь писем: строку старше 7 суток отправить снова нельзя' USING ERRCODE = '42501';
  END IF;
  -- Запасное письмо принято сервисом или доставлено: клиент уже получил уведомление.
  IF OLD.channel = 'telegram' AND EXISTS (
    SELECT 1 FROM public.hdn_outbox e
     WHERE e.fallback_for = OLD.outbox_id AND (e.sent_on IS NOT NULL OR e.status IN ('sent', 'delivered'))) THEN
    RAISE EXCEPTION 'Очередь писем: вместо этой строки Telegram уже ушло запасное письмо' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdn_outbox_retry_guard() IS
  'Триггер: сотрудник при повторе отправки ставит время попытки не позже чем через минуту, не повторяет строку старше 7 суток и строку Telegram, вместо которой ушло запасное письмо';

CREATE TRIGGER t_hdn_outbox_retry_guard
  BEFORE UPDATE ON hdn_outbox
  FOR EACH ROW EXECUTE FUNCTION app.hdn_outbox_retry_guard();
COMMENT ON TRIGGER t_hdn_outbox_retry_guard ON hdn_outbox IS 'Пределы повтора отправки: время попытки, возраст строки, запасное письмо Telegram (решение 0186)';
