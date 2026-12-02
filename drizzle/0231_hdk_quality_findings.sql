-- Замечания проверки качества Claude (веха K5, поток В, задача 9; ТЗ KB-10, 18.8 "kb_quality_reports ... findings";
-- критерий 18.14 "Замечания AI привязаны к блокам"; решения 12-14 плана K5; решение 0242). Строка на замечание к блоку
-- версии: модели (после сверки кодом с показанными блоками) или кода (термин не по глоссарию). Хеш блока на момент
-- проверки: блок изменён после проверки, если хеш его узла сейчас другой (считает код при чтении).
--
-- Принять или отклонить замечание может только человек: сотрудник с уровнем 2 в пространстве статьи меняет состояние
-- open или stale на applied или rejected, ставит себя решившим, время ставит база; остальные колонки не меняются
-- (триггер). Решение пишется в журнал аудита той же транзакцией (kb.quality_finding_resolved, код модуля hdk). Система
-- вставляет замечания и может отметить замечание stale; принять или отклонить она не может. Клиенту, посетителю и
-- AI-сотруднику политик нет. Замечания удаляются вместе с отчётом (каскад).

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_quality_findings (
  finding_id  uuid        NOT NULL DEFAULT uuidv7(),
  report_id   uuid        NOT NULL,
  article_id  uuid        NOT NULL,
  resolved_by uuid,
  block_id    text        NOT NULL,
  block_hash  text        NOT NULL,
  source      text        NOT NULL,
  kind        text        NOT NULL,
  text        text        NOT NULL,
  suggestion  text,
  order_no    smallint    NOT NULL,
  resolved_on timestamptz,
  status      text        NOT NULL DEFAULT 'open',
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_quality_findings_pk PRIMARY KEY (finding_id),
  -- Отчёт той же статьи; замечания уходят вместе с отчётом.
  CONSTRAINT hdk_quality_findings_f1 FOREIGN KEY (report_id, article_id) REFERENCES hdk_quality_reports (report_id, article_id) ON DELETE CASCADE,
  CONSTRAINT hdk_quality_findings_f2 FOREIGN KEY (resolved_by) REFERENCES auth."user" ("id"),
  CONSTRAINT hdk_quality_findings_u1 UNIQUE (report_id, order_no),
  CONSTRAINT hdk_quality_findings_c1 CHECK (source IN ('model', 'code')),
  CONSTRAINT hdk_quality_findings_c2 CHECK (kind IN ('structure', 'clarity', 'term', 'missing_step', 'outdated')),
  CONSTRAINT hdk_quality_findings_c3 CHECK (status IN ('open', 'applied', 'rejected', 'stale')),
  CONSTRAINT hdk_quality_findings_c4 CHECK (block_id IN ('title', 'summary') OR block_id ~ '^[A-Za-z0-9_-]{8,40}$'),
  CONSTRAINT hdk_quality_findings_c5 CHECK (block_hash ~ '^[0-9a-f]{14}$'),
  CONSTRAINT hdk_quality_findings_c6 CHECK (char_length(text) BETWEEN 1 AND 300),
  CONSTRAINT hdk_quality_findings_c7 CHECK (suggestion IS NULL OR char_length(suggestion) BETWEEN 1 AND 1000),
  -- Решено ровно у принятого и отклонённого замечания, вместе с тем, кто решил.
  CONSTRAINT hdk_quality_findings_c8 CHECK ((resolved_on IS NULL) = (status IN ('open', 'stale')) AND (resolved_on IS NULL) = (resolved_by IS NULL)),
  -- Замечаний в отчёте не больше 60: 30 модели и 30 кода.
  CONSTRAINT hdk_quality_findings_c9 CHECK (order_no BETWEEN 0 AND 59)
);

-- Индекс u1 покрывает выборку замечаний отчёта; составной внешний ключ отчёта и решившего отдельными индексами.
CREATE INDEX hdk_quality_findings_i1 ON hdk_quality_findings (report_id, article_id);
CREATE INDEX hdk_quality_findings_i2 ON hdk_quality_findings (resolved_by) WHERE resolved_by IS NOT NULL;
CREATE INDEX hdk_quality_findings_i3 ON hdk_quality_findings (article_id);

