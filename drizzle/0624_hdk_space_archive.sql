-- План HDK3, Ж2, Р12 (docs/plans/HDK3-rls.md, решение 0677): архив базы знаний. Согласие владельца от 25.12.2026.
--
-- Архивная база исчезает для клиента, посетителя, AI-сотрудника и сотрудника ниже управляющего (уровень 5); администратор портала
-- и её управляющий видят её как прежде. Статьи, версии, копии и история не меняются, возврат снимает одну отметку.
-- Действующие политики не меняются. Клиента и посетителя закрывают три ограничивающие политики (они только сужают доступ),
-- сотрудника условие в app.kb_level, на которой стоят его политики. Пути с правами владельца и от системы политик не
-- проходят, поэтому то же условие стоит в их тексте. Базы по умолчанию не архивируются.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_spaces ADD COLUMN archived_on timestamptz;
COMMENT ON COLUMN hdk_spaces.archived_on IS 'Когда база ушла в архив. Пусто: действует. Ставит и снимает только администратор портала';
ALTER TABLE hdk_spaces ADD CONSTRAINT hdk_spaces_c7 CHECK (archived_on IS NULL OR NOT is_default) NOT VALID;
COMMENT ON CONSTRAINT hdk_spaces_c7 ON hdk_spaces IS 'Справка, "Для клиентов" и "Внутреннее" в архив не уходят';

-- Архивные базы одним массивом: в политике и запросе считается один раз, а не на каждую строку.
CREATE FUNCTION app.kb_archived_spaces() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT coalesce(array_agg(s.space_id), '{}') FROM public.hdk_spaces s WHERE s.archived_on IS NOT NULL $$;
REVOKE ALL ON FUNCTION app.kb_archived_spaces() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.kb_archived_spaces() TO hub_app;
COMMENT ON FUNCTION app.kb_archived_spaces() IS 'Идентификаторы архивных баз знаний, без названий. Для условия "база не в архиве"';

-- Архив ставит и снимает только администратор портала: управляющий остальную карточку базы правит как прежде.
CREATE FUNCTION app.hdk_spaces_archive_guard() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS
$$
BEGIN
  IF NEW.archived_on IS DISTINCT FROM OLD.archived_on AND NOT app.kb_trusted_session()
     AND NOT (app.actor_type() = 'staff' AND app.staff_role() = 'admin') THEN
    RAISE EXCEPTION 'Архив базы: только администратор портала' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_spaces_archive_guard() IS 'Триггер: отметку архива базы меняет только администратор портала';
CREATE TRIGGER t_hdk_spaces_archive_guard BEFORE UPDATE OF archived_on ON hdk_spaces
  FOR EACH ROW EXECUTE FUNCTION app.hdk_spaces_archive_guard();

