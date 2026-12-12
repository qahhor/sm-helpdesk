-- Правка статьи вдвоём, шаг 1 (план EXT1-4, шаг 4c, KX-5; решение 0346). Кто открыл черновик статьи на языке и какой
-- блок верхнего уровня он сейчас правит. Строка живёт, пока редактор шлёт сигнал (минута после сигнала, EDITOR_TTL_MS). Блокировка всей статьи (hdk_draft_locks) остаётся: её держит первый автор, перевод и
-- публикация идут под ней. Второй автор, у которого есть живая строка здесь, пишет в тот же черновик: запись
-- сохраняется по блокам с проверкой блока (код, src/modules/hdk/core/coedit.ts), чужой занятый блок не меняется.
--
-- Кто что может:
-- - сотрудник с уровнем 1 в пространстве статьи читает, кто в статье (имена на экране);
-- - автор (уровень 2) заводит, продлевает и удаляет только свою строку;
-- - клиент, посетитель, AI-сотрудник и система политик не имеют (система строку не читает: уборки нет, истёкшая строка
--   ничего не держит, при следующем входе автор её обновляет).
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_draft_editors (
  article_id  uuid        NOT NULL,
  locale      text        NOT NULL,
  user_id     uuid        NOT NULL,
  block_id    text,
  co_author   boolean     NOT NULL DEFAULT false,
  seen_on     timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  -- Индекс первичного ключа покрывает внешний ключ статьи.
  CONSTRAINT hdk_draft_editors_pk PRIMARY KEY (article_id, locale, user_id),
  CONSTRAINT hdk_draft_editors_f1 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id) ON DELETE CASCADE,
  CONSTRAINT hdk_draft_editors_f2 FOREIGN KEY (user_id) REFERENCES auth."user" ("id") ON DELETE CASCADE,
  CONSTRAINT hdk_draft_editors_c1 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_draft_editors_c2 CHECK (block_id IS NULL OR block_id ~ '^[A-Za-z0-9_-]{8,40}$'),
  CONSTRAINT hdk_draft_editors_c3 CHECK (expires_at <= seen_on + interval '5 minutes')
);

CREATE INDEX hdk_draft_editors_i1 ON hdk_draft_editors (user_id);

COMMENT ON TABLE hdk_draft_editors IS 'Кто открыл черновик статьи на языке и какой блок правит (KX-5, решение 0346). Клиенту, посетителю и AI-сотруднику закрыто';
COMMENT ON COLUMN hdk_draft_editors.article_id IS 'Статья';
COMMENT ON COLUMN hdk_draft_editors.locale IS 'Язык черновика: ru, uz, en';
COMMENT ON COLUMN hdk_draft_editors.user_id IS 'Сотрудник в редакторе';
COMMENT ON COLUMN hdk_draft_editors.block_id IS 'Блок верхнего уровня (attrs.id), который сотрудник сейчас правит; другие этот блок не меняют. Пусто: блок не занят';
COMMENT ON COLUMN hdk_draft_editors.co_author IS 'Сотрудник нажал "Править вместе": пишет в черновик при чужой блокировке статьи. Ложь: держатель или зритель, присутствие без права записи в обход блокировки';
COMMENT ON COLUMN hdk_draft_editors.seen_on IS 'Последний сигнал редактора';
COMMENT ON COLUMN hdk_draft_editors.expires_at IS 'Когда строка перестаёт действовать без сигнала: 2 минуты после последнего';
COMMENT ON COLUMN hdk_draft_editors.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_draft_editors.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_draft_editors.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_draft_editors.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_draft_editors_f2 ON hdk_draft_editors IS 'Сотрудник: учётная запись';
COMMENT ON CONSTRAINT hdk_draft_editors_c2 ON hdk_draft_editors IS 'Блок: идентификатор блока документа (BLOCK_ID)';
COMMENT ON CONSTRAINT hdk_draft_editors_c3 ON hdk_draft_editors IS 'Срок не дальше 5 минут от сигнала, как у блокировки черновика';
COMMENT ON INDEX hdk_draft_editors_i1 IS 'Внешний ключ сотрудника';

