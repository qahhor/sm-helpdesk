-- Заметки для сотрудников к статье (веха K1, задача 7; ТЗ KB-38, 18.8 строка 4366 "Только С"; K-I3 строка 4965;
-- решение 0207). Таблица с префиксом модуля hdk (решение 0188, пункт 8): в ТЗ kb_staff_notes.
--
-- Заметка хранится отдельно от текста статьи: её нет ни в версиях, ни в копии для читателей, ни в индексе поиска, и
-- в модель она не уходит (18.12, строка 4911). Кто что может:
-- - читает сотрудник, которому видна статья (уровень 1 в её пространстве), и система;
-- - пишет сотрудник с уровнем 2 в пространстве статьи; свою заметку он правит и удаляет;
-- - чужую заметку удаляет управляющий (уровень 5), но не переписывает: текст заметки это слова её автора;
-- - клиент, посетитель и AI-сотрудник: политик нет, ни одной строки, ни одной записи.
-- Заметка не переносится к другой статье (триггер).

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_staff_notes (
  note_id     uuid        NOT NULL DEFAULT uuidv7(),
  article_id  uuid        NOT NULL,
  body        text        NOT NULL,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_staff_notes_pk PRIMARY KEY (note_id),
  CONSTRAINT hdk_staff_notes_f1 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id) ON DELETE CASCADE,
  -- Текст без разметки до 5000 знаков, не из одних пробелов.
  CONSTRAINT hdk_staff_notes_c1 CHECK (char_length(body) BETWEEN 1 AND 5000 AND btrim(body) <> '')
);

-- Заметки статьи в хронологии; индекс покрывает и внешний ключ статьи.
CREATE INDEX hdk_staff_notes_i1 ON hdk_staff_notes (article_id, created_on);

COMMENT ON TABLE hdk_staff_notes IS 'Заметки для сотрудников к статье (KB-38). Хранятся отдельно от текста статьи, в копию, индекс и модель не попадают. Читают сотрудники по уровню 1 в пространстве статьи, пишут с уровня 2; клиенту, посетителю и AI-сотруднику закрыто';
COMMENT ON COLUMN hdk_staff_notes.note_id IS 'Идентификатор заметки';
COMMENT ON COLUMN hdk_staff_notes.article_id IS 'Статья. Не меняется; удаление статьи удаляет её заметки';
COMMENT ON COLUMN hdk_staff_notes.body IS 'Текст заметки без разметки, до 5000 знаков';
COMMENT ON COLUMN hdk_staff_notes.created_by IS 'Автор заметки. Заполняет база; по нему решается, кто правит заметку';
COMMENT ON COLUMN hdk_staff_notes.created_on IS 'Когда заметка написана. Заполняет база';
COMMENT ON COLUMN hdk_staff_notes.modified_by IS 'Кто изменил заметку последним. Заполняет база';
COMMENT ON COLUMN hdk_staff_notes.modified_on IS 'Когда заметка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_staff_notes_c1 ON hdk_staff_notes IS 'Текст 1-5000 знаков, не из одних пробелов';
COMMENT ON INDEX hdk_staff_notes_i1 IS 'Заметки статьи в хронологии и внешний ключ статьи';

CREATE TRIGGER t_hdk_staff_notes_stamp
  BEFORE INSERT OR UPDATE ON hdk_staff_notes
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

CREATE FUNCTION app.hdk_staff_notes_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.article_id IS DISTINCT FROM OLD.article_id THEN
    RAISE EXCEPTION 'Заметка: статья заметки не меняется' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_staff_notes_guard() IS 'Триггер: заметка не переносится к другой статье';

CREATE TRIGGER t_hdk_staff_notes_guard
  BEFORE UPDATE ON hdk_staff_notes
  FOR EACH ROW EXECUTE FUNCTION app.hdk_staff_notes_guard();

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
-- Чтение через видимую статью: подзапрос к hdk_articles идёт под тем же актором, её политики оставляют сотруднику
-- статьи пространств с уровнем 1. Запись по уровню в пространстве статьи (app.kb_article_at), только сотрудник:
-- система заметок не пишет. Автор строки created_by ставит триггер app.stamp_row() до проверки политики.
ALTER TABLE hdk_staff_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_staff_notes FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_staff_notes_staff_select ON hdk_staff_notes FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND EXISTS (SELECT 1 FROM hdk_articles a WHERE a.article_id = hdk_staff_notes.article_id));
CREATE POLICY hdk_staff_notes_system_select ON hdk_staff_notes FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_staff_notes_author_insert ON hdk_staff_notes FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 2) AND created_by = app.user_id());
CREATE POLICY hdk_staff_notes_author_update ON hdk_staff_notes FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 2) AND created_by = app.user_id())
  WITH CHECK (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 2) AND created_by = app.user_id());
CREATE POLICY hdk_staff_notes_author_delete ON hdk_staff_notes FOR DELETE TO hub_app
  USING (app.actor_type() = 'staff' AND ((app.kb_article_at(article_id, 2) AND created_by = app.user_id()) OR app.kb_article_at(article_id, 5)));
COMMENT ON POLICY hdk_staff_notes_staff_select ON hdk_staff_notes IS 'Заметки видит сотрудник, которому видна статья (уровень 1 в её пространстве)';
COMMENT ON POLICY hdk_staff_notes_system_select ON hdk_staff_notes IS 'Система читает заметки (проверки, уборка); в модель их не передаёт';
COMMENT ON POLICY hdk_staff_notes_author_insert ON hdk_staff_notes IS 'Заметку пишет сотрудник с уровнем 2 в пространстве статьи, от своего имени';
COMMENT ON POLICY hdk_staff_notes_author_update ON hdk_staff_notes IS 'Свою заметку правит её автор с уровнем 2 в пространстве статьи';
COMMENT ON POLICY hdk_staff_notes_author_delete ON hdk_staff_notes IS 'Свою заметку удаляет автор с уровнем 2, чужую управляющий (уровень 5 в пространстве статьи)';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_staff_notes TO hub_app;