COMMENT ON TABLE hdk_quality_findings IS 'Замечания проверки качества Claude к блокам версии (KB-10; ТЗ kb_quality_reports.findings): модели после сверки кодом или кода (глоссарий). Читает сотрудник с уровнем 1 в пространстве статьи, принимает или отклоняет уровень 2, вставляет система; клиенту, посетителю и AI-сотруднику закрыто, в копию для читателей и в модель не попадают';
COMMENT ON COLUMN hdk_quality_findings.finding_id IS 'Идентификатор замечания';
COMMENT ON COLUMN hdk_quality_findings.report_id IS 'Отчёт проверки';
COMMENT ON COLUMN hdk_quality_findings.article_id IS 'Статья отчёта (для политик)';
COMMENT ON COLUMN hdk_quality_findings.resolved_by IS 'Кто принял или отклонил замечание (сотрудник). Пусто у открытого';
COMMENT ON COLUMN hdk_quality_findings.block_id IS 'Блок версии: attrs.id абзаца документа, title (заголовок) или summary ("Коротко")';
COMMENT ON COLUMN hdk_quality_findings.block_hash IS 'Хеш узла блока на момент проверки (14 шестнадцатеричных знаков): другой хеш сейчас значит "блок изменён после проверки"';
COMMENT ON COLUMN hdk_quality_findings.source IS 'model: замечание модели после сверки с показанными блоками; code: найдено кодом (термин не по глоссарию)';
COMMENT ON COLUMN hdk_quality_findings.kind IS 'Вид: structure, clarity, term, missing_step, outdated';
COMMENT ON COLUMN hdk_quality_findings.text IS 'Текст замечания простым текстом, 1-300 знаков. У модели с пометкой "AI, не проверено" на экране';
COMMENT ON COLUMN hdk_quality_findings.suggestion IS 'Предложение: новый текст блока простым текстом до 1000 знаков. Пусто: предложения нет. В статью попадает только нажатием автора после проверки кода';
COMMENT ON COLUMN hdk_quality_findings.order_no IS 'Порядок в отчёте: по порядку блоков, 0-59';
COMMENT ON COLUMN hdk_quality_findings.resolved_on IS 'Когда замечание принято или отклонено. Ставит база';
COMMENT ON COLUMN hdk_quality_findings.status IS 'open: открыто; applied: предложение применено; rejected: отклонено; stale: блок изменён после проверки (отмечает система, обычно считается при чтении)';
COMMENT ON COLUMN hdk_quality_findings.created_by IS 'Всегда пусто: замечание вставляет система. Ставит база';
COMMENT ON COLUMN hdk_quality_findings.created_on IS 'Когда замечание записано. Заполняет база';
COMMENT ON COLUMN hdk_quality_findings.modified_by IS 'Кто последним менял строку. Ставит база';
COMMENT ON COLUMN hdk_quality_findings.modified_on IS 'Когда строка менялась последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_quality_findings_f1 ON hdk_quality_findings IS 'Отчёт той же статьи; замечания удаляются вместе с отчётом';
COMMENT ON CONSTRAINT hdk_quality_findings_f2 ON hdk_quality_findings IS 'Решивший сотрудник';
COMMENT ON CONSTRAINT hdk_quality_findings_u1 ON hdk_quality_findings IS 'Порядок замечаний в отчёте не повторяется';
COMMENT ON CONSTRAINT hdk_quality_findings_c1 ON hdk_quality_findings IS 'Источник: перечень QUALITY_SOURCES модуля hdk';
COMMENT ON CONSTRAINT hdk_quality_findings_c2 ON hdk_quality_findings IS 'Вид: перечень QUALITY_KINDS модуля hdk';
COMMENT ON CONSTRAINT hdk_quality_findings_c3 ON hdk_quality_findings IS 'Состояние: перечень QUALITY_FINDING_STATES модуля hdk';
COMMENT ON CONSTRAINT hdk_quality_findings_c4 ON hdk_quality_findings IS 'Блок: заголовок, "Коротко" или идентификатор в формате attrs.id';
COMMENT ON CONSTRAINT hdk_quality_findings_c5 ON hdk_quality_findings IS 'Хеш блока: 14 шестнадцатеричных знаков';
COMMENT ON CONSTRAINT hdk_quality_findings_c6 ON hdk_quality_findings IS 'Текст 1-300 знаков';
COMMENT ON CONSTRAINT hdk_quality_findings_c7 ON hdk_quality_findings IS 'Предложение 1-1000 знаков или пусто';
COMMENT ON CONSTRAINT hdk_quality_findings_c8 ON hdk_quality_findings IS 'Время и автор решения есть ровно у принятого и отклонённого замечания';
COMMENT ON CONSTRAINT hdk_quality_findings_c9 ON hdk_quality_findings IS 'Не больше 60 замечаний в отчёте';
COMMENT ON INDEX hdk_quality_findings_i1 IS 'Внешний ключ отчёта';
COMMENT ON INDEX hdk_quality_findings_i2 IS 'Внешний ключ решившего';
COMMENT ON INDEX hdk_quality_findings_i3 IS 'Замечания статьи (политики читают статью)';

