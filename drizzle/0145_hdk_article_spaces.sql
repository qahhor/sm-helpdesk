-- Статьи в пространствах (веха K0, задача 3; ТЗ 18.5, 18.8, 18.10; KB-34, KB-35; K-I3..K-I6; решения 0188 и 0191):
-- у каждой статьи пространство и раздел, права сотрудника на статьи по уровню в пространстве, шесть видов статей.
--
-- 1. Распределение решений этапа 1 (KB-35, ТЗ 18.8 строка 4426): статья с аудиторией internal ("только через
--    сотрудника", FR-SOL-17) во "Внутреннее", с clients в "Для клиентов". Номер, адрес, slug, версии, переводы,
--    источники, сигнатуры, исходы подсказки, счётчики и hdt_tickets.solution_id не меняются: меняются только новые
--    колонки. Таблицы под FORCE ROW LEVEL SECURITY, политики изменения для владельца базы нет, поэтому колонки
--    заполняются перезаписью таблицы (смена типа с выражением USING, как в миграциях 0078 и 0135): перезапись идёт мимо
--    RLS, принуждение не снимается, триггеры отметок не вызываются (modified_on прежний). Раздел по модулю (решение
--    0188, пункт 6) ставит команда hub kb:distribute от имени системы: справочник модулей владелец базы не читает, а
--    журнал аудита (строка kb.spaces_distributed) пишет только актор (решение 0191, пункт 5).
-- 2. Статья не шире пространства (ТЗ 18.10, строки 4725-4730): hdk_articles.space_max_audience повторяет
--    hdk_spaces.max_audience каскадом составного ключа, ограничение сравнивает ширину аудиторий. Сузить аудиторию
--    пространства, пока в нём есть статьи шире, нельзя (триггер с числом статей).
-- 3. Копия для читателей и индекс получают пространство (и копия раздел) каскадом от статьи, как аудиторию
--    (решение 0047, пункт 4). Раздел копии держит колонка section_key (пустой раздел это нулевой идентификатор):
--    составной внешний ключ с пустым значением не каскадируется.
-- 4. Политики сотрудника на статьях и дочерних таблицах переходят с app.is_internal(), app.kb_can_write() и
--    app.kb_can_publish() на уровень в пространстве статьи: чтение с 1, черновики с 2, публикация и архив с 4 (ТЗ
--    18.10, строки 4717-4723). При уровнях ролей по умолчанию (миграция 0144) каждая роль видит и пишет то же, что до
--    вехи (решение 0188, пункт 4; проверка снимком прав в tests/integration/kb-distribution.test.ts). Система читает и
--    пишет как раньше. Политики клиента и посетителя, ограничения аудитории (поток A вехи K0), политики агента
--    (миграция 0113) и владельца (представления агента, 0110) не меняются. Каждый DROP POLICY здесь с парным
--    CREATE POLICY.
-- 5. Вид статьи (KB-34): solution, instruction, faq, release_note, regulation, ai_fragment; regulation только internal.
-- 6. Смена аудитории между clients и internal переносит статью между "Для клиентов" и "Внутренним" в той же строке
--    (решение 9 плана K0): переключатель "только через сотрудника" этапа 1 работает как раньше.

-- ---------------------------------------------------------------------------
-- Вспомогательные функции с правами владельца: пространство и раздел по коду и модулю видны независимо от уровня
-- актора (политики *_owner_select миграции 0144)
-- ---------------------------------------------------------------------------
CREATE FUNCTION app.kb_space_by_code(space_code text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT s.space_id FROM public.hdk_spaces s WHERE s.code = space_code $$;
COMMENT ON FUNCTION app.kb_space_by_code(text) IS 'Пространство по постоянному коду (help, clients, internal)';

CREATE FUNCTION app.kb_space_code(space uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT s.code FROM public.hdk_spaces s WHERE s.space_id = space $$;
COMMENT ON FUNCTION app.kb_space_code(uuid) IS 'Код пространства';

CREATE FUNCTION app.kb_space_max_audience(space uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT s.max_audience FROM public.hdk_spaces s WHERE s.space_id = space $$;
COMMENT ON FUNCTION app.kb_space_max_audience(uuid) IS 'Самая широкая аудитория пространства';

CREATE FUNCTION app.kb_module_section(space uuid, module uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT s.section_id FROM public.hdk_sections s
   WHERE s.space_id = space AND s.module_id = module AND s.parent_id IS NULL
   ORDER BY s.position, s.number LIMIT 1
$$;
COMMENT ON FUNCTION app.kb_module_section(uuid, uuid) IS 'Раздел модуля верхнего уровня в пространстве (распределение по разделам модулей, решение 0188, пункт 6). Пусто, если его нет';

CREATE FUNCTION app.kb_section_module(section uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT s.module_id FROM public.hdk_sections s WHERE s.section_id = section $$;
COMMENT ON FUNCTION app.kb_section_module(uuid) IS 'Модуль раздела';

-- ---------------------------------------------------------------------------
-- hdk_articles: пространство, раздел, повтор аудитории пространства
-- ---------------------------------------------------------------------------
ALTER TABLE hdk_articles ADD COLUMN space_id uuid;
ALTER TABLE hdk_articles ADD COLUMN section_id uuid;
ALTER TABLE hdk_articles ADD COLUMN space_max_audience text;

-- Распределение (п. 1): перезапись таблицы. Аудитория public до вехи K0 не существовала.
ALTER TABLE hdk_articles
  ALTER COLUMN space_id TYPE uuid USING (coalesce(space_id, CASE audience WHEN 'internal' THEN '019ac000-0000-7000-8000-000000000003'::uuid ELSE '019ac000-0000-7000-8000-000000000002'::uuid END)),
  ALTER COLUMN space_max_audience TYPE text USING (coalesce(space_max_audience, CASE audience WHEN 'internal' THEN 'internal' ELSE 'clients' END));

ALTER TABLE hdk_articles ALTER COLUMN space_id SET NOT NULL;
ALTER TABLE hdk_articles ALTER COLUMN space_max_audience SET NOT NULL;
-- Раздел копии для читателей (п. 3): пустой раздел нулевым идентификатором, чтобы каскад шёл и при снятии раздела.
ALTER TABLE hdk_articles ADD COLUMN section_key uuid NOT NULL GENERATED ALWAYS AS (coalesce(section_id, '00000000-0000-0000-0000-000000000000'::uuid)) STORED;

ALTER TABLE hdk_articles ADD CONSTRAINT hdk_articles_f5 FOREIGN KEY (space_id, space_max_audience) REFERENCES hdk_spaces (space_id, max_audience) ON UPDATE CASCADE;
-- Раздел из того же пространства (ключ на hdk_sections_u2): пустой раздел ключ не проверяет.
ALTER TABLE hdk_articles ADD CONSTRAINT hdk_articles_f6 FOREIGN KEY (section_id, space_id) REFERENCES hdk_sections (section_id, space_id);
-- Цель составного ключа копии для читателей: пространство и раздел копии всегда равны статье.
ALTER TABLE hdk_articles ADD CONSTRAINT hdk_articles_u4 UNIQUE (article_id, space_id, section_key);
ALTER TABLE hdk_articles ADD CONSTRAINT hdk_articles_c11 CHECK (app.audience_rank(audience) <= app.audience_rank(space_max_audience));
ALTER TABLE hdk_articles DROP CONSTRAINT hdk_articles_c1;
ALTER TABLE hdk_articles ADD CONSTRAINT hdk_articles_c1 CHECK (type IN ('solution', 'instruction', 'faq', 'release_note', 'regulation', 'ai_fragment'));
ALTER TABLE hdk_articles ADD CONSTRAINT hdk_articles_c12 CHECK (type <> 'regulation' OR audience = 'internal');

CREATE INDEX hdk_articles_i5 ON hdk_articles (space_id, section_id);
CREATE INDEX hdk_articles_i6 ON hdk_articles (section_id, space_id);

-- Уровень сотрудника в пространстве статьи; система всегда может. Для политик записи дочерних таблиц.
CREATE FUNCTION app.kb_article_at(article uuid, min_level integer) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() = 'system'
      OR (app.actor_type() = 'staff' AND EXISTS (SELECT 1 FROM public.hdk_articles a WHERE a.article_id = article AND app.kb_level(a.space_id) >= min_level))
$$;
COMMENT ON FUNCTION app.kb_article_at(uuid, integer) IS 'Истина для системы и для сотрудника с уровнем не ниже min_level в пространстве статьи: 2 черновики, 4 публикация (ТЗ 18.5)';

COMMENT ON COLUMN hdk_articles.type IS 'Вид статьи (KB-34): solution, instruction, faq, release_note, regulation (только internal), ai_fragment';
COMMENT ON COLUMN hdk_articles.space_id IS 'Пространство статьи (KB-33). Без значения при вставке ставит триггер по аудитории; смена аудитории между clients и internal переносит статью между "Для клиентов" и "Внутренним". Копия и индекс следуют каскадом';
COMMENT ON COLUMN hdk_articles.section_id IS 'Раздел того же пространства (hdk_articles_f6). Пусто: без раздела';
COMMENT ON COLUMN hdk_articles.space_max_audience IS 'Повтор hdk_spaces.max_audience каскадом (hdk_articles_f5): по нему ограничение hdk_articles_c11 не даёт открыть статью шире пространства';
COMMENT ON COLUMN hdk_articles.section_key IS 'Раздел для каскада в копию для читателей: section_id или нулевой идентификатор. Вычисляет база';

CREATE FUNCTION app.hdk_articles_space() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  target uuid;
  old_code text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.space_id IS NULL THEN
      NEW.space_id := app.kb_space_by_code(CASE NEW.audience WHEN 'internal' THEN 'internal' WHEN 'public' THEN 'help' ELSE 'clients' END);
    END IF;
  ELSIF NEW.audience IS DISTINCT FROM OLD.audience AND NEW.space_id IS NOT DISTINCT FROM OLD.space_id THEN
    -- Переключатель "только через сотрудника" (FR-SOL-17): статья пространств по умолчанию clients и internal идёт
    -- в пространство своей новой аудитории, раздел модуля в нём, если он есть. Аудиторию public в K0 ставит только
    -- система (решение 0188, пункт 5): такая статья идёт в Справку.
    old_code := app.kb_space_code(OLD.space_id);
    target := app.kb_space_by_code(CASE NEW.audience WHEN 'internal' THEN 'internal' WHEN 'public' THEN 'help' ELSE 'clients' END);
    IF old_code IN ('internal', 'clients') AND target IS DISTINCT FROM OLD.space_id THEN
      NEW.space_id := target;
      IF NEW.section_id IS NOT DISTINCT FROM OLD.section_id THEN
        NEW.section_id := CASE WHEN OLD.section_id IS NULL THEN NULL ELSE app.kb_module_section(target, app.kb_section_module(OLD.section_id)) END;
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'INSERT' OR NEW.space_id IS DISTINCT FROM OLD.space_id THEN
    NEW.space_max_audience := app.kb_space_max_audience(NEW.space_id);
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_articles_space() IS 'Триггер: пространство новой статьи по аудитории, перенос между "Для клиентов" и "Внутренним" при смене аудитории, повтор max_audience пространства';

-- Триггеры BEFORE идут по алфавиту имён: этот раньше t_hdk_articles_guard, и проверка прав на расширение аудитории
-- видит уже новое пространство статьи.
CREATE TRIGGER t_hdk_articles_assign_space
  BEFORE INSERT OR UPDATE OF audience, space_id, section_id ON hdk_articles
  FOR EACH ROW EXECUTE FUNCTION app.hdk_articles_space();
-- Три триггера заполнения пространства срабатывают и при session_replication_role = replica (загрузка без триггеров
-- защиты в тестах и при переносе данных): без них строка не получила бы обязательное пространство. Прав они не дают.
ALTER TABLE hdk_articles ENABLE ALWAYS TRIGGER t_hdk_articles_assign_space;

-- Триггер этапа 1 (в редакции миграции 0143) с проверкой уровня вместо роли: открыть опубликованное решение шире может только публикующий
-- (уровень 4) в пространстве, куда статья попадает. При уровнях по умолчанию это те же agent_l2, care, admin.
CREATE OR REPLACE FUNCTION app.hdk_articles_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.number IS DISTINCT FROM OLD.number THEN
    RAISE EXCEPTION 'Статья: номер не меняется' USING ERRCODE = '42501';
  END IF;
  IF app.actor_type() = 'staff' AND (NEW.shown_count IS DISTINCT FROM OLD.shown_count OR NEW.helped_count IS DISTINCT FROM OLD.helped_count
     OR NEW.not_helped_count IS DISTINCT FROM OLD.not_helped_count) THEN
    RAISE EXCEPTION 'Статья: счётчики подсказки пишет только система' USING ERRCODE = '42501';
  END IF;
  IF app.audience_rank(NEW.audience) > app.audience_rank(OLD.audience) AND app.actor_type() = 'staff' AND app.kb_level(NEW.space_id) < 4
     AND EXISTS (SELECT 1 FROM hdk_published p WHERE p.article_id = OLD.article_id) THEN
    RAISE EXCEPTION 'Статья: открыть опубликованное решение шире может только роль публикации' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_articles_guard() IS 'Триггер: номер не меняется, счётчики пишет система, открыть опубликованное решение шире может только публикующий (уровень 4) пространства статьи';

-- ---------------------------------------------------------------------------
-- hdk_spaces: сузить аудиторию нельзя, пока есть статьи шире
-- ---------------------------------------------------------------------------
CREATE FUNCTION app.hdk_space_wider_articles(space uuid, space_max text) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT count(*)::integer FROM public.hdk_articles a WHERE a.space_id = space AND app.audience_rank(a.audience) > app.audience_rank(space_max) $$;
COMMENT ON FUNCTION app.hdk_space_wider_articles(uuid, text) IS 'Сколько статей пространства шире аудитории space_max: все, а не только видимые актору';

CREATE FUNCTION app.hdk_spaces_audience_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  wider integer;
BEGIN
  IF app.audience_rank(NEW.max_audience) < app.audience_rank(OLD.max_audience) THEN
    wider := app.hdk_space_wider_articles(NEW.space_id, NEW.max_audience);
    IF wider > 0 THEN
      RAISE EXCEPTION 'Пространство: % статей шире новой аудитории, сначала сузьте их', wider USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_spaces_audience_guard() IS 'Триггер: сузить max_audience пространства нельзя, пока в нём есть статьи шире (ошибка с числом статей)';

CREATE TRIGGER t_hdk_spaces_audience_guard
  BEFORE UPDATE OF max_audience ON hdk_spaces
  FOR EACH ROW EXECUTE FUNCTION app.hdk_spaces_audience_guard();

-- ---------------------------------------------------------------------------
-- hdk_published: пространство и раздел каскадом от статьи, вид статьи
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.hdk_article_space(article uuid) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT a.space_id FROM public.hdk_articles a WHERE a.article_id = article $$;

ALTER TABLE hdk_published ADD COLUMN space_id uuid;
ALTER TABLE hdk_published ADD COLUMN section_key uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000';
-- Владелец читает статьи политикой hdk_articles_owner_select (миграция 0110). У распределённых статей раздела нет.
ALTER TABLE hdk_published ALTER COLUMN space_id TYPE uuid USING (coalesce(space_id, pg_temp.hdk_article_space(article_id)));
DROP FUNCTION pg_temp.hdk_article_space(uuid);
ALTER TABLE hdk_published ALTER COLUMN space_id SET NOT NULL;
ALTER TABLE hdk_published ADD COLUMN section_id uuid GENERATED ALWAYS AS (nullif(section_key, '00000000-0000-0000-0000-000000000000'::uuid)) STORED;

ALTER TABLE hdk_published ADD CONSTRAINT hdk_published_f4 FOREIGN KEY (article_id, space_id, section_key) REFERENCES hdk_articles (article_id, space_id, section_key) ON UPDATE CASCADE;
-- Цель внешнего ключа индекса: строка индекса повторяет пространство копии.
ALTER TABLE hdk_published ADD CONSTRAINT hdk_published_u4 UNIQUE (published_id, space_id);
ALTER TABLE hdk_published DROP CONSTRAINT hdk_published_c2;
ALTER TABLE hdk_published ADD CONSTRAINT hdk_published_c2 CHECK (type IN ('solution', 'instruction', 'faq', 'release_note', 'regulation', 'ai_fragment'));
ALTER TABLE hdk_published ADD CONSTRAINT hdk_published_c8 CHECK (type <> 'regulation' OR audience = 'internal');

CREATE INDEX hdk_published_i2 ON hdk_published (space_id);

COMMENT ON COLUMN hdk_published.type IS 'Вид статьи на момент публикации (KB-34)';
COMMENT ON COLUMN hdk_published.space_id IS 'Пространство статьи: ставит база при вставке, следует за статьёй каскадом (hdk_published_f4)';
COMMENT ON COLUMN hdk_published.section_key IS 'Раздел статьи или нулевой идентификатор: следует за статьёй каскадом (hdk_published_f4)';
COMMENT ON COLUMN hdk_published.section_id IS 'Раздел статьи для читателей (страницы разделов, веха K3). Вычисляет база из section_key';

CREATE FUNCTION app.hdk_published_space() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.space_id IS NULL THEN
    SELECT a.space_id, a.section_key INTO NEW.space_id, NEW.section_key FROM hdk_articles a WHERE a.article_id = NEW.article_id;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_published_space() IS 'Триггер: пространство и раздел новой копии берутся из статьи';

CREATE TRIGGER t_hdk_published_space
  BEFORE INSERT ON hdk_published
  FOR EACH ROW EXECUTE FUNCTION app.hdk_published_space();
ALTER TABLE hdk_published ENABLE ALWAYS TRIGGER t_hdk_published_space;

-- ---------------------------------------------------------------------------
-- hdk_search_documents: пространство каскадом от копии (решение 12 плана K0), вид статьи
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.hdk_published_space(published uuid) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT p.space_id FROM public.hdk_published p WHERE p.published_id = published $$;

ALTER TABLE hdk_search_documents ADD COLUMN space_id uuid;
-- Владелец читает копии политикой hdk_published_owner_select (миграция 0110). У строк идей пространства нет.
ALTER TABLE hdk_search_documents ALTER COLUMN space_id TYPE uuid USING (CASE WHEN published_id IS NULL THEN NULL ELSE pg_temp.hdk_published_space(published_id) END);
DROP FUNCTION pg_temp.hdk_published_space(uuid);

ALTER TABLE hdk_search_documents ADD CONSTRAINT hdk_search_documents_f3 FOREIGN KEY (published_id, space_id) REFERENCES hdk_published (published_id, space_id) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE hdk_search_documents DROP CONSTRAINT hdk_search_documents_c3;
ALTER TABLE hdk_search_documents ADD CONSTRAINT hdk_search_documents_c3 CHECK (article_type IS NULL OR article_type IN ('solution', 'instruction', 'faq', 'release_note', 'regulation', 'ai_fragment'));
ALTER TABLE hdk_search_documents ADD CONSTRAINT hdk_search_documents_c7 CHECK ((space_id IS NULL) = (published_id IS NULL));

CREATE INDEX hdk_search_documents_i6 ON hdk_search_documents (space_id);

COMMENT ON COLUMN hdk_search_documents.article_type IS 'Вид статьи (KB-34). У идей пусто';
COMMENT ON COLUMN hdk_search_documents.space_id IS 'Пространство статьи: ставит база при вставке, следует за копией каскадом (hdk_search_documents_f3). По нему сотрудник с уровнем 0 не находит статей пространства. У идей пусто';

CREATE FUNCTION app.hdk_search_documents_space() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.space_id IS NULL AND NEW.published_id IS NOT NULL THEN
    SELECT p.space_id INTO NEW.space_id FROM hdk_published p WHERE p.published_id = NEW.published_id;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_search_documents_space() IS 'Триггер: пространство новой строки индекса статьи берётся из копии';

CREATE TRIGGER t_hdk_search_documents_space
  BEFORE INSERT ON hdk_search_documents
  FOR EACH ROW EXECUTE FUNCTION app.hdk_search_documents_space();
ALTER TABLE hdk_search_documents ENABLE ALWAYS TRIGGER t_hdk_search_documents_space;

-- ---------------------------------------------------------------------------
-- Триггер переводов этапа 1 с уровнем вместо роли
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.hdk_article_translations_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF app.actor_type() <> 'staff' OR app.kb_article_at(NEW.article_id, 4) THEN
    RETURN NEW;
  END IF;
  IF (TG_OP = 'INSERT' AND NEW.published_version_id IS NOT NULL)
     OR (TG_OP = 'UPDATE' AND (NEW.published_version_id IS DISTINCT FROM OLD.published_version_id OR NEW.status IS DISTINCT FROM OLD.status
                               OR NEW.article_id IS DISTINCT FROM OLD.article_id OR NEW.locale IS DISTINCT FROM OLD.locale)) THEN
    RAISE EXCEPTION 'Перевод: опубликованную версию и состояние меняет только роль публикации' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_article_translations_guard() IS 'Триггер: действующую версию и состояние перевода меняют только публикующие (уровень 4 в пространстве статьи) и система';

-- ---------------------------------------------------------------------------
-- Политики сотрудника по уровню в пространстве (п. 4)
-- ---------------------------------------------------------------------------
DROP POLICY hdk_articles_internal_select ON hdk_articles;
DROP POLICY hdk_articles_writer_insert ON hdk_articles;
DROP POLICY hdk_articles_writer_update ON hdk_articles;
DROP POLICY hdk_articles_publisher_update ON hdk_articles;
CREATE POLICY hdk_articles_staff_select ON hdk_articles FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND space_id = ANY ((SELECT app.kb_spaces(1))::uuid[]));
CREATE POLICY hdk_articles_system_select ON hdk_articles FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_articles_writer_insert ON hdk_articles FOR INSERT TO hub_app
  WITH CHECK ((app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND space_id = ANY ((SELECT app.kb_spaces(2))::uuid[]))) AND status = 'active');
CREATE POLICY hdk_articles_writer_update ON hdk_articles FOR UPDATE TO hub_app
  USING ((app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND space_id = ANY ((SELECT app.kb_spaces(2))::uuid[]))) AND status = 'active')
  WITH CHECK ((app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND space_id = ANY ((SELECT app.kb_spaces(2))::uuid[]))) AND status = 'active');
CREATE POLICY hdk_articles_publisher_update ON hdk_articles FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND space_id = ANY ((SELECT app.kb_spaces(4))::uuid[])))
  WITH CHECK (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND space_id = ANY ((SELECT app.kb_spaces(4))::uuid[])));
