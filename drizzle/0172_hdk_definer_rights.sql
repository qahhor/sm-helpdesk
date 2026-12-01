-- Волна W15, строка A1.4 (долг K0 B9; docs/decisions/0224). Функции SECURITY DEFINER вех K0-K2 читают таблицы с правами
-- владельца, в обход политик RLS: так задумано, ими пользуются триггеры и политики. Но выполнить их может любой запрос
-- подключения hub_app, и до этой миграции часть функций отвечала любому актору, который знал идентификатор: глубину
-- раздела, код и аудиторию пространства, число статей, признаки статьи, а app.kb_expected_copy и текст версии. Функции
-- вехи K2 проверяли вид актора (сотрудник или система), но не уровень сотрудника в пространстве объекта.
--
-- Теперь настоящий ответ получает только актор с правом на объект, остальные получают ответ как на несуществующий
-- объект (0, пусто, ложь). Право:
--   пространство и раздел: актор, которому пространство видно (app.kb_space_visible: система, сотрудник с уровня 1,
--     клиент и посетитель по аудитории пространства), и AI-сотрудник с действующим токеном в пространствах по умолчанию
--     и открытых ему (его черновик ложится во "Внутреннее" триггером app.hdk_articles_space);
--   статья, версия, копия: система и сотрудник с уровнем 1 в пространстве статьи (как политики чтения статей и версий);
--   блок: сотрудник, которому блок виден (app.kb_reusable_visible);
--   текст публичной копии: любой актор (копия открыта всем), подключению без актора нет.
-- Подключение владельца базы и суперпользователя без актора (миграции, начальная настройка, тесты) получает ответ у
-- функций, которые отвечали ему раньше: их вызывают триггеры при вставке без актора. Функции K2 без актора, как и
-- раньше, молчат.
--
-- Каждый вызов из триггера и политики делает актор, у которого это право уже есть по политикам таблицы (строку без
-- уровня 1 в пространстве он не видит и не меняет), поэтому проверки триггеров отвечают как раньше. Изменений прав на
-- таблицы нет: политики RLS не меняются, правило только строже. Не тронуты: app.kb_user_role (роль действующего
-- сотрудника видна сотрудникам в справочнике) и функции, которые уже отвечали по уровню.
-- app.kb_articles_in отвечает сотруднику как раньше: её считает политика на каждую строку исходов подсказки, проверка
-- уровня внутри удвоила бы цену чтения; не сотруднику и не системе теперь ложь.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION app.kb_trusted_session() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT app.actor_type() = 'none' AND (session_user = 'hub_owner' OR coalesce((SELECT r.rolsuper FROM pg_catalog.pg_roles r WHERE r.rolname = session_user), false)) $$;
COMMENT ON FUNCTION app.kb_trusted_session() IS 'Подключение владельца базы или суперпользователя без актора: миграции, начальная настройка, тесты. Подключению приложения hub_app всегда ложь';

