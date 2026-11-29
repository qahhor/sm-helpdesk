-- Публикация по правилу: публичная копия, перенос опубликованной статьи, архив по дате (веха K2, задача 4; ТЗ 18.7
-- строки 4327-4342, 18.8 строка 4426, 18.10; KB-24, KB-43, KB-44; решения 10-14 плана K2, docs/decisions/0212).
--
-- 1. Запрет аудитории public до K2 (миграция 0147, решение 0199, п. 2) снимается и заменяется инвариантом копии для
--    читателей: строка hdk_published с аудиторией public появляется или получает новую версию, только если её версия
--    прошла все шаги правила своего пространства и утвердил её не автор, либо это срочная правка или перевод уже
--    публичной статьи. Каскад аудитории со статьи на копию проходит через тот же триггер.
-- 2. Перенос статьи с опубликованной копией между пространствами без сужения аудитории требует уровня 4 в исходном
--    и в целевом пространстве (находка B3, решение 0200, п. 3). Сужение (переключатель "только через сотрудника")
--    остаётся автору, как на этапе 1.
-- 3. Архив по дате: колонки archive_at и replaced_by_id, ставит уровень 4, архивирует задача kb.archive_due.
--
-- Функцию app.hdk_article_versions_guard() (поток А) эта миграция не меняет. На объекты миграций K1 (0148-0159) не
-- ссылается.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. Публичная копия только из согласованной версии
-- ---------------------------------------------------------------------------
DROP TRIGGER t_hdk_articles_no_public ON hdk_articles;
DROP TRIGGER t_hdk_spaces_no_public ON hdk_spaces;
DROP FUNCTION app.hdk_articles_no_public();
DROP FUNCTION app.hdk_spaces_no_public();