COMMENT ON POLICY hdk_articles_staff_select ON hdk_articles IS 'Сотрудник читает статьи пространств, где его уровень не ниже 1. Клиент не читает: его текст только в hdk_published';
COMMENT ON POLICY hdk_articles_system_select ON hdk_articles IS 'Система читает все статьи';
COMMENT ON POLICY hdk_articles_writer_insert ON hdk_articles IS 'Статью заводит сотрудник с уровнем 2 (автор) в её пространстве и система. По умолчанию agent_l1, agent_l2, care, admin';
COMMENT ON POLICY hdk_articles_writer_update ON hdk_articles IS 'Действующую статью правит автор (уровень 2) её пространства: модуль, аудиторию, раздел. Перенос только в пространство, где он тоже автор';
COMMENT ON POLICY hdk_articles_publisher_update ON hdk_articles IS 'Архив и возврат из него: публикующий (уровень 4) пространства и система (FR-SOL-05, решение 11)';

DROP POLICY hdk_article_versions_internal_select ON hdk_article_versions;
DROP POLICY hdk_article_versions_writer_insert ON hdk_article_versions;
DROP POLICY hdk_article_versions_writer_update ON hdk_article_versions;
DROP POLICY hdk_article_versions_publisher_insert ON hdk_article_versions;
DROP POLICY hdk_article_versions_publisher_update ON hdk_article_versions;
CREATE POLICY hdk_article_versions_staff_select ON hdk_article_versions FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND EXISTS (SELECT 1 FROM hdk_articles a WHERE a.article_id = hdk_article_versions.article_id));
CREATE POLICY hdk_article_versions_system_select ON hdk_article_versions FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_article_versions_writer_insert ON hdk_article_versions FOR INSERT TO hub_app WITH CHECK (app.kb_article_at(article_id, 2) AND state = 'draft');
CREATE POLICY hdk_article_versions_writer_update ON hdk_article_versions FOR UPDATE TO hub_app
  USING (app.kb_article_at(article_id, 2) AND state = 'draft') WITH CHECK (app.kb_article_at(article_id, 2) AND state = 'draft');
