-- KB-33, остаток (план docs/plans/KB33.md, решение 0315): ручной порядок статей в разделе. Порядок хранит статья
-- (section_position) и каскадом копия для читателей hdk_published, как раздел (section_key, миграция 0145): клиент и
-- посетитель читают порядок только из копии. Существующие строки получают 0 и не переписываются: читатель сортирует по
-- позиции, затем по заголовку и номеру, поэтому до первой перестановки порядок прежний.
--
-- Триггер t_hdk_articles_order держит два правила на всех путях записи (создание черновика, редактор, массовый перенос,
-- распределение kb:distribute, смена аудитории триггером t_hdk_articles_assign_space, импорт):
--   1. новая статья и статья, сменившая раздел, встают в конец раздела (позиция больше всех в разделе, без раздела 0);
--   2. позицию в том же разделе меняет только управляющий пространством (уровень 5) и система, иначе отказ 42501.
-- Триггер сравнивает старое и новое значение, а не список колонок: раздел меняет и t_hdk_articles_assign_space внутри
-- изменения аудитории. Имя по алфавиту после assign_space и move_guard и до stamp: позиция ставится после переноса и
-- до отметок правки. Отметки правки (app.hdk_articles_stamp) перестановку правкой не считают: иначе сдвинулись бы дата
-- "Обновлено", сортировка списка статей и выдача AI-сотруднику.
--
-- Ключ каскада в копию заменяется ключом с позицией. Внешний ключ ставится NOT VALID, проверка прежних строк в
-- 0301_hdk_article_order_validate.sql (правило миграций, решение 0244, B-M1). Политики RLS не меняются.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_articles ADD COLUMN section_position integer NOT NULL DEFAULT 0;
ALTER TABLE hdk_published ADD COLUMN section_position integer NOT NULL DEFAULT 0;
COMMENT ON COLUMN hdk_articles.section_position IS 'Место статьи в разделе (KB-33): по возрастанию, при равных по заголовку и номеру. Новая и перенесённая статья встают в конец (триггер t_hdk_articles_order), переставляет управляющий пространством';
COMMENT ON COLUMN hdk_published.section_position IS 'Место статьи в разделе для читателей: следует за статьёй каскадом (hdk_published_f5)';

ALTER TABLE hdk_articles ADD CONSTRAINT hdk_articles_u5 UNIQUE (article_id, space_id, section_key, section_position);
ALTER TABLE hdk_published ADD CONSTRAINT hdk_published_f5 FOREIGN KEY (article_id, space_id, section_key, section_position)
  REFERENCES hdk_articles (article_id, space_id, section_key, section_position) ON UPDATE CASCADE NOT VALID;
ALTER TABLE hdk_published DROP CONSTRAINT hdk_published_f4;
ALTER TABLE hdk_articles DROP CONSTRAINT hdk_articles_u4;
COMMENT ON CONSTRAINT hdk_articles_u5 ON hdk_articles IS 'Цель ключа копии для читателей: пространство, раздел и место в разделе копии всегда равны статье';
COMMENT ON CONSTRAINT hdk_published_f5 ON hdk_published IS 'Пространство, раздел и место в разделе следуют за статьёй каскадом';

CREATE INDEX hdk_articles_i11 ON hdk_articles (space_id, section_id, section_position);
COMMENT ON INDEX hdk_articles_i11 IS 'Конец раздела для новой и перенесённой статьи, список статей раздела у управляющего';

-- Копия при вставке берёт пространство, раздел и место в разделе у статьи.
CREATE OR REPLACE FUNCTION app.hdk_published_space() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.space_id IS NULL THEN
    SELECT a.space_id, a.section_key, a.section_position INTO NEW.space_id, NEW.section_key, NEW.section_position FROM hdk_articles a WHERE a.article_id = NEW.article_id;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_published_space() IS 'Триггер: пространство, раздел и место в разделе новой копии берутся из статьи';

-- Конец раздела считает владелец по всем статьям раздела, а не по видимым актору. Очередь на раздел до конца транзакции:
-- две статьи, одновременно попавшие в раздел, не получают одно место; перестановка (core/spaces.ts) берёт ту же очередь.
CREATE FUNCTION app.kb_article_end_position(space uuid, section uuid) RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  pos integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('hdk.article_order:' || section::text));
  SELECT coalesce(max(a.section_position) + 1, 0) INTO pos FROM public.hdk_articles a WHERE a.space_id = space AND a.section_id = section;
  RETURN pos;
END
$$;
REVOKE ALL ON FUNCTION app.kb_article_end_position(uuid, uuid) FROM PUBLIC;
COMMENT ON FUNCTION app.kb_article_end_position(uuid, uuid) IS 'Место в конце раздела: на единицу больше наибольшего у статей раздела (все статьи, а не видимые актору), в пустом разделе 0. Только для триггера t_hdk_articles_order';

CREATE FUNCTION app.hdk_articles_order() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.section_id IS DISTINCT FROM OLD.section_id OR NEW.space_id IS DISTINCT FROM OLD.space_id THEN
    NEW.section_position := CASE WHEN NEW.section_id IS NULL THEN 0 ELSE app.kb_article_end_position(NEW.space_id, NEW.section_id) END;
  ELSIF NEW.section_position IS DISTINCT FROM OLD.section_position AND app.actor_type() NOT IN ('system', 'none')
        AND NOT (app.actor_type() = 'staff' AND app.kb_level(NEW.space_id) >= 5) THEN
    RAISE EXCEPTION 'Статья: порядок статей в разделе меняет только управляющий пространством' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.hdk_articles_order() FROM PUBLIC;
COMMENT ON FUNCTION app.hdk_articles_order() IS 'Триггер: новая статья и статья, сменившая раздел, встают в конец раздела; место в том же разделе меняет управляющий пространством (уровень 5) или система (KB-33, решение 0315)';

CREATE TRIGGER t_hdk_articles_order
  BEFORE INSERT OR UPDATE ON hdk_articles
  FOR EACH ROW EXECUTE FUNCTION app.hdk_articles_order();

-- Тело из 0173; каскад space_max_audience и перестановка в разделе отметок правки не меняют.
CREATE OR REPLACE FUNCTION app.hdk_articles_stamp() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  probe public.hdk_articles%ROWTYPE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := app.user_id();
    NEW.created_on := now();
  ELSE
    NEW.created_by := OLD.created_by;
    NEW.created_on := OLD.created_on;
    IF NEW.space_max_audience IS DISTINCT FROM OLD.space_max_audience OR NEW.section_position IS DISTINCT FROM OLD.section_position THEN
      probe := NEW;
      probe.space_max_audience := OLD.space_max_audience;
      probe.section_position := OLD.section_position;
      -- Вычисляемая колонка section_key в триггере BEFORE ещё пуста: в сравнение не входит (от section_id она и зависит).
      IF to_jsonb(probe) - 'section_key' = to_jsonb(OLD) - 'section_key' THEN
        -- Изменились только повтор аудитории пространства или место в разделе: это каскад или порядок, а не правка статьи.
        NEW.modified_by := OLD.modified_by;
        NEW.modified_on := OLD.modified_on;
        RETURN NEW;
      END IF;
    END IF;
  END IF;
  NEW.modified_by := app.user_id();
  NEW.modified_on := now();
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_articles_stamp() IS 'Триггер служебных колонок статьи: как app.stamp_row(), но каскад space_max_audience от пространства (hdk_articles_f5) и перестановка в разделе (section_position) не меняют modified_on и modified_by';