-- 1. Сотрудник: в архивной базе уровень остаётся только у управляющего.
CREATE OR REPLACE FUNCTION app.kb_level(space uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE
    WHEN app.actor_type() <> 'staff' OR space IS NULL THEN 0
    WHEN app.staff_role() = 'admin' THEN 5
    ELSE (
      SELECT CASE WHEN own.level < 5 AND EXISTS (SELECT 1 FROM public.hdk_spaces s WHERE s.space_id = space AND s.archived_on IS NOT NULL) THEN 0 ELSE own.level END
        FROM (SELECT coalesce(
          (SELECT m.level FROM public.hdk_space_members m WHERE m.space_id = space AND m.user_id::text = app.user_id()),
          (SELECT m.level FROM public.hdk_space_members m WHERE m.space_id = space AND m.role = app.staff_role()),
          0) AS level) own)
  END
$$;

-- 2. Клиент и посетитель.
CREATE POLICY hdk_spaces_archived ON hdk_spaces AS RESTRICTIVE FOR SELECT TO hub_app
  USING (app.actor_type() NOT IN ('client', 'public') OR archived_on IS NULL);
CREATE POLICY hdk_published_archived ON hdk_published AS RESTRICTIVE FOR SELECT TO hub_app
  USING (app.actor_type() NOT IN ('client', 'public') OR space_id <> ALL ((SELECT app.kb_archived_spaces())::uuid[]));
CREATE POLICY hdk_search_documents_archived ON hdk_search_documents AS RESTRICTIVE FOR SELECT TO hub_app
  USING (app.actor_type() NOT IN ('client', 'public') OR space_id IS NULL OR space_id <> ALL ((SELECT app.kb_archived_spaces())::uuid[]));
COMMENT ON POLICY hdk_spaces_archived ON hdk_spaces IS 'Архивная база клиенту и посетителю не видна; сайт базы закрывается следом';
COMMENT ON POLICY hdk_published_archived ON hdk_published IS 'Копии статей архивной базы клиенту и посетителю не видны; теги и привязки к экранам закрываются следом';
COMMENT ON POLICY hdk_search_documents_archived ON hdk_search_documents IS 'Поиск клиента и посетителя не находит статей архивной базы';

CREATE OR REPLACE FUNCTION app.kb_space_visible(space uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE app.actor_type()
    WHEN 'system' THEN EXISTS (SELECT 1 FROM public.hdk_spaces s WHERE s.space_id = space)
    WHEN 'staff' THEN app.kb_level(space) >= 1
    WHEN 'client' THEN EXISTS (SELECT 1 FROM public.hdk_spaces s WHERE s.space_id = space AND s.max_audience IN ('public', 'clients') AND s.archived_on IS NULL)
    WHEN 'public' THEN EXISTS (SELECT 1 FROM public.hdk_spaces s WHERE s.space_id = space AND s.max_audience = 'public' AND s.archived_on IS NULL)
    ELSE false
  END
$$;

-- 3. AI-сотрудник.
CREATE OR REPLACE FUNCTION app.agent_kb_spaces() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT coalesce(array_agg(s.space_id), '{}') FROM public.hdk_spaces s
   WHERE app.actor_type() = 'agent' AND s.ai_visible AND s.archived_on IS NULL
$$;
CREATE OR REPLACE FUNCTION app.kb_space_seen(space uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.kb_trusted_session() OR app.kb_space_visible(space)
      OR (app.actor_type() = 'agent' AND app.agent_token_active()
          AND EXISTS (SELECT 1 FROM public.hdk_spaces s WHERE s.space_id = space AND (s.is_default OR s.ai_visible) AND s.archived_on IS NULL))
$$;

-- 4. Пути с правами владельца и от системы: комментарии, оценка посетителя, "Популярное" открытой и контекстной справки.
CREATE OR REPLACE VIEW hdk_comments_shown WITH (security_barrier = true) AS
SELECT c.comment_id, c.article_number, c.locale, c.body, c.author_name, c.created_on, coalesce(c.author_id::text = app.user_id(), false) AS is_mine
  FROM hdk_comments c
 WHERE c.status = 'published' AND (app.kb_trusted_session() OR (app.actor_type() = 'client' AND EXISTS (
   SELECT 1 FROM hdk_published p WHERE p.article_id = c.article_id AND p.locale = c.locale AND p.audience IN ('public', 'clients')
     AND p.type IN ('solution', 'instruction', 'faq', 'release_note') AND p.space_id <> ALL ((SELECT app.kb_archived_spaces())::uuid[]))));

CREATE OR REPLACE FUNCTION app.kb_feedback_add_public(number bigint, copy_locale text, is_helpful boolean, bad_reason text, visitor text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  copy record;
  added integer;
BEGIN
  IF app.actor_type() <> 'public' THEN
    RAISE EXCEPTION 'Оценка посетителя: только посетитель без входа' USING ERRCODE = '42501';
  END IF;
  SELECT p.article_id, p.version_id INTO copy
    FROM public.hdk_published p
   WHERE p.article_number = number AND p.locale = copy_locale AND p.audience = 'public'
     AND p.type IN ('solution', 'instruction', 'faq', 'release_note')
     AND p.space_id <> ALL ((SELECT app.kb_archived_spaces())::uuid[]);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.hdk_feedback (article_id, version_id, article_number, locale, visitor_hash, helpful, reason)
  VALUES (copy.article_id, copy.version_id, number, copy_locale, visitor, is_helpful, bad_reason)
  ON CONFLICT (version_id, visitor_hash) WHERE visitor_hash IS NOT NULL DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;
  RETURN added > 0;
END
$$;

CREATE OR REPLACE FUNCTION app.kb_feedback_add_public(number bigint, copy_locale text, is_helpful boolean, bad_reason text, visitor text, reader text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  copy record;
  added integer;
BEGIN
  IF app.actor_type() <> 'public' THEN
    RAISE EXCEPTION 'Оценка посетителя: только посетитель без входа' USING ERRCODE = '42501';
  END IF;
  IF reader IS NULL THEN
    RAISE EXCEPTION 'Оценка посетителя: нет отпечатка читателя' USING ERRCODE = '22004';
  END IF;
  SELECT p.article_id, p.version_id INTO copy
    FROM public.hdk_published p
   WHERE p.article_number = number AND p.locale = copy_locale AND p.audience = 'public'
     AND p.type IN ('solution', 'instruction', 'faq', 'release_note')
     AND p.space_id <> ALL ((SELECT app.kb_archived_spaces())::uuid[]);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.hdk_feedback (article_id, version_id, article_number, locale, visitor_hash, reader_hash, helpful, reason)
  VALUES (copy.article_id, copy.version_id, number, copy_locale, visitor, reader, is_helpful, bad_reason)
  ON CONFLICT (version_id, visitor_hash) WHERE visitor_hash IS NOT NULL DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;
  RETURN added > 0;
END
$$;

CREATE OR REPLACE FUNCTION app.kb_context_popular() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT a.article_id FROM public.hdk_articles a
   WHERE app.actor_type() = 'client' AND EXISTS (
     SELECT 1 FROM public.hdk_published p WHERE p.article_id = a.article_id AND p.audience IN ('clients', 'public') AND p.space_id <> ALL ((SELECT app.kb_archived_spaces())::uuid[])
       AND p.type IN ('solution', 'instruction', 'faq', 'release_note')
   )
   ORDER BY a.helped_count DESC, a.shown_count DESC, a.number
   LIMIT 12
$$;

CREATE OR REPLACE FUNCTION app.kb_public_popular(spaces uuid[] DEFAULT '{}', inside boolean DEFAULT false) RETURNS SETOF uuid LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp AS $$
  WITH copy AS (
    SELECT p.article_id, max(p.published_on) AS published_on
      FROM public.hdk_published p
     WHERE app.actor_type() = 'system'
       AND p.audience = 'public'
       AND p.space_id <> ALL ((SELECT app.kb_archived_spaces())::uuid[])
       AND p.type IN ('solution', 'instruction', 'faq', 'release_note')
       AND CASE WHEN inside THEN p.space_id = ANY (spaces) ELSE NOT (p.space_id = ANY (spaces)) END
     GROUP BY p.article_id
  )
  SELECT a.article_id
    FROM copy
    JOIN public.hdk_articles a ON a.article_id = copy.article_id
    CROSS JOIN LATERAL (
      SELECT count(*) AS helped FROM public.hdk_feedback f
       WHERE f.article_id = a.article_id AND f.helpful
         AND f.created_on >= current_date - 30 AND f.created_on < current_date
    ) votes
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(v.count), 0) AS viewed FROM public.hdk_article_views v
       WHERE v.article_id = a.article_id AND v.day >= current_date - 30 AND v.day < current_date
    ) views
   WHERE a.status = 'active'
   ORDER BY votes.helped DESC, views.viewed DESC, copy.published_on DESC, a.number
   LIMIT 6
$$;

-- 5. Кеш Cloudflare: архив и возврат открытой базы сбрасывают главную, её разделы и статьи, как смена названия базы.
CREATE OR REPLACE FUNCTION app.hdk_spaces_cdn_purge() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
BEGIN
  IF OLD.max_audience = 'public' OR NEW.max_audience = 'public' THEN
    PERFORM app.kb_cdn_queue_home();
    IF OLD.archived_on IS DISTINCT FROM NEW.archived_on THEN
      INSERT INTO public.hdk_cdn_purges (kind, locale, section_number, section_slug)
      SELECT 'section', t.locale, s.number, t.slug
        FROM public.hdk_sections s JOIN public.hdk_section_translations t ON t.section_id = s.section_id
       WHERE s.space_id = NEW.space_id;
      INSERT INTO public.hdk_cdn_purges (kind, locale, article_number, slug)
      SELECT 'article', p.locale, p.article_number, p.slug FROM public.hdk_published p WHERE p.space_id = NEW.space_id AND p.audience = 'public';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
DROP TRIGGER t_hdk_spaces_cdn_purge ON hdk_spaces;
CREATE TRIGGER t_hdk_spaces_cdn_purge
  AFTER UPDATE OF max_audience, position, archived_on ON hdk_spaces
  FOR EACH ROW WHEN (OLD.max_audience IS DISTINCT FROM NEW.max_audience OR OLD.position IS DISTINCT FROM NEW.position OR OLD.archived_on IS DISTINCT FROM NEW.archived_on)
  EXECUTE FUNCTION app.hdk_spaces_cdn_purge();