CREATE POLICY hdk_article_versions_publisher_insert ON hdk_article_versions FOR INSERT TO hub_app WITH CHECK (app.kb_article_at(article_id, 4));
CREATE POLICY hdk_article_versions_publisher_update ON hdk_article_versions FOR UPDATE TO hub_app USING (app.kb_article_at(article_id, 4)) WITH CHECK (app.kb_article_at(article_id, 4));
COMMENT ON POLICY hdk_article_versions_staff_select ON hdk_article_versions IS 'Версии читает сотрудник, которому видна статья (уровень 1 в её пространстве). Клиент не читает ни черновиков, ни истории';
COMMENT ON POLICY hdk_article_versions_system_select ON hdk_article_versions IS 'Система читает все версии';
COMMENT ON POLICY hdk_article_versions_writer_insert ON hdk_article_versions IS 'Черновик создаёт автор (уровень 2) пространства статьи и система (машинный перевод, черновик из обращения)';
COMMENT ON POLICY hdk_article_versions_writer_update ON hdk_article_versions IS 'Черновик правит автор пространства статьи и система; опубликованной версию он не делает';
COMMENT ON POLICY hdk_article_versions_publisher_insert ON hdk_article_versions IS 'Публикующий (уровень 4) пространства статьи и система создают версию в любом состоянии';
COMMENT ON POLICY hdk_article_versions_publisher_update ON hdk_article_versions IS 'Публикация и смена прежней версии: публикующий пространства статьи и система (FR-SOL-05)';

