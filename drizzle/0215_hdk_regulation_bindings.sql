-- Привязка регламента к модулю и типу обращения (веха K4, поток Г, задача 11; ТЗ KB-54 строка 4164, 18.8 строка 4429;
-- решение 17 плана K4, решение владельца 0229; решение 0237). Регламент поддержки это внутренняя статья вида
-- regulation; обращение показывает при передаче на вторую линию опубликованный регламент своего модуля и типа, иначе
-- общий регламент типа (модуль пуст). Памятки первой линии этапа 1 (hdr_l1_playbooks) переносит команда
-- hub kb:playbooks-transfer: черновик регламента на каждую памятку и строка привязки с source_playbook_id. Таблица
-- памяток в этом выпуске остаётся (откат на один выпуск, решение 0228). Кто что может:
-- - читает сотрудник, которому видна статья регламента (уровень 1 в её пространстве), и система;
-- - пишет и меняет сотрудник с уровнем 4 в пространстве статьи; журнал kb.regulation_bound пишет код той же
--   транзакцией;
-- - система пишет при переносе памяток;
-- - клиент, посетитель и AI-сотрудник: политик нет, ни одной строки.
-- Привязать можно только статью вида regulation (триггер).

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_regulation_bindings (
  binding_id         uuid        NOT NULL DEFAULT uuidv7(),
  article_id         uuid        NOT NULL,
  module_id          uuid,
  ticket_type        text        NOT NULL,
  source_playbook_id uuid,
  created_by         text,
  created_on         timestamptz NOT NULL DEFAULT now(),
  modified_by        text,
  modified_on        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_regulation_bindings_pk PRIMARY KEY (binding_id),
  CONSTRAINT hdk_regulation_bindings_f1 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id) ON DELETE CASCADE,
  CONSTRAINT hdk_regulation_bindings_f2 FOREIGN KEY (module_id) REFERENCES hdr_product_modules (module_id) ON DELETE CASCADE,
  -- Памятка, из которой перенесён регламент. Удаление памяток в следующем выпуске оставляет привязку без источника.
  CONSTRAINT hdk_regulation_bindings_f3 FOREIGN KEY (source_playbook_id) REFERENCES hdr_l1_playbooks (playbook_id) ON DELETE SET NULL,
  -- Один регламент на модуль и тип; общий регламент типа (модуль пуст) тоже один.
  CONSTRAINT hdk_regulation_bindings_u1 UNIQUE NULLS NOT DISTINCT (module_id, ticket_type),
  -- Памятка переносится один раз: повтор переноса её пропускает.
  CONSTRAINT hdk_regulation_bindings_u2 UNIQUE (source_playbook_id),
  CONSTRAINT hdk_regulation_bindings_c1 CHECK (ticket_type IN ('bug', 'question', 'service_request'))
);

CREATE INDEX hdk_regulation_bindings_i1 ON hdk_regulation_bindings (article_id);
CREATE INDEX hdk_regulation_bindings_i2 ON hdk_regulation_bindings (module_id) WHERE module_id IS NOT NULL;

COMMENT ON TABLE hdk_regulation_bindings IS 'Регламент поддержки для модуля и типа обращения (KB-54): какая внутренняя статья вида regulation показывается в обращении при передаче на вторую линию. Читают сотрудники, которым видна статья, пишет уровень 4 в её пространстве и система при переносе памяток; клиенту, посетителю и AI-сотруднику закрыто';
COMMENT ON COLUMN hdk_regulation_bindings.binding_id IS 'Идентификатор привязки';
COMMENT ON COLUMN hdk_regulation_bindings.article_id IS 'Статья вида regulation. Удаление статьи удаляет привязку';
COMMENT ON COLUMN hdk_regulation_bindings.module_id IS 'Модуль продукта. Пусто: общий регламент типа обращения';
COMMENT ON COLUMN hdk_regulation_bindings.ticket_type IS 'Тип обращения: bug, question, service_request';
COMMENT ON COLUMN hdk_regulation_bindings.source_playbook_id IS 'Памятка первой линии, из которой перенесён регламент (hub kb:playbooks-transfer). Пусто: привязку поставил сотрудник или памятка удалена';
COMMENT ON COLUMN hdk_regulation_bindings.created_by IS 'Кто создал строку. У системы пусто. Заполняет база';
COMMENT ON COLUMN hdk_regulation_bindings.created_on IS 'Когда создана привязка. Заполняет база';
COMMENT ON COLUMN hdk_regulation_bindings.modified_by IS 'Кто изменил привязку последним. Заполняет база';
COMMENT ON COLUMN hdk_regulation_bindings.modified_on IS 'Когда привязка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_regulation_bindings_u1 ON hdk_regulation_bindings IS 'Один регламент на модуль и тип обращения, общий регламент типа тоже один';
COMMENT ON CONSTRAINT hdk_regulation_bindings_u2 ON hdk_regulation_bindings IS 'Памятка переносится один раз; индекс покрывает и внешний ключ памятки';
COMMENT ON CONSTRAINT hdk_regulation_bindings_c1 ON hdk_regulation_bindings IS 'Тип обращения';
COMMENT ON INDEX hdk_regulation_bindings_i1 IS 'Внешний ключ статьи регламента';
COMMENT ON INDEX hdk_regulation_bindings_i2 IS 'Внешний ключ модуля';