CREATE FUNCTION app.kb_space_seen(space uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.kb_trusted_session() OR app.kb_space_visible(space)
      OR (app.actor_type() = 'agent' AND app.agent_token_active() AND EXISTS (SELECT 1 FROM public.hdk_spaces s WHERE s.space_id = space AND (s.is_default OR s.ai_visible)))
$$;
COMMENT ON FUNCTION app.kb_space_seen(uuid) IS 'Отвечать ли актору про пространство в функциях SECURITY DEFINER: видимое пространство (app.kb_space_visible), AI-сотруднику с действующим токеном пространства по умолчанию и открытые ему, владельцу базы без актора все';

CREATE FUNCTION app.kb_section_seen(section uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT EXISTS (SELECT 1 FROM public.hdk_sections s WHERE s.section_id = section AND app.kb_space_seen(s.space_id)) $$;
COMMENT ON FUNCTION app.kb_section_seen(uuid) IS 'Отвечать ли актору про раздел: по его пространству (app.kb_space_seen)';

CREATE FUNCTION app.kb_article_seen(article uuid) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT app.kb_trusted_session() OR app.kb_article_at(article, 1) $$;
COMMENT ON FUNCTION app.kb_article_seen(uuid) IS 'Отвечать ли актору про статью в функциях SECURITY DEFINER: система, сотрудник с уровнем 1 в её пространстве, владелец базы без актора';

CREATE FUNCTION app.kb_version_seen(version uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.kb_trusted_session() OR app.actor_type() = 'system'
      OR (app.actor_type() = 'staff' AND EXISTS (SELECT 1 FROM public.hdk_article_versions v JOIN public.hdk_articles a ON a.article_id = v.article_id
                                                 WHERE v.version_id = version AND app.kb_level(a.space_id) >= 1))
$$;
COMMENT ON FUNCTION app.kb_version_seen(uuid) IS 'Отвечать ли актору про версию статьи: система, сотрудник с уровнем 1 в пространстве статьи, владелец базы без актора';

-- ---------------------------------------------------------------------------
-- Веха K0: разделы и пространства
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.hdk_section_depth(section uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  WITH RECURSIVE up(section_id, parent_id, depth) AS (
    SELECT s.section_id, s.parent_id, 1 FROM public.hdk_sections s WHERE s.section_id = section AND app.kb_section_seen(section)
    UNION ALL
    SELECT s.section_id, s.parent_id, up.depth + 1 FROM public.hdk_sections s JOIN up ON s.section_id = up.parent_id WHERE up.depth < 10
  )
  SELECT coalesce(max(depth), 0) FROM up
$$;

CREATE OR REPLACE FUNCTION app.hdk_section_height(section uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  WITH RECURSIVE down(section_id, height) AS (
    SELECT s.section_id, 1 FROM public.hdk_sections s WHERE s.section_id = section AND app.kb_section_seen(section)
    UNION ALL
    SELECT s.section_id, down.height + 1 FROM public.hdk_sections s JOIN down ON s.parent_id = down.section_id WHERE down.height < 10
  )
  SELECT coalesce(max(height), 1) FROM down
$$;

CREATE OR REPLACE FUNCTION app.hdk_section_is_below(section uuid, ancestor uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  WITH RECURSIVE up(section_id, parent_id, depth) AS (
    SELECT s.section_id, s.parent_id, 1 FROM public.hdk_sections s WHERE s.section_id = section AND app.kb_section_seen(section)
    UNION ALL
    SELECT s.section_id, s.parent_id, up.depth + 1 FROM public.hdk_sections s JOIN up ON s.section_id = up.parent_id WHERE up.depth < 10
  )
  SELECT EXISTS (SELECT 1 FROM up WHERE up.section_id = ancestor)
$$;

CREATE OR REPLACE FUNCTION app.kb_space_by_code(space_code text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT s.space_id FROM public.hdk_spaces s WHERE s.code = space_code AND app.kb_space_seen(s.space_id) $$;

CREATE OR REPLACE FUNCTION app.kb_space_code(space uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT s.code FROM public.hdk_spaces s WHERE s.space_id = space AND app.kb_space_seen(space) $$;

CREATE OR REPLACE FUNCTION app.kb_space_max_audience(space uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT s.max_audience FROM public.hdk_spaces s WHERE s.space_id = space AND app.kb_space_seen(space) $$;

CREATE OR REPLACE FUNCTION app.kb_module_section(space uuid, module uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT s.section_id FROM public.hdk_sections s
   WHERE s.space_id = space AND s.module_id = module AND s.parent_id IS NULL AND app.kb_space_seen(space)
   ORDER BY s.position, s.number LIMIT 1
$$;

CREATE OR REPLACE FUNCTION app.kb_section_module(section uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT s.module_id FROM public.hdk_sections s WHERE s.section_id = section AND app.kb_section_seen(section) $$;

CREATE OR REPLACE FUNCTION app.hdk_space_wider_articles(space uuid, space_max text) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT count(*)::integer FROM public.hdk_articles a
   WHERE a.space_id = space AND app.audience_rank(a.audience) > app.audience_rank(space_max)
     AND (app.kb_trusted_session() OR app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.kb_level(space) >= 1))
$$;

CREATE OR REPLACE FUNCTION app.kb_articles_in(articles uuid[], spaces uuid[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT (app.kb_trusted_session() OR app.actor_type() IN ('staff', 'system'))
     AND NOT EXISTS (SELECT 1 FROM public.hdk_articles a WHERE a.article_id = ANY (articles) AND a.space_id <> ALL (spaces))
$$;

-- ---------------------------------------------------------------------------
-- Вехи K1 и K2: статья, версия, копия, блок
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.kb_draft_locked_by_other(article uuid, loc text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() = 'staff' AND app.kb_article_seen(article)
     AND EXISTS (SELECT 1 FROM public.hdk_draft_locks l
                  WHERE l.article_id = article AND l.locale = loc AND l.expires_at >= now() AND l.user_id::text IS DISTINCT FROM app.user_id())
$$;

CREATE OR REPLACE FUNCTION app.kb_article_policy(article uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT s.approval_policy FROM public.hdk_articles a JOIN public.hdk_spaces s ON s.space_id = a.space_id
   WHERE a.article_id = article AND app.actor_type() IN ('staff', 'system') AND app.kb_article_seen(article)
$$;

CREATE OR REPLACE FUNCTION app.kb_user_level(space uuid, staff_user uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE WHEN app.actor_type() NOT IN ('staff', 'system') OR space IS NULL OR staff_user IS NULL THEN 0
              WHEN app.actor_type() = 'staff' AND app.kb_level(space) < 1 THEN 0
              ELSE coalesce((
    SELECT CASE WHEN st.state <> 'active' OR st.role = 'agent_bot' THEN 0
                WHEN st.role = 'admin' THEN 5
                ELSE coalesce((SELECT m.level FROM public.hdk_space_members m WHERE m.space_id = space AND m.user_id = staff_user),
                              (SELECT m.level FROM public.hdk_space_members m WHERE m.space_id = space AND m.role = st.role), 0) END
      FROM public.hdu_staff st WHERE st.user_id = staff_user), 0) END
$$;

CREATE OR REPLACE FUNCTION app.kb_version_authors(version uuid) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE WHEN app.actor_type() NOT IN ('staff', 'system') OR NOT app.kb_version_seen(version) THEN '{}'::uuid[] ELSE coalesce((
    SELECT array_agg(DISTINCT x.u) FROM (
      SELECT CASE WHEN v.created_by ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN v.created_by::uuid END AS u
        FROM public.hdk_article_versions v WHERE v.version_id = version
      UNION ALL SELECT r.text_editor_id FROM public.hdk_reviews r WHERE r.version_id = version AND r.kind = 'step' AND r.step = 1
      UNION ALL SELECT r.requested_by FROM public.hdk_reviews r WHERE r.version_id = version AND r.kind = 'step' AND r.step = 1
    ) x WHERE x.u IS NOT NULL), '{}') END
$$;

CREATE OR REPLACE FUNCTION app.kb_open_comments(version uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE WHEN app.actor_type() NOT IN ('staff', 'system') OR NOT app.kb_version_seen(version) THEN 0 ELSE (
    SELECT count(*)::integer FROM public.hdk_review_comments c WHERE c.version_id = version AND c.parent_id IS NULL AND c.resolved_on IS NULL) END
$$;

CREATE OR REPLACE FUNCTION app.kb_version_round(version uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE WHEN app.actor_type() NOT IN ('staff', 'system') OR NOT app.kb_version_seen(version) THEN 0 ELSE (
    SELECT coalesce(max(r.round), 0) FROM public.hdk_reviews r WHERE r.version_id = version AND r.kind = 'step') END
$$;

CREATE OR REPLACE FUNCTION app.kb_version_cleared(version uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() IN ('staff', 'system') AND app.kb_version_seen(version) AND EXISTS (
    SELECT 1 FROM public.hdk_article_versions v
      JOIN public.hdk_articles a ON a.article_id = v.article_id
      JOIN public.hdk_spaces s ON s.space_id = a.space_id
     WHERE v.version_id = version
       AND ((s.approval_policy ->> 'steps')::integer = 1 AND (s.approval_policy ->> 'self_publish')::boolean
            AND EXISTS (SELECT 1 FROM public.hdk_reviews r WHERE r.version_id = version AND r.kind = 'self' AND r.state = 'approved')
            OR (SELECT count(DISTINCT r.step) FROM public.hdk_reviews r
                 WHERE r.version_id = version AND r.kind = 'step' AND r.state = 'approved' AND r.step <= (s.approval_policy ->> 'steps')::integer
                   AND r.round = (SELECT max(x.round) FROM public.hdk_reviews x WHERE x.version_id = version AND x.kind = 'step'))
               = (s.approval_policy ->> 'steps')::integer))
$$;

CREATE OR REPLACE FUNCTION app.kb_public_cleared(version uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() IN ('staff', 'system') AND app.kb_version_seen(version) AND app.kb_version_cleared(version) AND EXISTS (
    SELECT 1 FROM public.hdk_reviews r
     WHERE r.version_id = version AND r.kind = 'step' AND r.state = 'approved'
       AND r.round = (SELECT max(x.round) FROM public.hdk_reviews x WHERE x.version_id = version AND x.kind = 'step')
       AND NOT (r.reviewer_id = ANY (app.kb_version_authors(version))))
$$;

CREATE OR REPLACE FUNCTION app.kb_public_copy_allowed(article uuid, version uuid, copy_locale text, was_public boolean) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() IN ('staff', 'system') AND app.kb_article_seen(article) AND (
    app.kb_public_cleared(version)
    OR (was_public AND EXISTS (SELECT 1 FROM public.hdk_article_versions v JOIN public.hdk_articles a ON a.article_id = v.article_id
                                WHERE v.version_id = version AND (v.is_urgent OR v.locale <> a.original_locale)))
    OR EXISTS (SELECT 1 FROM public.hdk_articles a
                WHERE a.article_id = article AND a.original_locale <> copy_locale
                  AND (EXISTS (SELECT 1 FROM public.hdk_published p WHERE p.article_id = article AND p.locale = a.original_locale AND p.audience = 'public')
                       OR app.kb_public_cleared((SELECT v.version_id FROM public.hdk_article_versions v
                                                  WHERE v.article_id = article AND v.locale = a.original_locale AND v.state = 'published')))))
$$;

CREATE OR REPLACE FUNCTION app.kb_published_copy(article uuid, copy_locale text) RETURNS TABLE (audience text, version_id uuid) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT p.audience, p.version_id FROM public.hdk_published p
   WHERE p.article_id = article AND p.locale = copy_locale AND app.actor_type() IN ('staff', 'system') AND app.kb_article_seen(article)
$$;

CREATE OR REPLACE FUNCTION app.kb_article_has_copy(article uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT app.actor_type() IN ('staff', 'system') AND app.kb_article_seen(article) AND EXISTS (SELECT 1 FROM public.hdk_published p WHERE p.article_id = article) $$;

CREATE OR REPLACE FUNCTION app.kb_space_managers(space uuid) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE WHEN app.actor_type() NOT IN ('staff', 'system') OR (app.actor_type() = 'staff' AND app.kb_level(space) < 1) THEN '{}'::uuid[] ELSE coalesce((
    SELECT array_agg(st.user_id ORDER BY st.user_id) FROM public.hdu_staff st WHERE st.state = 'active' AND app.kb_user_level(space, st.user_id) >= 5), '{}') END
$$;

CREATE OR REPLACE FUNCTION app.kb_direct_publish(article uuid, version_locale text, urgent boolean) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() IN ('staff', 'system') AND app.kb_article_seen(article) AND EXISTS (
    SELECT 1 FROM public.hdk_articles a JOIN public.hdk_spaces s ON s.space_id = a.space_id
     WHERE a.article_id = article
       AND (version_locale <> a.original_locale
            OR ((s.approval_policy ->> 'steps')::integer = 1 AND (s.approval_policy ->> 'self_publish')::boolean)
            OR (urgent AND EXISTS (SELECT 1 FROM public.hdk_published p WHERE p.article_id = article AND p.locale = version_locale))))
$$;

CREATE OR REPLACE FUNCTION app.kb_reusable_public_use(block uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() IN ('staff', 'system') AND app.kb_reusable_visible(block) AND (
    EXISTS (SELECT 1 FROM public.hdk_reusable_block_usages u JOIN public.hdk_articles a ON a.article_id = u.article_id WHERE u.block_id = block AND a.audience = 'public')
    OR EXISTS (SELECT 1 FROM public.hdk_published p WHERE p.audience = 'public' AND p.reusable_block_ids @> ARRAY[block]))
$$;

CREATE OR REPLACE FUNCTION app.kb_article_was_published(article uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.kb_article_seen(article)
     AND (EXISTS (SELECT 1 FROM public.hdk_article_versions v WHERE v.article_id = article AND v.state IN ('published', 'superseded', 'scheduled'))
          OR EXISTS (SELECT 1 FROM public.hdk_published p WHERE p.article_id = article))
$$;

CREATE OR REPLACE FUNCTION app.kb_article_active(article uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT app.kb_article_seen(article) AND EXISTS (SELECT 1 FROM public.hdk_articles a WHERE a.article_id = article AND a.status = 'active') $$;

CREATE OR REPLACE FUNCTION app.kb_public_copy_doc(article uuid, copy_locale text, version uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT p.doc FROM public.hdk_published p
   WHERE p.article_id = article AND p.locale = copy_locale AND p.version_id = version AND p.audience = 'public'
     AND (app.actor_type() <> 'none' OR app.kb_trusted_session())
$$;

CREATE OR REPLACE FUNCTION app.kb_expected_copy(version uuid, copy_locale text, copy_audience text, frozen_doc jsonb)
  RETURNS TABLE (title text, summary text, product_version text, doc jsonb, reusable_block_ids uuid[]) LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  v record;
  blocks jsonb := '[]'::jsonb;
  block jsonb;
  inner_doc jsonb;
  frozen jsonb;
  media jsonb;
  built jsonb;
BEGIN
  -- Волна W15, строка A1.4: текст версии получает только актор, которому версия видна.
  IF NOT app.kb_version_seen(version) THEN
    RETURN;
  END IF;
  SELECT x.title, x.summary, x.product_version, x.doc INTO v FROM public.hdk_article_versions x WHERE x.version_id = version;
  IF NOT FOUND OR jsonb_typeof(v.doc -> 'blocks') IS DISTINCT FROM 'array' THEN
    RETURN;
  END IF;
  FOR block IN SELECT c.value FROM jsonb_array_elements(v.doc -> 'blocks') WITH ORDINALITY AS c(value, n) ORDER BY c.n LOOP
    IF block ->> 'type' <> 'reusableBlock' THEN
      blocks := blocks || jsonb_build_array(block);
      CONTINUE;
    END IF;
    SELECT bv.doc INTO inner_doc
      FROM public.hdk_reusable_blocks b JOIN public.hdk_reusable_block_versions bv ON bv.block_id = b.block_id
     WHERE b.block_id::text = lower(block -> 'attrs' ->> 'blockId') AND bv.locale = copy_locale AND bv.state = 'published'
       AND app.audience_rank(b.audience) >= app.audience_rank(copy_audience);
    IF FOUND AND jsonb_typeof(inner_doc -> 'blocks') = 'array' THEN
      blocks := blocks || app.kb_with_derived_ids(inner_doc -> 'blocks', block -> 'attrs' ->> 'id');
    END IF;
  END LOOP;
  IF frozen_doc IS NOT NULL THEN
    SELECT coalesce(jsonb_object_agg(i.node -> 'attrs' ->> 'id', CASE WHEN jsonb_typeof(i.node -> 'attrs' -> 'alt') = 'string' THEN i.node -> 'attrs' -> 'alt' ELSE 'null'::jsonb END), '{}'::jsonb)
      INTO frozen
      FROM jsonb_path_query(frozen_doc, 'strict $.**') AS i(node)
     WHERE jsonb_typeof(i.node) = 'object' AND i.node ->> 'type' = 'image' AND jsonb_typeof(i.node -> 'attrs' -> 'id') = 'string';
  END IF;
  SELECT coalesce(jsonb_object_agg(m.media_id::text, m.alt), '{}'::jsonb) INTO media
    FROM public.hdk_media m
   WHERE m.media_id::text IN (SELECT lower(i.node -> 'attrs' ->> 'fileId') FROM jsonb_path_query(blocks, 'strict $.**') AS i(node)
                               WHERE jsonb_typeof(i.node) = 'object' AND i.node ->> 'type' = 'image' AND jsonb_typeof(i.node -> 'attrs' -> 'fileId') = 'string');
  built := jsonb_set(v.doc, '{blocks}', app.kb_fill_alt(blocks, frozen, media, copy_locale));
  RETURN QUERY SELECT v.title, coalesce(v.summary, ''), v.product_version, built,
    coalesce((SELECT array_agg(DISTINCT lower(c.value -> 'attrs' ->> 'blockId')::uuid) FROM jsonb_array_elements(v.doc -> 'blocks') AS c(value)
               WHERE c.value ->> 'type' = 'reusableBlock' AND c.value -> 'attrs' ->> 'blockId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'), '{}');
END
$$;

COMMENT ON FUNCTION app.hdk_space_wider_articles(uuid, text) IS 'Сколько статей пространства шире аудитории space_max. Отвечает системе, сотруднику с уровнем 1 в пространстве и владельцу базы без актора; остальным 0';
COMMENT ON FUNCTION app.kb_articles_in(uuid[], uuid[]) IS 'Истина, если все статьи из списка лежат в пространствах spaces (несуществующие не мешают). Для политик: app.kb_articles_in(ids, (SELECT app.kb_spaces(1))::uuid[]). Не сотруднику и не системе ложь';
COMMENT ON FUNCTION app.kb_space_by_code(text) IS 'Пространство по постоянному коду (help, clients, internal). Актору, которому пространство не видно, пусто (app.kb_space_seen)';
COMMENT ON FUNCTION app.kb_space_code(uuid) IS 'Код пространства. Актору, которому пространство не видно, пусто (app.kb_space_seen)';
COMMENT ON FUNCTION app.kb_space_max_audience(uuid) IS 'Самая широкая аудитория пространства. Актору, которому пространство не видно, пусто (app.kb_space_seen)';
COMMENT ON FUNCTION app.kb_article_was_published(uuid) IS 'Публиковалась ли статья хотя бы раз на любом языке (версии и копии всех языков). Отвечает системе, сотруднику с уровнем 1 в пространстве статьи и владельцу базы без актора; остальным ложь';
COMMENT ON FUNCTION app.kb_article_active(uuid) IS 'Действующая ли статья. Отвечает системе, сотруднику с уровнем 1 в пространстве статьи и владельцу базы без актора; остальным ложь';
COMMENT ON FUNCTION app.kb_user_level(uuid, uuid) IS 'Уровень другого сотрудника в пространстве (как app.kb_level для актора). Отвечает системе и сотруднику с уровнем 1 в этом пространстве; остальным 0';