DROP POLICY hdk_article_translations_internal_select ON hdk_article_translations;
DROP POLICY hdk_article_translations_writer_insert ON hdk_article_translations;
DROP POLICY hdk_article_translations_writer_update ON hdk_article_translations;
CREATE POLICY hdk_article_translations_staff_select ON hdk_article_translations FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND EXISTS (SELECT 1 FROM hdk_articles a WHERE a.article_id = hdk_article_translations.article_id));
CREATE POLICY hdk_article_translations_system_select ON hdk_article_translations FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_article_translations_writer_insert ON hdk_article_translations FOR INSERT TO hub_app WITH CHECK (app.kb_article_at(article_id, 2));
CREATE POLICY hdk_article_translations_writer_update ON hdk_article_translations FOR UPDATE TO hub_app USING (app.kb_article_at(article_id, 2)) WITH CHECK (app.kb_article_at(article_id, 2));
COMMENT ON POLICY hdk_article_translations_staff_select ON hdk_article_translations IS 'Языки статьи читает сотрудник, которому видна статья. Клиент не читает';
COMMENT ON POLICY hdk_article_translations_system_select ON hdk_article_translations IS 'Система читает все языки статей';
COMMENT ON POLICY hdk_article_translations_writer_insert ON hdk_article_translations IS 'Язык добавляет автор пространства статьи и система; опубликованную версию ставит только публикующий (триггер)';
COMMENT ON POLICY hdk_article_translations_writer_update ON hdk_article_translations IS 'Черновик и адрес меняет автор пространства статьи и система; версию и состояние только публикующий (триггер)';