CREATE TRIGGER t_hdk_draft_editors_stamp
  BEFORE INSERT OR UPDATE ON hdk_draft_editors
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdk_draft_editors ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_draft_editors FORCE ROW LEVEL SECURITY;

CREATE POLICY hdk_draft_editors_staff_select ON hdk_draft_editors FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 1));
CREATE POLICY hdk_draft_editors_author_insert ON hdk_draft_editors FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND user_id::text = app.user_id() AND app.kb_article_at(article_id, 2));
CREATE POLICY hdk_draft_editors_author_update ON hdk_draft_editors FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND user_id::text = app.user_id() AND app.kb_article_at(article_id, 2))
  WITH CHECK (app.actor_type() = 'staff' AND user_id::text = app.user_id() AND app.kb_article_at(article_id, 2));
CREATE POLICY hdk_draft_editors_own_delete ON hdk_draft_editors FOR DELETE TO hub_app
  USING (app.actor_type() = 'staff' AND user_id::text = app.user_id());
-- Владелец читает строки в функции SECURITY DEFINER app.kb_draft_locked_by_other (FORCE RLS действует и на него).
CREATE POLICY hdk_draft_editors_owner_select ON hdk_draft_editors FOR SELECT TO hub_owner USING (true);
COMMENT ON POLICY hdk_draft_editors_staff_select ON hdk_draft_editors IS 'Кто в статье, видит сотрудник, которому видна статья (уровень 1 в её пространстве)';
COMMENT ON POLICY hdk_draft_editors_author_insert ON hdk_draft_editors IS 'Свою строку заводит автор (уровень 2) пространства статьи';
COMMENT ON POLICY hdk_draft_editors_author_update ON hdk_draft_editors IS 'Свою строку продлевает и меняет блок автор пространства статьи';
COMMENT ON POLICY hdk_draft_editors_own_delete ON hdk_draft_editors IS 'Сотрудник удаляет свою строку (вышел из редактора)';
COMMENT ON POLICY hdk_draft_editors_owner_select ON hdk_draft_editors IS 'Владелец читает строки в функции SECURITY DEFINER app.kb_draft_locked_by_other';

GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_draft_editors TO hub_app;

