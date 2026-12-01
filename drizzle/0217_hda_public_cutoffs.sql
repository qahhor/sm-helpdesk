-- Отключение ответов справки посетителям и их расход отдельно от помощника (проход исправлений K3 и K4, находка B-I4;
-- решение 0239; правило отката на один выпуск, решение 0228). Миграция 0214 писала отметку исчерпания предела
-- посетителей строкой kb_public без организации в hda_org_cutoffs, а расход посетителей шёл в hda_runs.cost_usd. Код
-- выпуска до K4 читает любую строку месяца без организации как "помощник отключён для всех" и складывает cost_usd всех
-- строк месяца в общий предел: откат на него выключил бы помощника всем организациям.
--
-- После этой миграции:
--   - отметка посетителей живёт в своей таблице hda_public_cutoffs (одна строка на месяц), hda_org_cutoffs снова
--     принимает только причины прежнего кода;
--   - расход вызова kb_answer_public пишется в visitor_cost_usd, его cost_usd ноль: прежний monthSpendTx его не видит.
-- Строки kb_public и расход посетителей в cost_usd, записанные до этой миграции (только базы разработки и браузерных
-- тестов, где K4 работал раньше выпуска), не переносятся: у владельца базы нет политики изменения этих таблиц под
-- FORCE ROW LEVEL SECURITY, а временную политику миграция не заводит. Поэтому новые ограничения NOT VALID: проверяются
-- новые и изменённые строки. Новый код такие строки понимает (activeCutoffTx не считает kb_public, расход посетителей
-- берётся из обоих столбцов).

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Отметка "ответы справки посетителям отключены до конца месяца"
-- ---------------------------------------------------------------------------
CREATE TABLE hda_public_cutoffs (
  cutoff_id   uuid        NOT NULL DEFAULT uuidv7(),
  month       date        NOT NULL,
  lifted_on   timestamptz,
  lifted_by   uuid,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hda_public_cutoffs_pk PRIMARY KEY (cutoff_id),
  CONSTRAINT hda_public_cutoffs_f1 FOREIGN KEY (lifted_by) REFERENCES auth."user" ("id"),
  CONSTRAINT hda_public_cutoffs_c1 CHECK (month = date_trunc('month', month)::date),
  CONSTRAINT hda_public_cutoffs_c2 CHECK ((lifted_on IS NULL) = (lifted_by IS NULL))
);

CREATE UNIQUE INDEX hda_public_cutoffs_u1 ON hda_public_cutoffs (month);
CREATE INDEX hda_public_cutoffs_i1 ON hda_public_cutoffs (lifted_by) WHERE lifted_by IS NOT NULL;
COMMENT ON INDEX hda_public_cutoffs_u1 IS 'Одна отметка на месяц: журнал и уведомление один раз';
COMMENT ON INDEX hda_public_cutoffs_i1 IS 'Внешний ключ: кто снял отметку';
COMMENT ON CONSTRAINT hda_public_cutoffs_c1 ON hda_public_cutoffs IS 'Месяц записан первым числом';
COMMENT ON CONSTRAINT hda_public_cutoffs_c2 ON hda_public_cutoffs IS 'Снятая отметка знает, кто её снял';

COMMENT ON TABLE hda_public_cutoffs IS 'Ответы справки посетителям отключены до конца месяца: исчерпан предел ai.kb_public_budget_usd (веха K4, KB-48; решение 0239). Помощника в обращениях не отключает. Пишет фоновый процесс, снимает администратор портала, клиент не видит';
COMMENT ON COLUMN hda_public_cutoffs.cutoff_id IS 'Идентификатор отметки';
COMMENT ON COLUMN hda_public_cutoffs.month IS 'Месяц отметки: первое число месяца по Ташкенту';
COMMENT ON COLUMN hda_public_cutoffs.lifted_on IS 'Когда администратор снял отметку. Пусто: действует до конца месяца';
COMMENT ON COLUMN hda_public_cutoffs.lifted_by IS 'Кто снял отметку';
COMMENT ON COLUMN hda_public_cutoffs.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hda_public_cutoffs.created_on IS 'Когда создана строка (отметка). Заполняет база';
COMMENT ON COLUMN hda_public_cutoffs.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hda_public_cutoffs.modified_on IS 'Когда строка изменена последний раз. Заполняет база';

CREATE TRIGGER t_hda_public_cutoffs_stamp
  BEFORE INSERT OR UPDATE ON hda_public_cutoffs
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hda_public_cutoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE hda_public_cutoffs FORCE ROW LEVEL SECURITY;
CREATE POLICY hda_public_cutoffs_internal_select ON hda_public_cutoffs FOR SELECT TO hub_app USING (app.is_internal());
CREATE POLICY hda_public_cutoffs_system_insert ON hda_public_cutoffs FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hda_public_cutoffs_admin_update ON hda_public_cutoffs FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() = 'admin')
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
COMMENT ON POLICY hda_public_cutoffs_internal_select ON hda_public_cutoffs IS 'Отметку читают сотрудники (настройки AI) и система. Клиент не читает';
COMMENT ON POLICY hda_public_cutoffs_system_insert ON hda_public_cutoffs IS 'Отметку ставит только задача ai.budget фонового процесса';
COMMENT ON POLICY hda_public_cutoffs_admin_update ON hda_public_cutoffs IS 'Снять отметку до конца месяца может только администратор портала';
GRANT SELECT, INSERT, UPDATE ON hda_public_cutoffs TO hub_app;