DROP POLICY hdk_article_sources_internal_select ON hdk_article_sources;
DROP POLICY hdk_article_sources_writer_insert ON hdk_article_sources;
CREATE POLICY hdk_article_sources_staff_select ON hdk_article_sources FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND EXISTS (SELECT 1 FROM hdk_articles a WHERE a.article_id = hdk_article_sources.article_id));
CREATE POLICY hdk_article_sources_system_select ON hdk_article_sources FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_article_sources_writer_insert ON hdk_article_sources FOR INSERT TO hub_app WITH CHECK (app.kb_article_at(article_id, 2));
COMMENT ON POLICY hdk_article_sources_staff_select ON hdk_article_sources IS 'Источник решения видит сотрудник, которому видна статья (FR-SOL-02)';
COMMENT ON POLICY hdk_article_sources_system_select ON hdk_article_sources IS 'Система читает все источники решений';
COMMENT ON POLICY hdk_article_sources_writer_insert ON hdk_article_sources IS 'Источник ставит автор пространства статьи и система при создании решения из обращения';

DROP POLICY hdk_article_files_internal_select ON hdk_article_files;
DROP POLICY hdk_article_files_writer_insert ON hdk_article_files;
CREATE POLICY hdk_article_files_staff_select ON hdk_article_files FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND EXISTS (SELECT 1 FROM hdk_articles a WHERE a.article_id = hdk_article_files.article_id));
CREATE POLICY hdk_article_files_system_select ON hdk_article_files FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_article_files_writer_insert ON hdk_article_files FOR INSERT TO hub_app WITH CHECK (app.kb_article_at(article_id, 2) AND scan_status = 'pending');
COMMENT ON POLICY hdk_article_files_staff_select ON hdk_article_files IS 'Файлы статьи видит сотрудник, которому видна статья';
COMMENT ON POLICY hdk_article_files_system_select ON hdk_article_files IS 'Система читает все файлы статей';
COMMENT ON POLICY hdk_article_files_writer_insert ON hdk_article_files IS 'Файл загружает автор пространства статьи и система, всегда на проверку антивирусом';

