-- Веха C0, поток Б (ТЗ 19.9 "доставка событий", 19.15 "поток событий", C-T12; план C0, решение 18; решение 0261):
-- уведомления PostgreSQL для потока событий рабочего места и страницы обращения клиента.
--
-- Изменение обращения посылает NOTIFY hub_tickets с текстом "<вид>:<обращение>:<кому>". Вид: m (сообщение),
-- e (событие истории), c (новое обращение), t (изменение строки обращения), d (состояние доставки в канал),
-- p (присутствие сотрудников). Кому: a (видно клиенту) или s (только сотрудникам: заметка, внутреннее событие,
-- доставка, присутствие). Данных обращения в уведомлении нет, только идентификатор: подписчик проверяет право
-- запросом от своего актора (RLS), а страница сама перечитывает свои данные. Уведомление уходит при фиксации
-- транзакции; одинаковые уведомления одной транзакции база сливает в одно.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION app.hub_notify_ticket() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  v_kind  text;
  v_scope text := 'a';
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'hdt_ticket_messages' THEN
      v_kind := 'm';
      IF NEW.is_internal THEN v_scope := 's'; END IF;
    WHEN 'hdt_ticket_events' THEN
      v_kind := 'e';
      IF NEW.is_internal THEN v_scope := 's'; END IF;
    WHEN 'hdt_tickets' THEN
      v_kind := CASE WHEN TG_OP = 'INSERT' THEN 'c' ELSE 't' END;
      -- Клиенту сигнал только об изменении того, что он видит: статус, тема, видимость, оценка, объединение. Смена
      -- исполнителя, линии, сроков и отметок AI идёт только сотрудникам (проверка C0: побочный канал по времени).
      IF TG_OP = 'UPDATE' AND (NEW.status, NEW.title, NEW.visibility, NEW.csat_score, NEW.merged_into_id)
                              IS NOT DISTINCT FROM (OLD.status, OLD.title, OLD.visibility, OLD.csat_score, OLD.merged_into_id) THEN
        v_scope := 's';
      END IF;
    WHEN 'hdn_outbox' THEN
      IF NEW.thread_id IS NULL OR NEW.ticket_id IS NULL OR NEW.status IS NOT DISTINCT FROM OLD.status THEN
        RETURN NULL;
      END IF;
      v_kind := 'd';
      v_scope := 's';
    WHEN 'hdt_ticket_presence' THEN
      -- Продление своей отметки без смены режима коллегам ничего не меняет: без уведомления (каждые 25 секунд на
      -- каждого сотрудника на обращении уведомления встали бы в общую очередь фиксаций).
      IF TG_OP = 'UPDATE' AND NEW.mode IS NOT DISTINCT FROM OLD.mode AND OLD.expires_on > now() THEN
        RETURN NULL;
      END IF;
      v_kind := 'p';
      v_scope := 's';
    ELSE
      RETURN NULL;
  END CASE;
  PERFORM pg_notify('hub_tickets', v_kind || ':' || NEW.ticket_id::text || ':' || v_scope);
  RETURN NULL;
END
$$;
COMMENT ON FUNCTION app.hub_notify_ticket() IS
  'Триггер: NOTIFY hub_tickets "<вид>:<обращение>:<кому>" для потока событий (веха C0). Только идентификатор обращения, без данных';

CREATE TRIGGER t_hdt_ticket_messages_live AFTER INSERT ON hdt_ticket_messages FOR EACH ROW EXECUTE FUNCTION app.hub_notify_ticket();
CREATE TRIGGER t_hdt_ticket_events_live AFTER INSERT ON hdt_ticket_events FOR EACH ROW EXECUTE FUNCTION app.hub_notify_ticket();
CREATE TRIGGER t_hdt_tickets_live AFTER INSERT OR UPDATE ON hdt_tickets FOR EACH ROW EXECUTE FUNCTION app.hub_notify_ticket();
CREATE TRIGGER t_hdn_outbox_live AFTER UPDATE OF status ON hdn_outbox FOR EACH ROW EXECUTE FUNCTION app.hub_notify_ticket();
CREATE TRIGGER t_hdt_ticket_presence_live AFTER INSERT OR UPDATE ON hdt_ticket_presence FOR EACH ROW EXECUTE FUNCTION app.hub_notify_ticket();