CREATE TRIGGER t_hdk_regulation_bindings_stamp
  BEFORE INSERT OR UPDATE ON hdk_regulation_bindings
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- Статья читается под актором вставки: сотруднику с уровнем 4 и системе она видна. Невидимая статья и статья
-- другого вида дают одну и ту же ошибку.
CREATE FUNCTION app.hdk_regulation_bindings_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.hdk_articles a WHERE a.article_id = NEW.article_id AND a.type = 'regulation') THEN
    RAISE EXCEPTION 'Регламент: привязать можно только статью вида regulation' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.source_playbook_id IS DISTINCT FROM OLD.source_playbook_id AND NEW.source_playbook_id IS NOT NULL THEN
    RAISE EXCEPTION 'Регламент: источник привязки не меняется' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_regulation_bindings_guard() IS 'Триггер: привязать можно только статью вида regulation; памятку-источник привязке не подменить';

CREATE TRIGGER t_hdk_regulation_bindings_guard
  BEFORE INSERT OR UPDATE ON hdk_regulation_bindings
  FOR EACH ROW EXECUTE FUNCTION app.hdk_regulation_bindings_guard();

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
-- Чтение через видимую статью: подзапрос к hdk_articles идёт под тем же актором, её политики оставляют сотруднику
-- статьи пространств с уровнем 1 (как hdk_staff_notes, миграция 0153). Запись по уровню 4 в пространстве статьи
-- (app.kb_article_at), система пишет при переносе.
ALTER TABLE hdk_regulation_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_regulation_bindings FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_regulation_bindings_system_all ON hdk_regulation_bindings FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdk_regulation_bindings_staff_select ON hdk_regulation_bindings FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND EXISTS (SELECT 1 FROM hdk_articles a WHERE a.article_id = hdk_regulation_bindings.article_id));
CREATE POLICY hdk_regulation_bindings_publisher_insert ON hdk_regulation_bindings FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 4));
CREATE POLICY hdk_regulation_bindings_publisher_update ON hdk_regulation_bindings FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 4))
  WITH CHECK (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 4));
CREATE POLICY hdk_regulation_bindings_publisher_delete ON hdk_regulation_bindings FOR DELETE TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 4));
COMMENT ON POLICY hdk_regulation_bindings_system_all ON hdk_regulation_bindings IS 'Система читает привязки и пишет их при переносе памяток (hub kb:playbooks-transfer)';
COMMENT ON POLICY hdk_regulation_bindings_staff_select ON hdk_regulation_bindings IS 'Привязку видит сотрудник, которому видна статья регламента (уровень 1 в её пространстве)';
COMMENT ON POLICY hdk_regulation_bindings_publisher_insert ON hdk_regulation_bindings IS 'Привязку ставит сотрудник с уровнем 4 в пространстве статьи регламента';
COMMENT ON POLICY hdk_regulation_bindings_publisher_update ON hdk_regulation_bindings IS 'Привязку меняет сотрудник с уровнем 4 в пространствах прежней и новой статьи';
COMMENT ON POLICY hdk_regulation_bindings_publisher_delete ON hdk_regulation_bindings IS 'Привязку снимает сотрудник с уровнем 4 в пространстве статьи регламента';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_regulation_bindings TO hub_app;
