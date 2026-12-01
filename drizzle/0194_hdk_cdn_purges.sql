-- Веха K3 "Чтение", поток Г, задача Г1 (ТЗ 18.10 "Кеш", K-T4; решение 11 плана K3; решения 0229 п. 4 и 0233): очередь
-- сброса кеша Cloudflare для открытой справки.
--
-- Очередь пишет база. Публикация, срочная правка, публикация по дате, архив, сужение аудитории, перенос, пересборка
-- повторного блока и каскады пространства идут разными путями кода; триггеры ниже не дают ни одному забыть сброс, и
-- код публикации (core/publish.ts, его правит K4) не меняется. Строка ложится в транзакции самого изменения: откат
-- изменения убирает и строку.
--
-- Строка называет адрес, а не текст: статья (номер и slug), раздел (номер и slug на языке названия) или главная.
-- Полные адреса для Cloudflare строит код (src/modules/hdk/core/cdn.ts, purgeUrlsOf) построителем urls.ts: статья и
-- её печать на трёх языках (запасной язык показывает её и там), главная и лента; раздел на трёх языках и главная.
-- Повторы строк допустимы: задача kb.cdn_purge сбрасывает каждый адрес порции один раз.
--
-- Что ставится в очередь (только то, что видит посетитель):
--   копия hdk_published, которая была или стала публичной: адрес копии до и после, разделы её раздела вверх до корня;
--   название раздела публичного пространства: прежний и новый адрес раздела, разделы выше (списки), разделы и
--     публичные копии ниже (хлебные крошки);
--   перенос и порядок раздела, удаление раздела: раздел, прежние и новые разделы выше, разделы и копии ниже;
--   название пространства: главная, разделы и публичные копии пространства;
--   аудитория и порядок пространства: главная.
-- Пишет только владелец базы из триггеров (функции SECURITY DEFINER). Читает, отмечает и чистит только система.

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_cdn_purges (
  purge_id       uuid        NOT NULL DEFAULT uuidv7(),
  kind           text        NOT NULL,
  locale         text,
  article_number bigint,
  slug           text,
  section_number bigint,
  section_slug   text,
  attempts       smallint    NOT NULL DEFAULT 0,
  done_on        timestamptz,
  failed_on      timestamptz,
  created_by     text,
  created_on     timestamptz NOT NULL DEFAULT now(),
  modified_by    text,
  modified_on    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_cdn_purges_pk PRIMARY KEY (purge_id),
  CONSTRAINT hdk_cdn_purges_c1 CHECK (kind IN ('article', 'section', 'home')),
  CONSTRAINT hdk_cdn_purges_c2 CHECK (
    (kind = 'article' AND article_number IS NOT NULL AND slug IS NOT NULL AND section_number IS NULL AND section_slug IS NULL)
    OR (kind = 'section' AND section_number IS NOT NULL AND section_slug IS NOT NULL AND article_number IS NULL AND slug IS NULL)
    OR (kind = 'home' AND article_number IS NULL AND slug IS NULL AND section_number IS NULL AND section_slug IS NULL)),
  CONSTRAINT hdk_cdn_purges_c3 CHECK (locale IS NULL OR locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_cdn_purges_c4 CHECK (attempts BETWEEN 0 AND 5),
  CONSTRAINT hdk_cdn_purges_c5 CHECK (done_on IS NULL OR failed_on IS NULL)
);

CREATE INDEX hdk_cdn_purges_i1 ON hdk_cdn_purges (created_on) WHERE done_on IS NULL AND failed_on IS NULL;

COMMENT ON TABLE hdk_cdn_purges IS 'Очередь сброса кеша Cloudflare для адресов открытой справки (K-T4, решение 0233). Пишут только триггеры от владельца базы в транзакции изменения; читает, отмечает и чистит только система (задача kb.cdn_purge)';
COMMENT ON COLUMN hdk_cdn_purges.purge_id IS 'Идентификатор строки';
COMMENT ON COLUMN hdk_cdn_purges.kind IS 'Что сбросить: article (статья и её печать, главная, лента), section (раздел и главная), home (главная)';
COMMENT ON COLUMN hdk_cdn_purges.locale IS 'Язык копии статьи или названия раздела, от которого взят slug. У главной пусто. Адреса сбрасываются на всех языках';
COMMENT ON COLUMN hdk_cdn_purges.article_number IS 'Номер статьи (kind = article)';
COMMENT ON COLUMN hdk_cdn_purges.slug IS 'slug копии статьи на момент изменения: прежний или новый (kind = article)';
COMMENT ON COLUMN hdk_cdn_purges.section_number IS 'Номер раздела (kind = section)';
COMMENT ON COLUMN hdk_cdn_purges.section_slug IS 'slug раздела на языке названия на момент изменения: прежний или новый (kind = section)';
COMMENT ON COLUMN hdk_cdn_purges.attempts IS 'Сколько раз сброс не удался. На пятой неудаче строка брошена (failed_on), дежурные получают сигнал cdn_purge_failed';
COMMENT ON COLUMN hdk_cdn_purges.done_on IS 'Когда адреса сброшены. Пусто: ждёт или брошена';
COMMENT ON COLUMN hdk_cdn_purges.failed_on IS 'Когда строка брошена после неудач. Страница в кеше живёт до своего срока (5 минут)';
COMMENT ON COLUMN hdk_cdn_purges.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_cdn_purges.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_cdn_purges.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_cdn_purges.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_cdn_purges_c1 ON hdk_cdn_purges IS 'Вид строки: статья, раздел или главная';
COMMENT ON CONSTRAINT hdk_cdn_purges_c2 ON hdk_cdn_purges IS 'У статьи номер и slug статьи, у раздела номер и slug раздела, у главной ничего';
COMMENT ON CONSTRAINT hdk_cdn_purges_c3 ON hdk_cdn_purges IS 'Язык из перечня портала';
COMMENT ON CONSTRAINT hdk_cdn_purges_c4 ON hdk_cdn_purges IS 'Не больше пяти попыток';
COMMENT ON CONSTRAINT hdk_cdn_purges_c5 ON hdk_cdn_purges IS 'Строка либо сброшена, либо брошена';
COMMENT ON INDEX hdk_cdn_purges_i1 IS 'Ждущие строки по порядку появления: порция задачи kb.cdn_purge';

CREATE TRIGGER t_hdk_cdn_purges_stamp
  BEFORE INSERT OR UPDATE ON hdk_cdn_purges
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdk_cdn_purges ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_cdn_purges FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_cdn_purges_system_select ON hdk_cdn_purges FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_cdn_purges_system_update ON hdk_cdn_purges FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdk_cdn_purges_system_delete ON hdk_cdn_purges FOR DELETE TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_cdn_purges_owner_insert ON hdk_cdn_purges FOR INSERT TO hub_owner WITH CHECK (true);
COMMENT ON POLICY hdk_cdn_purges_system_select ON hdk_cdn_purges IS 'Очередь читает только система (задача kb.cdn_purge): посетитель, клиент, сотрудник и агент не видят ни одной строки';
COMMENT ON POLICY hdk_cdn_purges_system_update ON hdk_cdn_purges IS 'Система отмечает сброс и неудачи; право только на колонки attempts, done_on, failed_on';
COMMENT ON POLICY hdk_cdn_purges_system_delete ON hdk_cdn_purges IS 'Система удаляет обработанные строки старше срока хранения';
COMMENT ON POLICY hdk_cdn_purges_owner_insert ON hdk_cdn_purges IS 'Строку кладут только триггеры от владельца базы (SECURITY DEFINER)';
GRANT SELECT, DELETE ON hdk_cdn_purges TO hub_app;
GRANT UPDATE (attempts, done_on, failed_on) ON hdk_cdn_purges TO hub_app;

-- Триггерам нужны адреса разделов выше и ниже изменённого: владелец читает названия разделов, как уже читает сами
-- разделы (hdk_sections_owner_select, миграция 0144). Роли приложения политика не касается.
CREATE POLICY hdk_section_translations_owner_select ON hdk_section_translations FOR SELECT TO hub_owner USING (true);
COMMENT ON POLICY hdk_section_translations_owner_select ON hdk_section_translations IS 'Владелец читает адреса разделов в триггерах очереди сброса кеша (SECURITY DEFINER)';

-- ---------------------------------------------------------------------------
-- Помощники: кладут строки, ничего не отвечают. Вызываются только из триггеров ниже (выполнение у PUBLIC снято).
-- ---------------------------------------------------------------------------

CREATE FUNCTION app.kb_cdn_queue_article(locale text, article_number bigint, slug text) RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ INSERT INTO public.hdk_cdn_purges (kind, locale, article_number, slug) VALUES ('article', locale, article_number, slug) $$;
COMMENT ON FUNCTION app.kb_cdn_queue_article(text, bigint, text) IS 'Очередь сброса: адрес статьи (номер и slug копии на языке)';

CREATE FUNCTION app.kb_cdn_queue_home() RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ INSERT INTO public.hdk_cdn_purges (kind) VALUES ('home') $$;
COMMENT ON FUNCTION app.kb_cdn_queue_home() IS 'Очередь сброса: главная справки';

-- Раздел и все разделы выше него: адрес каждого на языке каждого названия. Пустой раздел (null) ничего не кладёт.
CREATE FUNCTION app.kb_cdn_queue_up(section uuid) RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  WITH RECURSIVE up(section_id, parent_id, depth) AS (
    SELECT s.section_id, s.parent_id, 1 FROM public.hdk_sections s WHERE s.section_id = section
    UNION ALL
    SELECT s.section_id, s.parent_id, up.depth + 1 FROM public.hdk_sections s JOIN up ON s.section_id = up.parent_id WHERE up.depth < 10
  )
  INSERT INTO public.hdk_cdn_purges (kind, locale, section_number, section_slug)
  SELECT 'section', t.locale, s.number, t.slug
    FROM up JOIN public.hdk_sections s ON s.section_id = up.section_id
    JOIN public.hdk_section_translations t ON t.section_id = s.section_id
$$;
COMMENT ON FUNCTION app.kb_cdn_queue_up(uuid) IS 'Очередь сброса: раздел и разделы выше него (списки разделов и счётчики) на языке каждого названия';

-- Разделы ниже раздела (без него самого) и публичные копии в нём и ниже: их хлебные крошки называют раздел.
CREATE FUNCTION app.kb_cdn_queue_down(section uuid) RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  WITH RECURSIVE down(section_id, depth) AS (
    SELECT s.section_id, 1 FROM public.hdk_sections s WHERE s.section_id = section
    UNION ALL
    SELECT s.section_id, down.depth + 1 FROM public.hdk_sections s JOIN down ON s.parent_id = down.section_id WHERE down.depth < 10
  ), sections AS (
    INSERT INTO public.hdk_cdn_purges (kind, locale, section_number, section_slug)
    SELECT 'section', t.locale, s.number, t.slug
      FROM down JOIN public.hdk_sections s ON s.section_id = down.section_id
      JOIN public.hdk_section_translations t ON t.section_id = s.section_id
     WHERE down.section_id <> section
  )
  INSERT INTO public.hdk_cdn_purges (kind, locale, article_number, slug)
  SELECT 'article', p.locale, p.article_number, p.slug
    FROM public.hdk_published p JOIN down ON down.section_id = p.section_key
   WHERE p.audience = 'public'
$$;
COMMENT ON FUNCTION app.kb_cdn_queue_down(uuid) IS 'Очередь сброса: разделы ниже раздела и публичные копии в нём и ниже (хлебные крошки)';

-- Пространство открыто посетителю.
CREATE FUNCTION app.kb_cdn_public_space(space uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT EXISTS (SELECT 1 FROM public.hdk_spaces s WHERE s.space_id = space AND s.max_audience = 'public') $$;
COMMENT ON FUNCTION app.kb_cdn_public_space(uuid) IS 'Открыто ли пространство посетителю (max_audience = public): только его страницы лежат в кеше';

REVOKE ALL ON FUNCTION app.kb_cdn_queue_article(text, bigint, text), app.kb_cdn_queue_home(), app.kb_cdn_queue_up(uuid), app.kb_cdn_queue_down(uuid), app.kb_cdn_public_space(uuid) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Триггеры
-- ---------------------------------------------------------------------------

-- Копия статьи. Прежнее состояние, если было публичным, и новое, если стало публичным; одинаковые адрес и раздел
-- кладутся один раз. Клиентская и внутренняя копия ничего не кладут.
CREATE FUNCTION app.hdk_published_cdn_purge() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  old_public boolean := TG_OP <> 'INSERT' AND OLD.audience = 'public';
  new_public boolean := TG_OP <> 'DELETE' AND NEW.audience = 'public';
BEGIN
  IF old_public THEN
    PERFORM app.kb_cdn_queue_article(OLD.locale, OLD.article_number, OLD.slug);
    PERFORM app.kb_cdn_queue_up(nullif(OLD.section_key, '00000000-0000-0000-0000-000000000000'::uuid));
  END IF;
  IF new_public THEN
    IF NOT old_public OR OLD.slug IS DISTINCT FROM NEW.slug OR OLD.article_number IS DISTINCT FROM NEW.article_number OR OLD.locale IS DISTINCT FROM NEW.locale THEN
      PERFORM app.kb_cdn_queue_article(NEW.locale, NEW.article_number, NEW.slug);
    END IF;
    IF NOT old_public OR OLD.section_key IS DISTINCT FROM NEW.section_key THEN
      PERFORM app.kb_cdn_queue_up(nullif(NEW.section_key, '00000000-0000-0000-0000-000000000000'::uuid));
    END IF;
  END IF;
  RETURN NULL;
END
$$;
COMMENT ON FUNCTION app.hdk_published_cdn_purge() IS 'Триггер: копия была или стала публичной, значит адрес статьи (прежний и новый) и разделы её раздела в очередь сброса кеша (K-T4)';

CREATE TRIGGER t_hdk_published_cdn_purge
  AFTER INSERT OR UPDATE OR DELETE ON hdk_published
  FOR EACH ROW EXECUTE FUNCTION app.hdk_published_cdn_purge();

-- Название и адрес раздела публичного пространства: прежний и новый адрес, разделы выше (списки), ниже (крошки).
CREATE FUNCTION app.hdk_section_translations_cdn_purge() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  section uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.section_id ELSE NEW.section_id END;
  row_section public.hdk_sections%ROWTYPE;
BEGIN
  SELECT * INTO row_section FROM public.hdk_sections s WHERE s.section_id = section;
  -- Раздел удаляется каскадом: его адреса положил триггер раздела до удаления.
  IF NOT FOUND OR NOT app.kb_cdn_public_space(row_section.space_id) THEN
    RETURN NULL;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    INSERT INTO public.hdk_cdn_purges (kind, locale, section_number, section_slug) VALUES ('section', OLD.locale, row_section.number, OLD.slug);
  END IF;
  IF TG_OP <> 'DELETE' AND (TG_OP = 'INSERT' OR OLD.slug IS DISTINCT FROM NEW.slug OR OLD.locale IS DISTINCT FROM NEW.locale) THEN
    INSERT INTO public.hdk_cdn_purges (kind, locale, section_number, section_slug) VALUES ('section', NEW.locale, row_section.number, NEW.slug);
  END IF;
  PERFORM app.kb_cdn_queue_up(row_section.parent_id);
  PERFORM app.kb_cdn_queue_down(section);
  PERFORM app.kb_cdn_queue_home();
  RETURN NULL;
END
$$;
COMMENT ON FUNCTION app.hdk_section_translations_cdn_purge() IS 'Триггер: название раздела публичного пространства изменилось, значит прежний и новый адрес раздела, разделы выше и ниже, публичные копии в нём и главная в очередь сброса кеша';

CREATE TRIGGER t_hdk_section_translations_cdn_purge
  AFTER INSERT OR UPDATE OR DELETE ON hdk_section_translations
  FOR EACH ROW EXECUTE FUNCTION app.hdk_section_translations_cdn_purge();

-- Перенос и порядок раздела. Пространство раздела постоянно (app.hdk_sections_guard), поэтому проверка одна.
CREATE FUNCTION app.hdk_sections_cdn_purge() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
BEGIN
  IF NOT app.kb_cdn_public_space(OLD.space_id) THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NULL END;
  END IF;
  PERFORM app.kb_cdn_queue_up(OLD.section_id);
  PERFORM app.kb_cdn_queue_up(OLD.parent_id);
  PERFORM app.kb_cdn_queue_down(OLD.section_id);
  IF TG_OP = 'UPDATE' THEN
    PERFORM app.kb_cdn_queue_up(NEW.parent_id);
  END IF;
  PERFORM app.kb_cdn_queue_home();
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NULL END;
END
$$;
COMMENT ON FUNCTION app.hdk_sections_cdn_purge() IS 'Триггер: раздел публичного пространства перенесён, переставлен или удаляется, значит он, разделы выше (прежние и новые), ниже, публичные копии в нём и главная в очередь сброса кеша';

CREATE TRIGGER t_hdk_sections_cdn_purge
  AFTER UPDATE OF parent_id, position ON hdk_sections
  FOR EACH ROW WHEN (OLD.parent_id IS DISTINCT FROM NEW.parent_id OR OLD.position IS DISTINCT FROM NEW.position)
  EXECUTE FUNCTION app.hdk_sections_cdn_purge();
-- Удаление: до каскада, пока названия раздела ещё есть.
CREATE TRIGGER t_hdk_sections_cdn_purge_delete
  BEFORE DELETE ON hdk_sections
  FOR EACH ROW EXECUTE FUNCTION app.hdk_sections_cdn_purge();

-- Название пространства: главная, разделы и публичные копии пространства (крошки начинаются с пространства).
CREATE FUNCTION app.hdk_space_translations_cdn_purge() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  space uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.space_id ELSE NEW.space_id END;
BEGIN
  IF NOT app.kb_cdn_public_space(space) THEN
    RETURN NULL;
  END IF;
  PERFORM app.kb_cdn_queue_home();
  INSERT INTO public.hdk_cdn_purges (kind, locale, section_number, section_slug)
  SELECT 'section', t.locale, s.number, t.slug
    FROM public.hdk_sections s JOIN public.hdk_section_translations t ON t.section_id = s.section_id
   WHERE s.space_id = space;
  INSERT INTO public.hdk_cdn_purges (kind, locale, article_number, slug)
  SELECT 'article', p.locale, p.article_number, p.slug FROM public.hdk_published p WHERE p.space_id = space AND p.audience = 'public';
  RETURN NULL;
END
$$;
COMMENT ON FUNCTION app.hdk_space_translations_cdn_purge() IS 'Триггер: название публичного пространства изменилось, значит главная, его разделы и публичные копии в очередь сброса кеша';

CREATE TRIGGER t_hdk_space_translations_cdn_purge
  AFTER INSERT OR UPDATE OR DELETE ON hdk_space_translations
  FOR EACH ROW EXECUTE FUNCTION app.hdk_space_translations_cdn_purge();

-- Аудитория и порядок пространства: главная показывает открытые посетителю пространства по порядку.
CREATE FUNCTION app.hdk_spaces_cdn_purge() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
BEGIN
  IF OLD.max_audience = 'public' OR NEW.max_audience = 'public' THEN
    PERFORM app.kb_cdn_queue_home();
  END IF;
  RETURN NULL;
END
$$;
COMMENT ON FUNCTION app.hdk_spaces_cdn_purge() IS 'Триггер: аудитория или порядок пространства, бывшего или ставшего публичным, изменились, значит главная в очередь сброса кеша';

CREATE TRIGGER t_hdk_spaces_cdn_purge
  AFTER UPDATE OF max_audience, position ON hdk_spaces
  FOR EACH ROW WHEN (OLD.max_audience IS DISTINCT FROM NEW.max_audience OR OLD.position IS DISTINCT FROM NEW.position)
  EXECUTE FUNCTION app.hdk_spaces_cdn_purge();