DROP POLICY hdk_published_internal_select ON hdk_published;
DROP POLICY hdk_published_publisher_insert ON hdk_published;
DROP POLICY hdk_published_publisher_update ON hdk_published;
DROP POLICY hdk_published_publisher_delete ON hdk_published;
CREATE POLICY hdk_published_staff_select ON hdk_published FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND space_id = ANY ((SELECT app.kb_spaces(1))::uuid[]));
CREATE POLICY hdk_published_system_select ON hdk_published FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_published_publisher_insert ON hdk_published FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND space_id = ANY ((SELECT app.kb_spaces(4))::uuid[])));
CREATE POLICY hdk_published_publisher_update ON hdk_published FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND space_id = ANY ((SELECT app.kb_spaces(4))::uuid[])))
  WITH CHECK (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND space_id = ANY ((SELECT app.kb_spaces(4))::uuid[])));
CREATE POLICY hdk_published_publisher_delete ON hdk_published FOR DELETE TO hub_app
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND space_id = ANY ((SELECT app.kb_spaces(4))::uuid[])));
COMMENT ON POLICY hdk_published_staff_select ON hdk_published IS 'Сотрудник читает опубликованное в пространствах, где его уровень не ниже 1';
COMMENT ON POLICY hdk_published_system_select ON hdk_published IS 'Система читает все опубликованные статьи';
COMMENT ON POLICY hdk_published_publisher_insert ON hdk_published IS 'Копию пишет публикация: публикующий (уровень 4) пространства и система (FR-SOL-05)';
COMMENT ON POLICY hdk_published_publisher_update ON hdk_published IS 'Копию обновляет публикация: публикующий пространства и система';
COMMENT ON POLICY hdk_published_publisher_delete ON hdk_published IS 'Копию снимает архив: публикующий пространства и система (решение 11)';

