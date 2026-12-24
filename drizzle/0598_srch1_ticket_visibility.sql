-- SRCH1, решение 0640. Видимость и автор входят в фильтр ключа клиента.
-- Изменение нескольких полей за раз по-прежнему ставит в очередь одну строку.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER t_hdt_tickets_search_update ON hdt_tickets;
CREATE TRIGGER t_hdt_tickets_search_update AFTER UPDATE OF title, description, locale, org_id, number, visibility, author_id ON hdt_tickets
  FOR EACH ROW
  WHEN (OLD.title IS DISTINCT FROM NEW.title OR OLD.description IS DISTINCT FROM NEW.description OR OLD.locale IS DISTINCT FROM NEW.locale
        OR OLD.org_id IS DISTINCT FROM NEW.org_id OR OLD.number IS DISTINCT FROM NEW.number
        OR OLD.visibility IS DISTINCT FROM NEW.visibility OR OLD.author_id IS DISTINCT FROM NEW.author_id)
  EXECUTE FUNCTION app.hdc_search_enqueue('ticket', 'ticket_id', 'org_id');
