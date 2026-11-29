-- Публичный текст только через второго человека (находки B1-B5 независимой проверки K1 и K2, решение 0216; ТЗ 18.7
-- строки 4336-4338, 18.8 строка 4426, критерий 18.14 "автор не может опубликовать свою статью в публичном
-- пространстве"; решения 0206, 0210, 0212). Миграция только сужает: существующие политики не меняются, добавляются
-- триггеры, новые редакции функций проверки и политика чтения владельцем для функций с правами владельца.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- B1. Блок публичной статьи публикует второй сотрудник
-- ---------------------------------------------------------------------------
-- Публикация блока пересобирает копии статей с ним той же версией статьи (решение 0206), поэтому без правила четырёх
-- глаз публикующий мог сам написать и сам опубликовать текст в публичной копии. Правило: версию блока, который
-- использован в статье с аудиторией public или подставлен в публичную копию, публикует сотрудник с уровнем 4 во всех
-- пространствах блока (как раньше), который не правил текст этой версии. Публикация вторым сотрудником и есть его
-- утверждение: отдельного шага согласования у блока нет (решение 0216, п. 1).
ALTER TABLE hdk_reusable_block_versions ADD COLUMN author_ids uuid[];
ALTER TABLE hdk_reusable_block_versions ADD COLUMN published_by uuid;
-- Заполнение перезаписью таблицы (как в 0165): авторы прежних версий по служебным колонкам. Триггеры не срабатывают.
CREATE FUNCTION pg_temp.hdk_uuid_list(a text, b text) RETURNS uuid[] LANGUAGE sql IMMUTABLE AS
$$ SELECT coalesce(array_agg(DISTINCT x::uuid), '{}') FROM unnest(ARRAY[a, b]) x WHERE x ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' $$;
ALTER TABLE hdk_reusable_block_versions ALTER COLUMN author_ids TYPE uuid[] USING (pg_temp.hdk_uuid_list(created_by, modified_by));
DROP FUNCTION pg_temp.hdk_uuid_list(text, text);
ALTER TABLE hdk_reusable_block_versions ALTER COLUMN author_ids SET DEFAULT '{}';
ALTER TABLE hdk_reusable_block_versions ALTER COLUMN author_ids SET NOT NULL;
ALTER TABLE hdk_reusable_block_versions ADD CONSTRAINT hdk_reusable_block_versions_f2 FOREIGN KEY (published_by) REFERENCES auth."user" ("id");
CREATE INDEX hdk_reusable_block_versions_i1 ON hdk_reusable_block_versions (published_by);
COMMENT ON COLUMN hdk_reusable_block_versions.author_ids IS 'Сотрудники, которые писали текст версии блока (каждое изменение документа). Заполняет база';
COMMENT ON COLUMN hdk_reusable_block_versions.published_by IS 'Кто опубликовал версию блока; у блока публичной статьи не автор версии. Заполняет база';
COMMENT ON CONSTRAINT hdk_reusable_block_versions_f2 ON hdk_reusable_block_versions IS 'Опубликовавший: пользователь';
COMMENT ON INDEX hdk_reusable_block_versions_i1 IS 'Внешний ключ опубликовавшего';

CREATE POLICY hdk_reusable_block_versions_owner_select ON hdk_reusable_block_versions FOR SELECT TO hub_owner USING (true);
COMMENT ON POLICY hdk_reusable_block_versions_owner_select ON hdk_reusable_block_versions IS 'Владелец читает версии блоков в функции app.kb_rebuild_allowed';

-- Блок использован в статье с аудиторией public или подставлен в публичную копию (все статьи, а не видимые актору).
CREATE FUNCTION app.kb_reusable_public_use(block uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() IN ('staff', 'system') AND (
    EXISTS (SELECT 1 FROM public.hdk_reusable_block_usages u JOIN public.hdk_articles a ON a.article_id = u.article_id WHERE u.block_id = block AND a.audience = 'public')
    OR EXISTS (SELECT 1 FROM public.hdk_published p WHERE p.audience = 'public' AND p.reusable_block_ids @> ARRAY[block]))
$$;
COMMENT ON FUNCTION app.kb_reusable_public_use(uuid) IS 'Использован ли блок в статье с аудиторией public или в публичной копии (решение 0216). Не сотруднику и не системе ложь';

-- Авторы версии по актору: вставка, каждое изменение документа; опубликовавший ставится при переходе в published.
-- Суперпользователь без актора (подготовка данных в тестах) пишет колонки как есть.
CREATE FUNCTION app.hdk_reusable_block_versions_review() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  uid uuid := app.user_uuid();
  actor_kind text := app.actor_type();
BEGIN
  IF actor_kind <> 'none' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.author_ids := CASE WHEN uid IS NULL THEN '{}'::uuid[] ELSE ARRAY[uid] END;
      NEW.published_by := NULL;
    ELSE
      NEW.author_ids := OLD.author_ids;
      NEW.published_by := OLD.published_by;
      IF NEW.doc IS DISTINCT FROM OLD.doc AND uid IS NOT NULL AND NOT uid = ANY (NEW.author_ids) THEN
        NEW.author_ids := NEW.author_ids || uid;
      END IF;
    END IF;
  END IF;
  IF NEW.state = 'published' AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'published') THEN
    IF actor_kind <> 'none' THEN
      NEW.published_by := uid;
    END IF;
    IF actor_kind = 'staff' AND app.kb_reusable_public_use(NEW.block_id) AND (uid IS NULL OR uid = ANY (NEW.author_ids)) THEN
      RAISE EXCEPTION 'Блок: блок публичной статьи публикует второй сотрудник, а не автор версии' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_reusable_block_versions_review() IS 'Триггер: авторы версии блока и опубликовавший по актору; версию блока публичной статьи публикует не её автор (решение 0216)';

CREATE TRIGGER t_hdk_reusable_block_versions_review
  BEFORE INSERT OR UPDATE ON hdk_reusable_block_versions
  FOR EACH ROW EXECUTE FUNCTION app.hdk_reusable_block_versions_review();

-- ---------------------------------------------------------------------------
-- B2. Текст публичной копии без смены версии меняет только пересборка блока
-- ---------------------------------------------------------------------------
-- Инвариант t_hdk_published_public_guard (0164) держит связь копии с согласованной версией. Здесь держится содержимое:
-- у публичной копии с той же версией title, summary, slug и версия Smartup не меняются вовсе, а документ, текст для
-- поиска, файлы и перечень блоков меняются только пересборкой копии при публикации блока (решение 0216, п. 2). Путь
-- пересборки различается двумя условиями вместе: метка транзакции app.kb_rebuild с идентификатором блока, которую
-- ставит только rebuildCopiesTx (src/modules/hdk/core/reusable.ts), и опубликованная этой же транзакцией версия блока
-- на языке копии, которую публиковал не её автор (правило B1). Метку одну подделать можно только запросом в обход
-- кода, и тогда без публикации согласованного блока в той же транзакции она ничего не открывает. Для любого актора,
-- включая владельца базы; служебные колонки (теги, пометка "устарел", каскады аудитории, пространства и раздела)
-- меняются как раньше.
CREATE FUNCTION app.kb_rebuild_allowed(copy_locale text, blocks uuid[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT coalesce(current_setting('app.kb_rebuild', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     AND current_setting('app.kb_rebuild', true)::uuid = ANY (blocks)
     AND EXISTS (SELECT 1 FROM public.hdk_reusable_block_versions v
                  WHERE v.block_id = current_setting('app.kb_rebuild', true)::uuid AND v.locale = copy_locale AND v.state = 'published'
                    AND v.modified_on = now() AND NOT (v.published_by IS NOT NULL AND v.published_by = ANY (v.author_ids)))
$$;
COMMENT ON FUNCTION app.kb_rebuild_allowed(text, uuid[]) IS 'Идёт ли пересборка копии блоком из перечня: метка транзакции app.kb_rebuild и версия блока на языке копии, опубликованная этой транзакцией не её автором (решение 0216)';

CREATE FUNCTION app.hdk_published_content_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF (OLD.audience <> 'public' AND NEW.audience <> 'public') OR NEW.version_id IS DISTINCT FROM OLD.version_id THEN
    -- Смену версии публичной копии проверяет t_hdk_published_public_guard.
    RETURN NEW;
  END IF;
  IF NEW.title IS NOT DISTINCT FROM OLD.title AND NEW.summary IS NOT DISTINCT FROM OLD.summary AND NEW.slug IS NOT DISTINCT FROM OLD.slug
     AND NEW.product_version IS NOT DISTINCT FROM OLD.product_version THEN
    IF NEW.doc IS NOT DISTINCT FROM OLD.doc AND NEW.body_text IS NOT DISTINCT FROM OLD.body_text AND NEW.file_ids IS NOT DISTINCT FROM OLD.file_ids
       AND NEW.reusable_block_ids IS NOT DISTINCT FROM OLD.reusable_block_ids THEN
      RETURN NEW;
    END IF;
    IF app.kb_rebuild_allowed(NEW.locale, OLD.reusable_block_ids || NEW.reusable_block_ids) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Публичная копия: текст меняется только новой согласованной версией или пересборкой опубликованного блока' USING ERRCODE = '42501';
END
$$;
COMMENT ON FUNCTION app.hdk_published_content_guard() IS 'Триггер: у публичной копии с той же версией текст не меняется, кроме пересборки блока, опубликованного вторым сотрудником (решение 0216). Для любого актора, включая владельца базы';

CREATE TRIGGER t_hdk_published_content_guard
  BEFORE UPDATE ON hdk_published
  FOR EACH ROW EXECUTE FUNCTION app.hdk_published_content_guard();

-- ---------------------------------------------------------------------------
-- B3. Язык оригинала после первой публикации не меняется
-- ---------------------------------------------------------------------------
-- Смена original_locale превратила бы согласованный оригинал в "перевод", а свежий черновик в оригинал, и обе ветки
-- исключений (перевод публичной статьи в 0164, перевод в app.kb_direct_publish) пропустили бы текст без второго
-- человека. После первой публикации язык оригинала постоянен для любого актора, кроме суперпользователя миграций
-- (решение 0216, п. 3). Кодом язык оригинала не меняется нигде.
CREATE FUNCTION app.kb_article_was_published(article uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT EXISTS (SELECT 1 FROM public.hdk_article_versions v WHERE v.article_id = article AND v.state IN ('published', 'superseded', 'scheduled'))
      OR EXISTS (SELECT 1 FROM public.hdk_published p WHERE p.article_id = article)
$$;
COMMENT ON FUNCTION app.kb_article_was_published(uuid) IS 'Публиковалась ли статья хотя бы раз на любом языке (версии и копии всех языков, а не видимые актору)';

CREATE FUNCTION app.hdk_articles_locale_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.original_locale IS DISTINCT FROM OLD.original_locale AND app.actor_type() <> 'none' AND app.kb_article_was_published(OLD.article_id) THEN
    RAISE EXCEPTION 'Статья: язык оригинала после первой публикации не меняется' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_articles_locale_guard() IS 'Триггер: язык оригинала опубликованной статьи постоянен (решение 0216)';

CREATE TRIGGER t_hdk_articles_locale_guard
  BEFORE UPDATE ON hdk_articles
  FOR EACH ROW EXECUTE FUNCTION app.hdk_articles_locale_guard();

-- ---------------------------------------------------------------------------
-- B4. Срочная правка поверх действующей копии языка
-- ---------------------------------------------------------------------------
-- Новая редакция функции 0160: срочная правка проверяется по копии языка для читателей, а не по опубликованной
-- версии. publishTx сначала делает прежнюю версию прежней, потом публикует черновик (уникальный индекс одной
-- опубликованной версии на язык), и в момент перехода опубликованной версии уже нет; копия языка ещё держит прежнюю
-- версию до шага 5 publishTx. Поэтому срочная правка и откат в Справке не проходили (решение 0212, п. 5). У статьи в
-- архиве копии нет: возврат из архива срочной правкой не идёт ни в каком пространстве.
CREATE OR REPLACE FUNCTION app.kb_direct_publish(article uuid, version_locale text, urgent boolean) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() IN ('staff', 'system') AND EXISTS (
    SELECT 1 FROM public.hdk_articles a JOIN public.hdk_spaces s ON s.space_id = a.space_id
     WHERE a.article_id = article
       AND (version_locale <> a.original_locale
            OR ((s.approval_policy ->> 'steps')::integer = 1 AND (s.approval_policy ->> 'self_publish')::boolean)
            OR (urgent AND EXISTS (SELECT 1 FROM public.hdk_published p WHERE p.article_id = article AND p.locale = version_locale))))
$$;
COMMENT ON FUNCTION app.kb_direct_publish(uuid, text, boolean) IS 'Можно ли опубликовать черновик без проверки (решения 6, 9, 10 плана K2, 0216): перевод, срочная правка поверх действующей копии языка или правило пространства в один шаг с самопубликацией. Не сотруднику и не системе ложь';

-- ---------------------------------------------------------------------------
-- B5. Срочность ставит публикующий; срочная правка публичного пространства только с последующей проверкой
-- ---------------------------------------------------------------------------
-- Срочная правка проходит мимо правила пространства (KB-44), поэтому пометку ставит только публикующий (уровень 4 в
-- пространстве статьи), а не автор черновика; вставить черновик сразу срочным сотрудник не может. Опубликованная
-- срочная версия статьи пространства с аудиторией public к концу транзакции имеет строку последующей проверки
-- (hdk_reviews вида follow_up, второй сотрудник проверяет триггер рецензий 0161): иначе публикация откатывается. Код
-- требует второго сотрудника у срочной правки и отката в любом пространстве (решение 0216, п. 4).
CREATE FUNCTION app.hdk_article_versions_urgent_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF app.actor_type() = 'staff' AND (TG_OP = 'INSERT' AND NEW.is_urgent
       OR TG_OP = 'UPDATE' AND NEW.is_urgent IS DISTINCT FROM OLD.is_urgent AND NOT app.kb_article_at(NEW.article_id, 4)) THEN
    RAISE EXCEPTION 'Версия: срочной черновик делает публикующий' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_article_versions_urgent_guard() IS 'Триггер: пометку срочной правки ставит публикующий (уровень 4) пространства статьи; срочным черновик не вставляется (решение 0216)';

CREATE TRIGGER t_hdk_article_versions_urgent_guard
  BEFORE INSERT OR UPDATE ON hdk_article_versions
  FOR EACH ROW EXECUTE FUNCTION app.hdk_article_versions_urgent_guard();

-- Проверка в конце транзакции: строка follow_up пишется после публикации (триггер рецензий требует опубликованную
-- версию). Состояние версии перечитывается: к концу транзакции её могли сменить.
CREATE FUNCTION app.hdk_article_versions_urgent_follow_up() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
BEGIN
  IF app.actor_type() = 'none' OR (TG_OP = 'UPDATE' AND OLD.state = 'published') THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM public.hdk_article_versions v JOIN public.hdk_articles a ON a.article_id = v.article_id JOIN public.hdk_spaces s ON s.space_id = a.space_id
              WHERE v.version_id = NEW.version_id AND v.state = 'published' AND v.is_urgent AND s.max_audience = 'public')
     AND NOT EXISTS (SELECT 1 FROM public.hdk_reviews r WHERE r.version_id = NEW.version_id AND r.kind = 'follow_up') THEN
    RAISE EXCEPTION 'Версия: срочная правка публичного пространства публикуется с последующей проверкой второго сотрудника' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END
$$;
COMMENT ON FUNCTION app.hdk_article_versions_urgent_follow_up() IS 'Триггер в конце транзакции: опубликованная срочная версия статьи публичного пространства имеет строку последующей проверки follow_up (решение 0216)';

CREATE CONSTRAINT TRIGGER t_hdk_article_versions_urgent_follow_up
  AFTER INSERT OR UPDATE ON hdk_article_versions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.state = 'published' AND NEW.is_urgent)
  EXECUTE FUNCTION app.hdk_article_versions_urgent_follow_up();
