-- Актуальность статьи (веха K2, задача 5; ТЗ KB-21 строка 4093, KB-09 строка 4081, SK7 строки 4303-4307, kb_articles
-- строка 4362; решения 16, 17 плана K2, docs/decisions/0213). У статьи есть владелец (owner_id этапа 1) и срок, до
-- которого она считается проверенной; просроченная или после релиза модуля получает пометку "требует проверки".
-- Читатели видят статью как раньше: пометка живёт только в hdk_articles.
--
-- Срок актуальности 180 суток ждёт подтверждения владельца (вопрос 5 плана K2): то же число в VERIFY_PERIOD_DAYS
-- (src/modules/hdk/pref.ts). Опубликованные до K2 статьи получают дату выкладки плюс срок, а не дату публикации:
-- иначе в первый день все решения пилота стали бы "требует проверки" (решение 17). Миграций K1 не касается.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_articles ADD COLUMN verified_until date;
ALTER TABLE hdk_articles ADD COLUMN needs_review_reason text;
ALTER TABLE hdk_articles ADD COLUMN needs_review_since timestamptz;
ALTER TABLE hdk_articles ADD COLUMN review_escalated_on timestamptz;

-- Заполнение перезаписью таблицы (как распределение статей в 0145): снимать FORCE ROW LEVEL SECURITY миграциям нельзя.
-- Владелец читает копии политикой hdk_published_owner_select (миграция 0110).
CREATE FUNCTION pg_temp.hdk_article_has_copy(article uuid) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT EXISTS (SELECT 1 FROM public.hdk_published p WHERE p.article_id = article) $$;
ALTER TABLE hdk_articles ALTER COLUMN verified_until TYPE date
  USING (CASE WHEN status = 'active' AND pg_temp.hdk_article_has_copy(article_id) THEN (now() AT TIME ZONE 'Asia/Tashkent')::date + 180 END);
DROP FUNCTION pg_temp.hdk_article_has_copy(uuid);

ALTER TABLE hdk_articles ADD CONSTRAINT hdk_articles_c14 CHECK (needs_review_reason IS NULL OR needs_review_reason IN ('expired', 'release', 'feedback', 'manual'));
ALTER TABLE hdk_articles ADD CONSTRAINT hdk_articles_c15 CHECK ((needs_review_reason IS NULL) = (needs_review_since IS NULL));
ALTER TABLE hdk_articles ADD CONSTRAINT hdk_articles_c16 CHECK (review_escalated_on IS NULL OR needs_review_reason IS NOT NULL);
CREATE INDEX hdk_articles_i9 ON hdk_articles (verified_until) WHERE needs_review_reason IS NULL AND verified_until IS NOT NULL;
CREATE INDEX hdk_articles_i10 ON hdk_articles (needs_review_since) WHERE needs_review_reason IS NOT NULL;

COMMENT ON COLUMN hdk_articles.verified_until IS 'До какой даты статья считается проверенной (KB-21), по Ташкенту. Ставит публикация оригинала и подтверждение актуальности: сегодня плюс срок; пусто: без напоминания';
COMMENT ON COLUMN hdk_articles.needs_review_reason IS 'Пометка "требует проверки": expired (срок истёк), release (релиз модуля, K6), feedback (отзывы, K3), manual (отправил публикующий). Пусто: пометки нет';
COMMENT ON COLUMN hdk_articles.needs_review_since IS 'Когда поставлена пометка "требует проверки": от неё 14 суток до передачи задачи управляющим (SK7)';
COMMENT ON COLUMN hdk_articles.review_escalated_on IS 'Когда задача проверки актуальности ушла управляющим пространства (один раз на пометку)';
COMMENT ON CONSTRAINT hdk_articles_c14 ON hdk_articles IS 'Четыре причины пометки "требует проверки"';
COMMENT ON CONSTRAINT hdk_articles_c15 ON hdk_articles IS 'Время пометки есть ровно у помеченной статьи';
COMMENT ON CONSTRAINT hdk_articles_c16 ON hdk_articles IS 'Передача управляющим только у помеченной статьи';
COMMENT ON INDEX hdk_articles_i9 IS 'Задача kb.freshness: статьи с истекающим сроком без пометки';
COMMENT ON INDEX hdk_articles_i10 IS 'Задача kb.freshness: помеченные статьи для передачи управляющим через 14 суток';