-- Запись черновика при живой чужой блокировке (0149, 0172): соавтор (co_author) с живой строкой в hdk_draft_editors
-- пишет в черновик. Строка держателя без отметки соавтора права не даёт: потерявший блокировку не пишет. Остальное как в 0172.
CREATE OR REPLACE FUNCTION app.kb_draft_locked_by_other(article uuid, loc text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() = 'staff' AND app.kb_article_seen(article)
     AND EXISTS (SELECT 1 FROM public.hdk_draft_locks l
                  WHERE l.article_id = article AND l.locale = loc AND l.expires_at >= now() AND l.user_id::text IS DISTINCT FROM app.user_id())
     AND NOT EXISTS (SELECT 1 FROM public.hdk_draft_editors e
                      WHERE e.article_id = article AND e.locale = loc AND e.expires_at >= now() AND e.co_author AND e.user_id::text = app.user_id())
$$;
COMMENT ON FUNCTION app.kb_draft_locked_by_other(uuid, text) IS 'Истина, если черновик статьи на языке держит живой блокировкой другой сотрудник, а сотрудник запроса не соавтор с живой строкой в hdk_draft_editors (решение 0346). Для системы, клиента, посетителя и AI-сотрудника ложь';

-- Вкладки и колонки (EXT1-4b, решение 0345) в сборке копии читателям из базы (0169): название вкладки своим текстовым
-- блоком, как заголовок сворачиваемого блока (textBlocks в src/modules/hdk/checks.ts), и выведенные идентификаторы узлов
-- вкладок и колонок в подставленном блоке (ID_NODE_TYPES в src/modules/hdk/doc-rules.ts). Без этого триггер
-- t_hdk_published_content_guard отклонил бы открытую копию статьи с вкладками.
CREATE OR REPLACE FUNCTION app.kb_doc_texts(node jsonb) RETURNS text[] LANGUAGE plpgsql IMMUTABLE AS
$$
DECLARE
  kind text;
  has_id boolean;
  out text[] := '{}';
  child jsonb;
  n bigint;
BEGIN
  IF jsonb_typeof(node) IS DISTINCT FROM 'object' THEN
    RETURN out;
  END IF;
  kind := node ->> 'type';
  has_id := jsonb_typeof(node -> 'attrs' -> 'id') = 'string';
  IF kind = 'codeBlock' AND has_id THEN
    RETURN ARRAY[app.kb_doc_plain(node -> 'content')];
  END IF;
  IF kind IN ('details', 'tab') AND has_id THEN
    out := ARRAY[app.kb_doc_plain(node -> 'content' -> 0 -> 'content')];
    FOR child, n IN SELECT c.value, c.n FROM jsonb_array_elements(CASE WHEN jsonb_typeof(node -> 'content') = 'array' THEN node -> 'content' ELSE '[]'::jsonb END) WITH ORDINALITY AS c(value, n) LOOP
      IF n > 1 THEN
        out := out || app.kb_doc_texts(child);
      END IF;
    END LOOP;
    RETURN out;
  END IF;
  IF kind = 'image' AND has_id AND jsonb_typeof(node -> 'attrs' -> 'caption') = 'string' THEN
    out := out || (node -> 'attrs' ->> 'caption');
  END IF;
  IF kind = 'video' AND has_id AND jsonb_typeof(node -> 'attrs' -> 'title') = 'string' THEN
    out := out || (node -> 'attrs' ->> 'title');
  END IF;
  IF kind IN ('paragraph', 'heading') AND has_id THEN
    RETURN out || (SELECT coalesce(string_agg(CASE WHEN c.value ->> 'type' = 'hardBreak' THEN E'\n' ELSE coalesce(c.value ->> 'text', '') END, '' ORDER BY c.n), '')
                     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(node -> 'content') = 'array' THEN node -> 'content' ELSE '[]'::jsonb END) WITH ORDINALITY AS c(value, n));
  END IF;
  FOR child IN SELECT c.value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(node -> 'content') = 'array' THEN node -> 'content' ELSE '[]'::jsonb END) WITH ORDINALITY AS c(value, n) ORDER BY c.n LOOP
    out := out || app.kb_doc_texts(child);
  END LOOP;
  RETURN out;
END
$$;
COMMENT ON FUNCTION app.kb_doc_texts(jsonb) IS 'Текстовые блоки узла документа по порядку обхода, как textBlocks в src/modules/hdk/checks.ts';

CREATE OR REPLACE FUNCTION app.kb_with_derived_ids(node jsonb, outer_id text) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS
$$
DECLARE
  out jsonb;
BEGIN
  IF jsonb_typeof(node) = 'array' THEN
    RETURN coalesce((SELECT jsonb_agg(app.kb_with_derived_ids(c.value, outer_id) ORDER BY c.n) FROM jsonb_array_elements(node) WITH ORDINALITY AS c(value, n)), '[]'::jsonb);
  END IF;
  IF jsonb_typeof(node) IS DISTINCT FROM 'object' THEN
    RETURN node;
  END IF;
  out := coalesce((SELECT jsonb_object_agg(e.key, app.kb_with_derived_ids(e.value, outer_id)) FROM jsonb_each(node) AS e), '{}'::jsonb);
  IF out ->> 'type' IN ('heading', 'paragraph', 'bulletList', 'orderedList', 'step', 'callout', 'table', 'image', 'reusableBlock', 'video', 'codeBlock', 'details', 'articleLink', 'tabs', 'tab', 'columns')
     AND jsonb_typeof(out -> 'attrs') = 'object' AND jsonb_typeof(out -> 'attrs' -> 'id') = 'string' THEN
    out := jsonb_set(out, '{attrs,id}', to_jsonb(app.kb_derived_node_id(outer_id, out -> 'attrs' ->> 'id')));
  END IF;
  RETURN out;
END
$$;
COMMENT ON FUNCTION app.kb_with_derived_ids(jsonb, text) IS 'Узлы блока с выведенными идентификаторами (ID_NODE_TYPES в src/modules/hdk/doc-rules.ts)';
