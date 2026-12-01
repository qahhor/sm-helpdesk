-- Волна W15, проход исправлений (docs/decisions/0228; находки I1 и I2 независимой проверки базы и прав). Решение
-- владельца 1 плана W15: "Публичный текст не должен иметь пути короче статьи" (решение 0225).
--
-- I1. Шаги правила для текста блока (0175) включались, только когда блок уже стоит в статье с аудиторией public или в
-- публичной копии. Момент, когда блок впервые становится публичным, не проверялся: сборка публичной копии брала любую
-- опубликованную версию блока. Один публикующий правил блок статьи Справки для клиентов, сам его публиковал (шагов
-- нет) и открывал согласованную статью всем: в публичной копии текст, которого не видел ни один рецензент.
--
-- Правка в двух местах, обе только строже:
-- 1. Блок с аудиторией public, который стоит в статье пространства, открытого всем (max_audience = public), уже
--    считается блоком публичной статьи: его текст идёт по шагам правила этого пространства и публикуется не автором
--    (app.kb_block_public_spaces и app.kb_reusable_public_use; их читают триггеры 0167 и 0175 и код). Так у текста
--    блока есть путь через шаги до того, как статья откроется всем.
-- 2. Сторож публичной копии (app.hdk_published_content_guard) при появлении копии, расширении её аудитории, новой
--    версии и пересборке требует, чтобы опубликованная версия каждого подставленного блока на языке копии прошла шаги
--    правила пространства статьи: в последнем раунде этой версии утверждён тот же текст (отпечаток) на каждом шаге,
--    рецензенты разные, не авторы текста и не отправивший, на последнем шаге отметка "нет данных клиентов". Гонку
--    (публикация блока и публичной статьи в параллельных транзакциях) держит он же: публикация блока пересобирает
--    копии статей с ним, и пересборка публичной копии проходит ту же проверку.
--    Уровень и роль рецензента здесь заново не сверяются: их сверил триггер рецензий в момент решения (0175), а
--    опубликованный текст не должен терять силу из-за того, что рецензент позже сменил роль. Публикацию версии блока
--    по-прежнему проверяет app.kb_block_version_cleared с уровнями на момент публикации.
--    Суперпользователь и владелец базы без актора (миграции, подготовка данных) пишут копию как раньше, как в 0175.
--
-- I2. Отказы сторожа получают имя правила (поле constraint ошибки): hdk_published_block_steps и hdk_published_slug.
-- Код отказа прежний (42501), поэтому остальные вызовы отвечают как раньше; публикация статьи по имени правила называет
-- сотруднику причину вместо "нет прав". Функция адреса app.kb_slug не меняется: к ней приведён код (solutionSlug).
--
-- Политики RLS не меняются. Уже существующие публичные копии не перепроверяются: проверка идёт при записи копии.

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION app.kb_block_public_spaces(block uuid) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE WHEN NOT (app.actor_type() = 'system' OR app.actor_type() = 'staff' AND app.kb_reusable_visible(block)) THEN '{}'::uuid[] ELSE coalesce((
    SELECT array_agg(DISTINCT x.space_id ORDER BY x.space_id) FROM (
      SELECT a.space_id
        FROM public.hdk_reusable_block_usages u
        JOIN public.hdk_articles a ON a.article_id = u.article_id
        JOIN public.hdk_reusable_blocks b ON b.block_id = u.block_id
        JOIN public.hdk_spaces s ON s.space_id = a.space_id
       WHERE u.block_id = block AND (a.audience = 'public' OR (b.audience = 'public' AND s.max_audience = 'public'))
      UNION ALL
      SELECT a.space_id FROM public.hdk_published p JOIN public.hdk_articles a ON a.article_id = p.article_id
       WHERE p.audience = 'public' AND p.reusable_block_ids @> ARRAY[block]) x), '{}') END
$$;
COMMENT ON FUNCTION app.kb_block_public_spaces(uuid) IS 'Пространства, чьи правила согласования проходит текст блока: пространства публичных статей и публичных копий с блоком, а для блока с аудиторией public и пространства, открытые всем, где он стоит в статье (решения 0225 и 0228). Сотруднику, которому блок не виден, не сотруднику и не системе пусто';