-- Причины hda_org_cutoffs снова как до миграции 0214: строк kb_public новый код больше не пишет. Уникальность
-- (month, reason) у строк без организации остаётся: у прежнего кода такая строка только budget_total, одна на месяц.
ALTER TABLE hda_org_cutoffs DROP CONSTRAINT hda_org_cutoffs_c1;
ALTER TABLE hda_org_cutoffs ADD CONSTRAINT hda_org_cutoffs_c1 CHECK (reason IN ('budget_share', 'budget_total')) NOT VALID;
ALTER TABLE hda_org_cutoffs DROP CONSTRAINT hda_org_cutoffs_c2;
ALTER TABLE hda_org_cutoffs ADD CONSTRAINT hda_org_cutoffs_c2 CHECK ((reason = 'budget_total') = (org_id IS NULL)) NOT VALID;
COMMENT ON CONSTRAINT hda_org_cutoffs_c1 ON hda_org_cutoffs IS 'Причина отключения помощника: доля организации или весь предел. Отметка посетителей в hda_public_cutoffs (миграция 0217)';
COMMENT ON CONSTRAINT hda_org_cutoffs_c2 ON hda_org_cutoffs IS 'Организация есть ровно у отключения по доле';
COMMENT ON INDEX hda_org_cutoffs_u2 IS 'Одна строка "помощник отключён для всех" на месяц';
COMMENT ON COLUMN hda_org_cutoffs.reason IS 'Причина: budget_share (организация расходует предел), budget_total (предел исчерпан, отключены все). Строки kb_public только в базах, где K4 работал до миграции 0217';

-- ---------------------------------------------------------------------------
-- Расход ответов посетителям в своём столбце
-- ---------------------------------------------------------------------------
ALTER TABLE hda_runs ADD COLUMN visitor_cost_usd numeric(12,6) NOT NULL DEFAULT 0;
ALTER TABLE hda_runs ADD CONSTRAINT hda_runs_c16 CHECK (visitor_cost_usd >= 0 AND (purpose = 'kb_answer_public' OR visitor_cost_usd = 0)) NOT VALID;
ALTER TABLE hda_runs ADD CONSTRAINT hda_runs_c17 CHECK (purpose <> 'kb_answer_public' OR cost_usd = 0) NOT VALID;
COMMENT ON COLUMN hda_runs.visitor_cost_usd IS 'Стоимость ответа справки посетителю (цель kb_answer_public) в долларах: свой месячный предел, в общий не входит. У остальных целей ноль';
COMMENT ON COLUMN hda_runs.cost_usd IS 'Стоимость вызова в долларах по ценам уровня модели (src/modules/hda/pref.ts). У ответа посетителю ноль, его стоимость в visitor_cost_usd';
COMMENT ON CONSTRAINT hda_runs_c16 ON hda_runs IS 'Стоимость ответа посетителю только у цели kb_answer_public';
COMMENT ON CONSTRAINT hda_runs_c17 ON hda_runs IS 'Ответ посетителю не входит в общий расход: прежний код складывает cost_usd всех строк';

CREATE OR REPLACE FUNCTION app.hda_runs_staff_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF app.actor_type() = 'staff' THEN
    IF NEW.org_id IS DISTINCT FROM OLD.org_id OR NEW.run_id IS DISTINCT FROM OLD.run_id OR NEW.ref_id IS DISTINCT FROM OLD.ref_id
       OR NEW.purpose IS DISTINCT FROM OLD.purpose OR NEW.model IS DISTINCT FROM OLD.model
       OR NEW.input_tokens IS DISTINCT FROM OLD.input_tokens OR NEW.output_tokens IS DISTINCT FROM OLD.output_tokens
       OR NEW.cost_usd IS DISTINCT FROM OLD.cost_usd OR NEW.latency_ms IS DISTINCT FROM OLD.latency_ms
       OR NEW.outcome IS DISTINCT FROM OLD.outcome OR NEW.error_code IS DISTINCT FROM OLD.error_code
       OR NEW.ticket_id IS DISTINCT FROM OLD.ticket_id OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.decision IS DISTINCT FROM OLD.decision OR NEW.handoff_reason IS DISTINCT FROM OLD.handoff_reason
       OR NEW.solution_id IS DISTINCT FROM OLD.solution_id OR NEW.confidence IS DISTINCT FROM OLD.confidence
       OR NEW.input_hash IS DISTINCT FROM OLD.input_hash OR NEW.found IS DISTINCT FROM OLD.found
       OR NEW.visitor_cost_usd IS DISTINCT FROM OLD.visitor_cost_usd THEN
      RAISE EXCEPTION 'Журнал вызовов: сотрудник меняет только отметку и итог разбора' USING ERRCODE = '42501';
    END IF;
    IF NEW.flagged_by IS DISTINCT FROM OLD.flagged_by AND NEW.flagged_by::text IS DISTINCT FROM app.user_id() THEN
      RAISE EXCEPTION 'Журнал вызовов: отметку ставят только от своего имени' USING ERRCODE = '42501';
    END IF;
    IF NEW.review_result IS DISTINCT FROM OLD.review_result AND app.staff_role() NOT IN ('agent_l2', 'care', 'admin') THEN
      RAISE EXCEPTION 'Журнал вызовов: итог разбора пишут вторая линия, care и администратор' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