-- Управляющие пространства (уровень 5): адресаты задачи без владельца и после 14 суток.
CREATE FUNCTION app.kb_space_managers(space uuid) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE WHEN app.actor_type() NOT IN ('staff', 'system') THEN '{}'::uuid[] ELSE coalesce((
    SELECT array_agg(st.user_id ORDER BY st.user_id) FROM public.hdu_staff st WHERE st.state = 'active' AND app.kb_user_level(space, st.user_id) >= 5), '{}') END
$$;
COMMENT ON FUNCTION app.kb_space_managers(uuid) IS 'Действующие сотрудники с уровнем 5 в пространстве: управляющие, им уходит задача проверки актуальности. Не сотруднику и не системе пусто';

-- Поля актуальности сотрудник меняет с уровнем 4 в пространстве статьи; владелец с уровнем 2 только подтверждает
-- (срок продлевается, пометка снимается). Владельца меняет уровень 4 или сам владелец с уровнем 2 (передаёт статью,
-- массовое действие потока Г, решение 0215); новый владелец с уровнем 2 в пространстве.
CREATE FUNCTION app.hdk_articles_freshness_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  changed boolean;
BEGIN
  IF app.actor_type() NOT IN ('staff', 'system') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF app.actor_type() = 'staff' AND app.kb_level(NEW.space_id) < 4
       AND (NEW.verified_until IS NOT NULL OR NEW.needs_review_reason IS NOT NULL OR NEW.review_escalated_on IS NOT NULL) THEN
      RAISE EXCEPTION 'Статья: срок актуальности ставит публикующий' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  changed := NEW.verified_until IS DISTINCT FROM OLD.verified_until OR NEW.needs_review_reason IS DISTINCT FROM OLD.needs_review_reason
          OR NEW.needs_review_since IS DISTINCT FROM OLD.needs_review_since OR NEW.review_escalated_on IS DISTINCT FROM OLD.review_escalated_on;
  IF app.actor_type() = 'staff' AND changed AND app.kb_level(NEW.space_id) < 4
     AND NOT (OLD.owner_id IS NOT NULL AND OLD.owner_id = app.user_uuid() AND app.kb_level(NEW.space_id) >= 2
              AND NEW.needs_review_reason IS NULL AND NEW.review_escalated_on IS NULL) THEN
    RAISE EXCEPTION 'Статья: актуальность подтверждает владелец или публикующий' USING ERRCODE = '42501';
  END IF;
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    IF app.actor_type() = 'staff' AND app.kb_level(NEW.space_id) < 4
       AND NOT (OLD.owner_id IS NOT NULL AND OLD.owner_id = app.user_uuid() AND app.kb_level(NEW.space_id) >= 2) THEN
      RAISE EXCEPTION 'Статья: владельца меняет публикующий или сам владелец' USING ERRCODE = '42501';
    END IF;
    IF NEW.owner_id IS NOT NULL AND app.kb_user_level(NEW.space_id, NEW.owner_id) < 2 THEN
      RAISE EXCEPTION 'Статья: владелец с уровнем автора в пространстве статьи' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_articles_freshness_guard() IS 'Триггер: срок и пометку актуальности меняют система и публикующий (уровень 4), владелец с уровнем 2 только подтверждает; владельца меняет публикующий или сам владелец, новый владелец с уровнем автора (решение 16 плана K2)';

CREATE TRIGGER t_hdk_articles_freshness_guard
  BEFORE INSERT OR UPDATE ON hdk_articles
  FOR EACH ROW EXECUTE FUNCTION app.hdk_articles_freshness_guard();
