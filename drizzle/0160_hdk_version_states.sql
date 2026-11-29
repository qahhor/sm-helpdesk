-- Состояния версии и переходы (веха K2, задача 1; ТЗ 18.7 строки 4317-4342, 18.8 строка 4363; KB-09, KB-20; решения
-- 1-3, 9, 10 плана K2, docs/decisions/0210). Состояние есть у версии статьи на языке: draft (черновик), in_review (на
-- проверке), approved (утверждена), scheduled (запланирована), published (опубликована), superseded (заменена),
-- rejected (отклонена).
--
-- Политики отвечают, кто может трогать строку (уровень в пространстве статьи), триггер, какой переход разрешён: таблица
-- 18.7 с наименьшим уровнем перехода. Текст меняется только у черновика: с отправкой на проверку он замораживается.
-- Существующие политики этапа 1 и K0 не меняются, добавляются две разрешающие политики для переходов автора и
-- рецензента. Условия рецензии (назначенный рецензент, открытые замечания, все шаги правила, четыре глаза) добавляет
-- миграция 0161 вместе с таблицами рецензий, новой редакцией той же функции.
--
-- Публикация этапа 1 из черновика продолжается там, где правило пространства "один шаг с самопубликацией" ("Для
-- клиентов" и "Внутреннее"); перевод и срочная правка поверх опубликованной версии публикуются сразу в любом
-- пространстве (app.kb_direct_publish). Миграции K1 (0148-0159) эта не касается и на их объекты не ссылается.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Колонки и ограничения
-- ---------------------------------------------------------------------------
ALTER TABLE hdk_article_versions DROP CONSTRAINT hdk_article_versions_c5;
ALTER TABLE hdk_article_versions ADD CONSTRAINT hdk_article_versions_c5
  CHECK (state IN ('draft', 'in_review', 'approved', 'scheduled', 'published', 'superseded', 'rejected'));
COMMENT ON CONSTRAINT hdk_article_versions_c5 ON hdk_article_versions IS 'Семь состояний версии (ТЗ 18.8, строка 4363)';
COMMENT ON COLUMN hdk_article_versions.state IS 'draft (черновик), in_review (на проверке), approved (утверждена), scheduled (запланирована), published (действующая, копия в hdk_published), superseded (прежняя), rejected (отклонена, остаётся в истории). Переходы по таблице ТЗ 18.7 держит триггер';

-- Постоянные значения по умолчанию: колонки добавляются без перезаписи таблицы.
ALTER TABLE hdk_article_versions ADD COLUMN scheduled_at timestamptz;
ALTER TABLE hdk_article_versions ADD COLUMN is_urgent boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN hdk_article_versions.scheduled_at IS 'Когда опубликовать запланированную версию для читателей (KB-24). До этого времени читатели видят прежнюю версию';
COMMENT ON COLUMN hdk_article_versions.is_urgent IS 'Срочная правка (KB-44): опубликована сразу поверх действующей версии языка, идёт на последующую проверку второму сотруднику';

ALTER TABLE hdk_article_versions ADD CONSTRAINT hdk_article_versions_c10 CHECK (state <> 'scheduled' OR scheduled_at IS NOT NULL);
COMMENT ON CONSTRAINT hdk_article_versions_c10 ON hdk_article_versions IS 'У запланированной версии есть время публикации';

-- Одна рабочая версия на язык (решение 2 плана K2): пока версия на проверке или утверждена, второго черновика нет.
DROP INDEX hdk_article_versions_u3;
CREATE UNIQUE INDEX hdk_article_versions_u3 ON hdk_article_versions (article_id, locale) WHERE state IN ('draft', 'in_review', 'approved');
CREATE UNIQUE INDEX hdk_article_versions_u5 ON hdk_article_versions (article_id, locale) WHERE state = 'scheduled';
COMMENT ON INDEX hdk_article_versions_u3 IS 'Одна рабочая версия (черновик, на проверке, утверждена) на статью и язык';
COMMENT ON INDEX hdk_article_versions_u5 IS 'Одна запланированная версия на статью и язык; черновику срочной правки она не мешает';

-- ---------------------------------------------------------------------------
-- Прямая публикация черновика
-- ---------------------------------------------------------------------------
-- Правило читается через функцию с правами владельца: пространство сотруднику видно, но функцию зовёт и триггер под
-- любым актором. Не сотруднику и не системе ложь (долг B9).
CREATE FUNCTION app.kb_direct_publish(article uuid, version_locale text, urgent boolean) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() IN ('staff', 'system') AND EXISTS (
    SELECT 1 FROM public.hdk_articles a JOIN public.hdk_spaces s ON s.space_id = a.space_id
     WHERE a.article_id = article
       AND (version_locale <> a.original_locale
            OR ((s.approval_policy ->> 'steps')::integer = 1 AND (s.approval_policy ->> 'self_publish')::boolean)
            OR (urgent AND EXISTS (SELECT 1 FROM public.hdk_article_versions v WHERE v.article_id = article AND v.locale = version_locale AND v.state = 'published'))))
$$;
COMMENT ON FUNCTION app.kb_direct_publish(uuid, text, boolean) IS 'Можно ли опубликовать черновик без проверки (решения 6, 9, 10 плана K2): перевод, срочная правка поверх опубликованной версии языка или правило пространства в один шаг с самопубликацией. Не сотруднику и не системе ложь';

CREATE POLICY hdk_article_versions_owner_select ON hdk_article_versions FOR SELECT TO hub_owner USING (true);
COMMENT ON POLICY hdk_article_versions_owner_select ON hdk_article_versions IS 'Владелец читает версии в функциях проверки переходов и рецензий (app.kb_direct_publish и функции миграции 0161)';

-- ---------------------------------------------------------------------------
-- Переходы
-- ---------------------------------------------------------------------------
-- Наименьший уровень перехода таблицы 18.7; 6: переход только системы; пусто: перехода нет. Ту же таблицу держит
-- src/modules/hdk/flow.ts.
CREATE FUNCTION app.kb_transition_level(from_state text, to_state text) RETURNS integer LANGUAGE sql IMMUTABLE AS
$$
  SELECT CASE from_state || '>' || to_state
    WHEN 'draft>in_review' THEN 2
    WHEN 'in_review>draft' THEN 3
    WHEN 'in_review>approved' THEN 3
    WHEN 'approved>published' THEN 4
    WHEN 'approved>scheduled' THEN 4
    WHEN 'scheduled>published' THEN 6
    WHEN 'scheduled>approved' THEN 4
    WHEN 'approved>draft' THEN 2
    WHEN 'published>superseded' THEN 4
    WHEN 'draft>published' THEN 4
    WHEN 'draft>rejected' THEN 2
    WHEN 'in_review>rejected' THEN 5
    WHEN 'approved>rejected' THEN 5
    WHEN 'scheduled>rejected' THEN 5
  END
$$;
COMMENT ON FUNCTION app.kb_transition_level(text, text) IS 'Наименьший уровень сотрудника для перехода версии по таблице ТЗ 18.7: 2 автор, 3 рецензент, 4 публикующий, 5 управляющий, 6 только система; пусто: перехода нет';

-- Принадлежность версии постоянна; текст, признак машинного текста и версия оригинала меняются только у черновика,
-- который остаётся черновиком; срочность ставится только черновику; время публикации меняется только с переходами
-- запланированной. Переход только из таблицы 18.7: сотрудник своим уровнем в пространстве статьи (уровни 2-4 через
-- политики, 5 и система здесь), черновик сразу в
-- опубликованные только при прямой публикации; система и суперпользователь (миграции, подготовка данных) любым
-- переходом таблицы. Клиент, посетитель и агент переходов не делают.
CREATE OR REPLACE FUNCTION app.hdk_article_versions_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  need integer;
BEGIN
  IF NEW.article_id IS DISTINCT FROM OLD.article_id OR NEW.locale IS DISTINCT FROM OLD.locale OR NEW.number IS DISTINCT FROM OLD.number THEN
    RAISE EXCEPTION 'Версия: статья, язык и номер не меняются' USING ERRCODE = '42501';
  END IF;
  IF NOT (OLD.state = 'draft' AND NEW.state = 'draft') AND (NEW.title IS DISTINCT FROM OLD.title OR NEW.doc IS DISTINCT FROM OLD.doc
     OR NEW.is_machine IS DISTINCT FROM OLD.is_machine OR NEW.source_version_id IS DISTINCT FROM OLD.source_version_id) THEN
    RAISE EXCEPTION 'Версия: текст не меняется, кроме черновика' USING ERRCODE = '42501';
  END IF;
  IF NEW.is_urgent IS DISTINCT FROM OLD.is_urgent AND OLD.state <> 'draft' THEN
    RAISE EXCEPTION 'Версия: срочной становится только черновик' USING ERRCODE = '42501';
  END IF;
  IF NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at AND NOT (OLD.state = 'scheduled' OR NEW.state = 'scheduled') THEN
    RAISE EXCEPTION 'Версия: время публикации меняется только у запланированной' USING ERRCODE = '42501';
  END IF;
  IF NEW.state = OLD.state THEN
    RETURN NEW;
  END IF;
  need := app.kb_transition_level(OLD.state, NEW.state);
  IF need IS NULL THEN
    RAISE EXCEPTION 'Версия: недопустимый переход состояния % -> %', OLD.state, NEW.state USING ERRCODE = '42501';
  END IF;
  -- Уровни 2-4 держат политики: строку видит и оставляет в новом состоянии только сотрудник с нужным уровнем (автор
  -- черновик и утверждённую, рецензент версию на проверке, публикующий любую). Триггер проверяет то, что политики не
  -- различают: отклонить версию не из черновика может только управляющий, запланированную публикует только система.
  -- Ошибка политики остаётся ошибкой политики ("row-level security"), как в тестах этапа 1 и K0.
  IF app.actor_type() = 'staff' THEN
    IF need > 5 OR (need = 5 AND NOT app.kb_article_at(NEW.article_id, 5)) THEN
      RAISE EXCEPTION 'Версия: переход % -> % не по уровню в пространстве', OLD.state, NEW.state USING ERRCODE = '42501';
    END IF;
    IF OLD.state = 'draft' AND NEW.state = 'published' AND NOT app.kb_direct_publish(NEW.article_id, NEW.locale, NEW.is_urgent) THEN
      RAISE EXCEPTION 'Версия: черновик публикуется только после проверки' USING ERRCODE = '42501';
    END IF;
  ELSIF app.actor_type() NOT IN ('system', 'none') THEN
    RAISE EXCEPTION 'Версия: переход состояния не для этого актора' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_article_versions_guard() IS 'Триггер: принадлежность версии постоянна, текст меняется только у черновика, переходы по таблице ТЗ 18.7 с уровнем сотрудника в пространстве статьи';

-- Сотрудник вставляет черновик; опубликованную или прежнюю версию сразу только при прямой публикации (перевод, правило
-- в один шаг с самопубликацией, срочная правка), как на этапе 1. На проверке, утверждённой, запланированной и
-- отклонённой версия становится только переходом.
CREATE FUNCTION app.hdk_article_versions_insert_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  -- Ниже уровня 4 версию не черновиком не даёт вставить политика (hdk_article_versions_writer_insert): её ошибка
  -- остаётся ошибкой политики.
  IF app.actor_type() = 'staff' AND app.kb_article_at(NEW.article_id, 4) AND NOT (
       (NEW.state = 'draft' AND NOT NEW.is_urgent AND NEW.scheduled_at IS NULL)
       OR (NEW.state IN ('published', 'superseded') AND NEW.scheduled_at IS NULL AND app.kb_direct_publish(NEW.article_id, NEW.locale, NEW.is_urgent))) THEN
    RAISE EXCEPTION 'Версия: сотрудник создаёт только черновик' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_article_versions_insert_guard() IS 'Триггер: сотрудник создаёт версию черновиком; опубликованной сразу только при прямой публикации (app.kb_direct_publish)';

CREATE TRIGGER t_hdk_article_versions_insert_guard
  BEFORE INSERT ON hdk_article_versions
  FOR EACH ROW EXECUTE FUNCTION app.hdk_article_versions_insert_guard();

-- ---------------------------------------------------------------------------
-- Политики переходов автора и рецензента
-- ---------------------------------------------------------------------------
-- Разрешающие политики добавляются к политикам K0 (миграция 0145) и складываются с ними: автор (уровень 2) трогает
-- черновик и утверждённую версию и оставляет её черновиком, на проверке или отклонённой; рецензент (уровень 3) трогает
-- версию на проверке и оставляет её черновиком (возврат) или утверждённой. Какой именно переход, решает триггер.
CREATE POLICY hdk_article_versions_author_flow ON hdk_article_versions FOR UPDATE TO hub_app
  USING (app.kb_article_at(article_id, 2) AND state IN ('draft', 'approved'))
  WITH CHECK (app.kb_article_at(article_id, 2) AND state IN ('draft', 'in_review', 'rejected'));
CREATE POLICY hdk_article_versions_reviewer_flow ON hdk_article_versions FOR UPDATE TO hub_app
  USING (app.kb_article_at(article_id, 3) AND state = 'in_review')
  WITH CHECK (app.kb_article_at(article_id, 3) AND state IN ('draft', 'approved'));
COMMENT ON POLICY hdk_article_versions_author_flow ON hdk_article_versions IS 'Автор (уровень 2) отправляет черновик на проверку, отклоняет свой черновик, возвращает утверждённую в черновик (ТЗ 18.7)';
COMMENT ON POLICY hdk_article_versions_reviewer_flow ON hdk_article_versions IS 'Рецензент (уровень 3) возвращает версию на проверке в черновик или утверждает её (ТЗ 18.7)';