CREATE TRIGGER t_hdk_quality_findings_stamp
  BEFORE INSERT OR UPDATE ON hdk_quality_findings
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

CREATE FUNCTION app.hdk_quality_findings_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Новое замечание всегда открыто: решение принимает человек потом.
    IF NEW.status <> 'open' OR NEW.resolved_by IS NOT NULL OR NEW.resolved_on IS NOT NULL THEN
      RAISE EXCEPTION 'Замечание проверки качества: новое замечание открыто' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.finding_id IS DISTINCT FROM OLD.finding_id OR NEW.report_id IS DISTINCT FROM OLD.report_id
    OR NEW.article_id IS DISTINCT FROM OLD.article_id OR NEW.block_id IS DISTINCT FROM OLD.block_id
    OR NEW.block_hash IS DISTINCT FROM OLD.block_hash OR NEW.source IS DISTINCT FROM OLD.source OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.text IS DISTINCT FROM OLD.text OR NEW.suggestion IS DISTINCT FROM OLD.suggestion OR NEW.order_no IS DISTINCT FROM OLD.order_no THEN
    RAISE EXCEPTION 'Замечание проверки качества: меняется только состояние' USING ERRCODE = '42501';
  END IF;
  IF NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.resolved_by IS NOT DISTINCT FROM OLD.resolved_by
    AND NEW.resolved_on IS NOT DISTINCT FROM OLD.resolved_on THEN
    RETURN NEW;
  END IF;
  IF app.actor_type() = 'staff' THEN
    -- Принять или отклонить открытое (или с изменённым блоком) замечание; решивший это сам сотрудник.
    IF OLD.status NOT IN ('open', 'stale') OR NEW.status NOT IN ('applied', 'rejected') OR NEW.resolved_by IS NULL
      OR NEW.resolved_by::text IS DISTINCT FROM app.user_id() THEN
      RAISE EXCEPTION 'Замечание проверки качества: решение принимается один раз и от своего имени' USING ERRCODE = '42501';
    END IF;
    NEW.resolved_on := now();
    RETURN NEW;
  END IF;
  IF app.actor_type() = 'system' THEN
    -- Система только отмечает открытое замечание "блок изменён после проверки".
    IF OLD.status <> 'open' OR NEW.status <> 'stale' OR NEW.resolved_by IS NOT NULL OR NEW.resolved_on IS NOT NULL THEN
      RAISE EXCEPTION 'Замечание проверки качества: принять или отклонить может только человек' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Замечание проверки качества: нет прав' USING ERRCODE = '42501';
END
$$;
COMMENT ON FUNCTION app.hdk_quality_findings_guard() IS 'Триггер: новое замечание открыто; меняется только состояние; сотрудник принимает или отклоняет открытое замечание от своего имени один раз, время ставит база; система только отмечает stale';

CREATE TRIGGER t_hdk_quality_findings_guard
  BEFORE INSERT OR UPDATE ON hdk_quality_findings
  FOR EACH ROW EXECUTE FUNCTION app.hdk_quality_findings_guard();

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
-- Система вставляет и отмечает stale. Сотрудник читает с уровня 1 в пространстве статьи, меняет состояние с уровня 2
-- (какие изменения можно, решает триггер). Удаления у сотрудника нет. Клиенту, посетителю и AI-сотруднику политик нет.
ALTER TABLE hdk_quality_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_quality_findings FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_quality_findings_system_all ON hdk_quality_findings FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdk_quality_findings_staff_select ON hdk_quality_findings FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 1));
CREATE POLICY hdk_quality_findings_staff_update ON hdk_quality_findings FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 2))
  WITH CHECK (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 2));
COMMENT ON POLICY hdk_quality_findings_system_all ON hdk_quality_findings IS 'Замечания вставляет система (задача kb.quality), она же отмечает stale';
COMMENT ON POLICY hdk_quality_findings_staff_select ON hdk_quality_findings IS 'Читает сотрудник с уровнем 1 в пространстве статьи';
COMMENT ON POLICY hdk_quality_findings_staff_update ON hdk_quality_findings IS 'Принимает или отклоняет автор (уровень 2 в пространстве статьи); что можно менять, решает триггер t_hdk_quality_findings_guard';
GRANT SELECT, INSERT, UPDATE ON hdk_quality_findings TO hub_app;
