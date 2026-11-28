-- Отметка сотрудника "ответ уже был в знаниях" (план W9, задача 4; ответ владельца на вопрос 2 плана от 28.11.2026;
-- решение 0184): признак (г) второго числа решения ТЗ 83 в сводке пилота. Три колонки в конце таблицы обращений:
-- решение, которым можно было ответить, кто и когда поставил отметку. Отметку ставит и снимает сотрудник, который ведёт
-- обращения, по существующей политике hdt_tickets_internal_write; политики RLS не меняются. Клиент колонки не меняет
-- (перечень разрешённых колонок триггера app.hdt_tickets_client_guard их не содержит) и не получает: запросы клиента
-- их не выбирают (STAFF_ONLY_TICKET_COLUMNS модуля hdt). Что решение для клиентов и опубликовано раньше обращения,
-- проверяет модуль hdt при отметке; база держит колонки вместе и автора отметки.

ALTER TABLE hdt_tickets ADD COLUMN knowledge_article_id uuid;
ALTER TABLE hdt_tickets ADD COLUMN knowledge_marked_by uuid;
ALTER TABLE hdt_tickets ADD COLUMN knowledge_marked_on timestamptz;
ALTER TABLE hdt_tickets ADD CONSTRAINT hdt_tickets_f8 FOREIGN KEY (knowledge_article_id) REFERENCES hdk_articles (article_id);
ALTER TABLE hdt_tickets ADD CONSTRAINT hdt_tickets_c23
  CHECK ((knowledge_article_id IS NULL) = (knowledge_marked_by IS NULL) AND (knowledge_article_id IS NULL) = (knowledge_marked_on IS NULL));
COMMENT ON COLUMN hdt_tickets.knowledge_article_id IS 'Решение для клиентов, опубликованное до создания обращения, которым уже можно было ответить: отметка сотрудника (решение ТЗ 83, решение 0184). Внутреннее: клиенту не отдаётся';
COMMENT ON COLUMN hdt_tickets.knowledge_marked_by IS 'Сотрудник, который поставил отметку "ответ уже был в знаниях"';
COMMENT ON COLUMN hdt_tickets.knowledge_marked_on IS 'Когда поставлена отметка "ответ уже был в знаниях"; время ставит база';
COMMENT ON CONSTRAINT hdt_tickets_f8 ON hdt_tickets IS 'Отметка "ответ уже был в знаниях" ссылается на статью базы знаний';
COMMENT ON CONSTRAINT hdt_tickets_c23 ON hdt_tickets IS 'Решение отметки "ответ уже был в знаниях", её автор и время заполняются вместе';

-- Индекс внешнего ключа частичный: отметка есть у немногих обращений, обычное обращение в индекс не входит и его
-- обновление индекс не пишет (как hdt_tickets_i28). Строится в транзакции миграции вместе с колонками: по пустой
-- колонке строить почти нечего, но таблица прочитывается целиком под блокировкой записи (решение 0184, цена).
CREATE INDEX hdt_tickets_i29 ON hdt_tickets (knowledge_article_id) WHERE knowledge_article_id IS NOT NULL;
COMMENT ON INDEX hdt_tickets_i29 IS 'Внешний ключ: решение отметки "ответ уже был в знаниях"; только отмеченные обращения';

-- Сотрудник ставит отметку только от своего имени, время ставит база. Клиенту изменение отметки закрывает триггер
-- app.hdt_tickets_client_guard. Система (обезличивание, объединение) колонки не трогает, но и не ограничена здесь.
CREATE FUNCTION app.hdt_tickets_knowledge_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.knowledge_article_id IS NOT NULL OR NEW.knowledge_marked_by IS NOT NULL OR NEW.knowledge_marked_on IS NOT NULL THEN
      RAISE EXCEPTION 'Обращение: отметку "ответ уже был в знаниях" при создании задать нельзя' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.knowledge_article_id, NEW.knowledge_marked_by, NEW.knowledge_marked_on) IS NOT DISTINCT FROM (OLD.knowledge_article_id, OLD.knowledge_marked_by, OLD.knowledge_marked_on) THEN
    RETURN NEW;
  END IF;
  IF app.actor_type() = 'client' THEN
    RAISE EXCEPTION 'Обращение: отметку "ответ уже был в знаниях" ставит только сотрудник' USING ERRCODE = '42501';
  END IF;
  IF app.actor_type() = 'staff' THEN
    IF NEW.knowledge_marked_by IS NOT NULL AND NEW.knowledge_marked_by IS DISTINCT FROM app.user_uuid() THEN
      RAISE EXCEPTION 'Обращение: отметку "ответ уже был в знаниях" сотрудник ставит только от своего имени' USING ERRCODE = '42501';
    END IF;
    IF NEW.knowledge_article_id IS NOT NULL THEN
      NEW.knowledge_marked_on := now();
    END IF;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdt_tickets_knowledge_guard() IS
  'Триггер: отметку "ответ уже был в знаниях" не задают при создании, клиент её не меняет, сотрудник ставит только от своего имени; время ставит база';

CREATE TRIGGER t_hdt_tickets_knowledge_guard
  BEFORE INSERT OR UPDATE ON hdt_tickets
  FOR EACH ROW EXECUTE FUNCTION app.hdt_tickets_knowledge_guard();
COMMENT ON TRIGGER t_hdt_tickets_knowledge_guard ON hdt_tickets IS 'Проверка отметки "ответ уже был в знаниях": автор и время';