CREATE OR REPLACE FUNCTION app.kb_reusable_public_use(block uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() IN ('staff', 'system') AND app.kb_reusable_visible(block) AND (
    EXISTS (SELECT 1
              FROM public.hdk_reusable_block_usages u
              JOIN public.hdk_articles a ON a.article_id = u.article_id
              JOIN public.hdk_reusable_blocks b ON b.block_id = u.block_id
              JOIN public.hdk_spaces s ON s.space_id = a.space_id
             WHERE u.block_id = block AND (a.audience = 'public' OR (b.audience = 'public' AND s.max_audience = 'public')))
    OR EXISTS (SELECT 1 FROM public.hdk_published p WHERE p.audience = 'public' AND p.reusable_block_ids @> ARRAY[block]))
$$;
COMMENT ON FUNCTION app.kb_reusable_public_use(uuid) IS 'Стоит ли блок в публичной статье или публичной копии либо, с аудиторией public, в статье пространства, открытого всем: его текст публикуют по правилам публичного текста (решения 0216, 0225, 0228). Сотруднику, которому блок не виден, не сотруднику и не системе ложь';

-- Прошла ли опубликованная версия блока на языке копии шаги правила пространства статьи. Блок, который в публичную
-- копию не подставляется (аудитория блока не public или опубликованной версии языка нет), проверки не требует.
CREATE FUNCTION app.kb_block_published_cleared(block uuid, copy_locale text, space uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT (app.actor_type() = 'system' OR app.actor_type() = 'staff' AND app.kb_reusable_visible(block)) AND NOT EXISTS (
    SELECT 1
      FROM public.hdk_reusable_blocks b
      JOIN public.hdk_reusable_block_versions v ON v.block_id = b.block_id AND v.locale = copy_locale AND v.state = 'published'
      JOIN public.hdk_spaces s ON s.space_id = space
     CROSS JOIN LATERAL (SELECT (s.approval_policy ->> 'steps')::integer AS steps, app.kb_doc_hash(v.doc) AS doc_sha,
                                (SELECT coalesce(max(m.round), 0) FROM public.hdk_reusable_block_reviews m WHERE m.version_id = v.version_id) AS round) n
     WHERE b.block_id = block AND b.audience = 'public'
       AND NOT (
         (SELECT count(*) = n.steps AND count(DISTINCT r.reviewer_id) = n.steps
            FROM public.hdk_reusable_block_reviews r
           WHERE r.version_id = v.version_id AND r.round = n.round AND r.state = 'approved' AND r.doc_hash = n.doc_sha
             AND r.step <= n.steps AND NOT r.reviewer_id = ANY (v.author_ids)
             AND NOT EXISTS (SELECT 1 FROM public.hdk_reusable_block_reviews f
                              WHERE f.version_id = v.version_id AND f.round = r.round AND f.step = 1 AND f.requested_by = r.reviewer_id))
         AND EXISTS (SELECT 1 FROM public.hdk_reusable_block_reviews r
                      WHERE r.version_id = v.version_id AND r.round = n.round AND r.state = 'approved' AND r.doc_hash = n.doc_sha
                        AND r.step = n.steps AND r.customer_data_checked)))
$$;
COMMENT ON FUNCTION app.kb_block_published_cleared(uuid, text, uuid) IS 'Прошёл ли опубликованный текст блока на языке копии шаги правила пространства статьи: утверждения последнего раунда версии по тому же отпечатку, разные рецензенты, не авторы и не отправивший, отметка "нет данных клиентов" на последнем шаге; блок, который в публичную копию не подставляется, истина (решение 0228). Сотруднику, которому блок не виден, не сотруднику и не системе ложь';

-- Тело из 0174; добавлены проверка блоков и имена правил у двух отказов.
CREATE OR REPLACE FUNCTION app.hdk_published_content_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  frozen jsonb;
  e record;
  unreviewed uuid;
BEGIN
  IF NEW.audience <> 'public' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.audience = 'public' AND NEW.version_id = OLD.version_id
     AND NEW.title IS NOT DISTINCT FROM OLD.title AND NEW.summary IS NOT DISTINCT FROM OLD.summary AND NEW.slug IS NOT DISTINCT FROM OLD.slug
     AND NEW.product_version IS NOT DISTINCT FROM OLD.product_version AND NEW.doc IS NOT DISTINCT FROM OLD.doc AND NEW.body_text IS NOT DISTINCT FROM OLD.body_text
     AND NEW.file_ids IS NOT DISTINCT FROM OLD.file_ids AND NEW.reusable_block_ids IS NOT DISTINCT FROM OLD.reusable_block_ids THEN
    -- Служебные колонки: теги, "устарел", каскады пространства и раздела.
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    frozen := CASE WHEN OLD.audience = 'public' AND OLD.version_id = NEW.version_id THEN OLD.doc END;
    -- Адрес публичной копии той же версией не меняется.
    IF OLD.audience = 'public' AND OLD.version_id = NEW.version_id AND NEW.slug IS DISTINCT FROM OLD.slug THEN
      RAISE EXCEPTION 'Публичная копия: адрес той же версией не меняется' USING ERRCODE = '42501';
    END IF;
  ELSE
    frozen := app.kb_public_copy_doc(NEW.article_id, NEW.locale, NEW.version_id);
  END IF;
  IF NOT app.kb_article_active(NEW.article_id) THEN
    RAISE EXCEPTION 'Публичная копия: у статьи в архиве копии нет' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO e FROM app.kb_expected_copy(NEW.version_id, NEW.locale, NEW.audience, frozen);
  IF NOT FOUND OR NEW.title IS DISTINCT FROM e.title OR NEW.summary IS DISTINCT FROM e.summary OR NEW.product_version IS DISTINCT FROM e.product_version
     OR NEW.doc IS DISTINCT FROM e.doc OR app.kb_sorted_uuids(NEW.file_ids) IS DISTINCT FROM app.kb_doc_image_ids(e.doc)
     OR app.kb_sorted_uuids(NEW.reusable_block_ids) IS DISTINCT FROM app.kb_sorted_uuids(e.reusable_block_ids)
     OR NEW.body_text IS DISTINCT FROM app.kb_doc_body_text(NEW.doc) THEN
    RAISE EXCEPTION 'Публичная копия: содержимое не совпадает со сборкой из согласованной версии' USING ERRCODE = '42501';
  END IF;
  -- Волна W15, строка A1.6: адрес копии, которая появляется, становится публичной или получает новую версию, равен
  -- адресу из её заголовка (заголовок выше сверен с версией). У той же версии уже публичной копии адрес неизменен.
  IF NOT (TG_OP = 'UPDATE' AND OLD.audience = 'public' AND OLD.version_id = NEW.version_id) AND NEW.slug IS DISTINCT FROM app.kb_slug(NEW.title) THEN
    RAISE EXCEPTION 'Публичная копия: адрес не совпадает с адресом из заголовка версии' USING ERRCODE = '42501', CONSTRAINT = 'hdk_published_slug';
  END IF;
  -- Проход исправлений W15, I1: опубликованный текст каждого подставленного блока прошёл шаги правила пространства
  -- статьи. Для сотрудника и системы; подключение без актора (миграции, подготовка данных) пишет копию как раньше.
  IF app.actor_type() <> 'none' AND cardinality(NEW.reusable_block_ids) > 0 THEN
    SELECT x.block_id INTO unreviewed
      FROM unnest(NEW.reusable_block_ids) AS x(block_id)
     WHERE NOT app.kb_block_published_cleared(x.block_id, NEW.locale, (SELECT a.space_id FROM public.hdk_articles a WHERE a.article_id = NEW.article_id))
     LIMIT 1;
    IF unreviewed IS NOT NULL THEN
      RAISE EXCEPTION 'Публичная копия: текст блока % не прошёл шаги правила пространства статьи', unreviewed USING ERRCODE = '42501', CONSTRAINT = 'hdk_published_block_steps';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_published_content_guard() IS 'Триггер: содержимое публичной копии равно сборке из её версии (поля версии, опубликованные блоки, описания изображений), адрес равен адресу из заголовка версии (app.kb_slug), у той же версии уже публичной копии адрес не меняется, статья действующая, опубликованный текст каждого подставленного блока прошёл шаги правила пространства статьи (решения 0218, 0224, 0228). Содержимое и адрес для любого актора, включая владельца базы; блоки для сотрудника и системы';