-- Согласована для публичной аудитории: пройдены все шаги правила пространства в последнем раунде и хотя бы один шаг
-- утвердил не автор версии. Самопубликация по правилу в один шаг (строка self) публичной копии не даёт.
CREATE FUNCTION app.kb_public_cleared(version uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() IN ('staff', 'system') AND app.kb_version_cleared(version) AND EXISTS (
    SELECT 1 FROM public.hdk_reviews r
     WHERE r.version_id = version AND r.kind = 'step' AND r.state = 'approved'
       AND r.round = (SELECT max(x.round) FROM public.hdk_reviews x WHERE x.version_id = version AND x.kind = 'step')
       AND NOT (r.reviewer_id = ANY (app.kb_version_authors(version))))
$$;
COMMENT ON FUNCTION app.kb_public_cleared(uuid) IS 'Можно ли версии стать публичной (решение 13 плана K2): все шаги правила пространства в последнем раунде пройдены и хотя бы один утвердил не автор. Не сотруднику и не системе ложь';

-- Можно ли копии языка стать публичной с этой версией. was_public: копия этого языка уже публичная (тогда срочная
-- правка и перевод проходят без второго человека, как в любом пространстве, KB-44 и 18.7 строка 4336). Перевод
-- публичной статьи проходит, если опубликованная версия оригинала согласована для публичной аудитории или копия
-- оригинала уже публичная.
CREATE FUNCTION app.kb_public_copy_allowed(article uuid, version uuid, copy_locale text, was_public boolean) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() IN ('staff', 'system') AND (
    app.kb_public_cleared(version)
    OR (was_public AND EXISTS (SELECT 1 FROM public.hdk_article_versions v JOIN public.hdk_articles a ON a.article_id = v.article_id
                                WHERE v.version_id = version AND (v.is_urgent OR v.locale <> a.original_locale)))
    OR EXISTS (SELECT 1 FROM public.hdk_articles a
                WHERE a.article_id = article AND a.original_locale <> copy_locale
                  AND (EXISTS (SELECT 1 FROM public.hdk_published p WHERE p.article_id = article AND p.locale = a.original_locale AND p.audience = 'public')
                       OR app.kb_public_cleared((SELECT v.version_id FROM public.hdk_article_versions v
                                                  WHERE v.article_id = article AND v.locale = a.original_locale AND v.state = 'published')))))
$$;
COMMENT ON FUNCTION app.kb_public_copy_allowed(uuid, uuid, text, boolean) IS 'Может ли копия языка статьи стать публичной с этой версией: версия согласована для публичной аудитории, срочная правка или перевод уже публичной копии, перевод статьи с согласованным или публичным оригиналом. Не сотруднику и не системе ложь';

-- Прежняя копия того же языка: вставка с ON CONFLICT сначала проходит триггер вставки, поэтому прежнее состояние
-- ищется по строке, а не по OLD.
CREATE FUNCTION app.kb_published_copy(article uuid, copy_locale text) RETURNS TABLE (audience text, version_id uuid) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT p.audience, p.version_id FROM public.hdk_published p WHERE p.article_id = article AND p.locale = copy_locale AND app.actor_type() IN ('staff', 'system') $$;
COMMENT ON FUNCTION app.kb_published_copy(uuid, text) IS 'Аудитория и версия действующей копии языка статьи (все копии, а не видимые актору). Не сотруднику и не системе пусто';

CREATE FUNCTION app.hdk_published_public_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  prev_audience text;
  prev_version uuid;
BEGIN
  IF NEW.audience <> 'public' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    prev_audience := OLD.audience;
    prev_version := OLD.version_id;
  ELSE
    SELECT c.audience, c.version_id INTO prev_audience, prev_version FROM app.kb_published_copy(NEW.article_id, NEW.locale) c;
  END IF;
  IF prev_audience = 'public' AND prev_version = NEW.version_id THEN
    RETURN NEW;
  END IF;
  IF NOT app.kb_public_copy_allowed(NEW.article_id, NEW.version_id, NEW.locale, prev_audience IS NOT DISTINCT FROM 'public') THEN
    RAISE EXCEPTION 'Публичная копия: версия не согласована по правилу пространства вторым человеком' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_published_public_guard() IS 'Триггер: копия с аудиторией public появляется или меняет версию только из версии, согласованной по правилу пространства не автором, либо срочной правкой или переводом уже публичной статьи (решение 13 плана K2). Для любого актора, включая владельца базы';

-- Срабатывает и на каскад аудитории со статьи (hdk_published_f2 ON UPDATE CASCADE).
CREATE TRIGGER t_hdk_published_public_guard
  BEFORE INSERT OR UPDATE ON hdk_published
  FOR EACH ROW EXECUTE FUNCTION app.hdk_published_public_guard();

-- ---------------------------------------------------------------------------
-- 2. Перенос статьи с опубликованной копией
-- ---------------------------------------------------------------------------
CREATE FUNCTION app.kb_article_has_copy(article uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT app.actor_type() IN ('staff', 'system') AND EXISTS (SELECT 1 FROM public.hdk_published p WHERE p.article_id = article) $$;
COMMENT ON FUNCTION app.kb_article_has_copy(uuid) IS 'Есть ли у статьи копия для читателей (на любом языке, видимая актору или нет). Не сотруднику и не системе ложь';

-- Триггер этапа 1 app.hdk_articles_guard() не меняется. Триггеры BEFORE идут по алфавиту: этот после
-- t_hdk_articles_assign_space и видит новое пространство переключателя "только через сотрудника".
CREATE FUNCTION app.hdk_articles_move_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  need integer;
BEGIN
  IF app.actor_type() = 'staff' AND NEW.space_id IS DISTINCT FROM OLD.space_id THEN
    -- Сужение аудитории (переключатель "только через сотрудника" в сторону internal) закрывает статью от читателей и
    -- остаётся автору, как на этапе 1 (FR-SOL-17): первая линия скрывает неверное решение сразу.
    need := CASE WHEN app.kb_article_has_copy(OLD.article_id) AND app.audience_rank(NEW.audience) >= app.audience_rank(OLD.audience) THEN 4 ELSE 2 END;
    IF app.kb_level(OLD.space_id) < need OR app.kb_level(NEW.space_id) < need THEN
      RAISE EXCEPTION 'Статья: перенос опубликованной статьи требует уровня публикующего в обоих пространствах' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_articles_move_guard() IS 'Триггер: статью с опубликованной копией переносит между пространствами без сужения аудитории публикующий, уровень 4 в исходном и целевом; без копии и при сужении аудитории автор, уровень 2 в обоих (решение 14 плана K2, решение 0212)';

CREATE TRIGGER t_hdk_articles_move_guard
  BEFORE UPDATE ON hdk_articles
  FOR EACH ROW EXECUTE FUNCTION app.hdk_articles_move_guard();

-- ---------------------------------------------------------------------------
-- 3. Архив по дате
-- ---------------------------------------------------------------------------
ALTER TABLE hdk_articles ADD COLUMN archive_at timestamptz;
ALTER TABLE hdk_articles ADD COLUMN replaced_by_id uuid;
ALTER TABLE hdk_articles ADD CONSTRAINT hdk_articles_f7 FOREIGN KEY (replaced_by_id) REFERENCES hdk_articles (article_id);
ALTER TABLE hdk_articles ADD CONSTRAINT hdk_articles_c13 CHECK (replaced_by_id IS DISTINCT FROM article_id);
CREATE INDEX hdk_articles_i7 ON hdk_articles (replaced_by_id);
CREATE INDEX hdk_articles_i8 ON hdk_articles (archive_at) WHERE archive_at IS NOT NULL;
COMMENT ON COLUMN hdk_articles.archive_at IS 'Когда снять статью в архив (KB-24, "в архив с"). Ставит публикующий (уровень 4), архивирует задача kb.archive_due и очищает поле';
COMMENT ON COLUMN hdk_articles.replaced_by_id IS 'Статья, которая заменяет эту после архива (ссылку на замену показывает страница чтения, веха K3). Ставит публикующий';
COMMENT ON CONSTRAINT hdk_articles_f7 ON hdk_articles IS 'Замена: другая статья';
COMMENT ON CONSTRAINT hdk_articles_c13 ON hdk_articles IS 'Статья не заменяет саму себя';
COMMENT ON INDEX hdk_articles_i7 IS 'Внешний ключ замены';
COMMENT ON INDEX hdk_articles_i8 IS 'Задача kb.archive_due: статьи с назначенной датой архива';

CREATE FUNCTION app.hdk_articles_archive_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF app.actor_type() = 'staff' AND app.kb_level(NEW.space_id) < 4 AND (TG_OP = 'INSERT' AND (NEW.archive_at IS NOT NULL OR NEW.replaced_by_id IS NOT NULL)
     OR TG_OP = 'UPDATE' AND (NEW.archive_at IS DISTINCT FROM OLD.archive_at OR NEW.replaced_by_id IS DISTINCT FROM OLD.replaced_by_id)) THEN
    RAISE EXCEPTION 'Статья: дату архива и замену ставит публикующий' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_articles_archive_guard() IS 'Триггер: дату архива и статью-замену меняет публикующий (уровень 4) пространства статьи и система';

CREATE TRIGGER t_hdk_articles_archive_guard
  BEFORE INSERT OR UPDATE ON hdk_articles
  FOR EACH ROW EXECUTE FUNCTION app.hdk_articles_archive_guard();