DROP POLICY hdk_search_documents_internal_select ON hdk_search_documents;
DROP POLICY hdk_search_documents_publisher_delete ON hdk_search_documents;
CREATE POLICY hdk_search_documents_staff_select ON hdk_search_documents FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND (space_id IS NULL OR space_id = ANY ((SELECT app.kb_spaces(1))::uuid[])));
CREATE POLICY hdk_search_documents_system_select ON hdk_search_documents FOR SELECT TO hub_app USING (app.actor_type() = 'system');
-- Строки идей (без пространства) роли публикации решений удаляли и на этапе 1: право сохраняется как было.
CREATE POLICY hdk_search_documents_publisher_delete ON hdk_search_documents FOR DELETE TO hub_app
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND space_id = ANY ((SELECT app.kb_spaces(4))::uuid[])) OR (space_id IS NULL AND app.kb_can_publish()));
COMMENT ON POLICY hdk_search_documents_staff_select ON hdk_search_documents IS 'Сотрудник находит статьи пространств, где его уровень не ниже 1 (решение 12 плана K0), и все идеи';
COMMENT ON POLICY hdk_search_documents_system_select ON hdk_search_documents IS 'Система читает весь индекс';
COMMENT ON POLICY hdk_search_documents_publisher_delete ON hdk_search_documents IS 'Строки статьи снимает архив: публикующий пространства и система; строки идей как на этапе 1 роли публикации';
