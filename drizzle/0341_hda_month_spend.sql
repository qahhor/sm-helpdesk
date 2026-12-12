-- Точный месячный предел расходов на AI (разбор модуля hda, план MR3, задача Д; решение 0360, владелец 12.12.2026:
-- "Всё, включая точный предел"). Раньше каждый вызов модели заново складывал все вызовы месяца из hda_runs, а
-- параллельные вызовы проходили проверку вместе: перерасход до 10 минут трафика.
--
-- hda_month_spend: счётчик расхода месяца по Ташкенту. Раздел assistant (все цели, кроме ответов справки посетителям):
-- строка на организацию и строка итога (org_id пусто); раздел public (ответы посетителям): только строка итога.
-- Счётчик ведёт триггер на вставку в hda_runs, поэтому его не обойдёт ни один путь записи вызова.
-- hda_spend_reservations: резерв оценки вызова на время запроса к модели. Проверка "расход + резервы + оценка не больше
-- предела" и резерв идут под рекомендательной блокировкой транзакции; после ответа резерв снимается в той же
-- транзакции, где пишется строка журнала. Зависший резерв старше 10 минут снимает задача ai.budget.
--
-- Пишет только система. Счётчик читают сотрудники, как журнал вызовов (экраны настроек AI и справки); резервы видит
-- только система. Клиент и AI-сотрудник не видят ни одной строки. Текста нет.

SET LOCAL lock_timeout = '5s';

CREATE TABLE hda_month_spend (
  spend_id     uuid          NOT NULL DEFAULT uuidv7(),
  month        date          NOT NULL,
  scope        text          NOT NULL,
  org_id       uuid,
  spent_usd    numeric(14,6) NOT NULL DEFAULT 0,
  created_by   text,
  created_on   timestamptz   NOT NULL DEFAULT now(),
  modified_by  text,
  modified_on  timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT hda_month_spend_pk PRIMARY KEY (spend_id),
  CONSTRAINT hda_month_spend_u1 UNIQUE NULLS NOT DISTINCT (month, scope, org_id),
  CONSTRAINT hda_month_spend_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations (org_id),
  CONSTRAINT hda_month_spend_c1 CHECK (scope IN ('assistant', 'public')),
  CONSTRAINT hda_month_spend_c2 CHECK (scope = 'assistant' OR org_id IS NULL),
  CONSTRAINT hda_month_spend_c3 CHECK (spent_usd >= 0 AND month = date_trunc('month', month)::date)
);
CREATE INDEX hda_month_spend_i1 ON hda_month_spend (org_id) WHERE org_id IS NOT NULL;
COMMENT ON INDEX hda_month_spend_u1 IS 'Одна строка на месяц, раздел и организацию; строка итога с пустой организацией';
COMMENT ON INDEX hda_month_spend_i1 IS 'Внешний ключ: организация';
COMMENT ON TABLE hda_month_spend IS 'Расход на AI за месяц по Ташкенту (план MR3, задача Д): ведёт триггер на hda_runs, читают проверка предела, показатели и сотрудники';
COMMENT ON COLUMN hda_month_spend.spend_id IS 'Идентификатор строки';
COMMENT ON COLUMN hda_month_spend.month IS 'Первое число месяца по Ташкенту';
COMMENT ON COLUMN hda_month_spend.scope IS 'assistant (все цели, кроме ответов справки посетителям) или public (ответы посетителям)';
COMMENT ON COLUMN hda_month_spend.org_id IS 'Организация; пусто у строки итога раздела';
COMMENT ON COLUMN hda_month_spend.spent_usd IS 'Израсходовано долларов за месяц';
COMMENT ON COLUMN hda_month_spend.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hda_month_spend.created_on IS 'Когда строка создана. Заполняет база';
COMMENT ON COLUMN hda_month_spend.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hda_month_spend.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hda_month_spend_c2 ON hda_month_spend IS 'У ответов посетителям только строка итога: организации у посетителя нет';

CREATE TRIGGER t_hda_month_spend_stamp
  BEFORE INSERT OR UPDATE ON hda_month_spend
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hda_month_spend ENABLE ROW LEVEL SECURITY;
ALTER TABLE hda_month_spend FORCE ROW LEVEL SECURITY;
CREATE POLICY hda_month_spend_system_all ON hda_month_spend FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
COMMENT ON POLICY hda_month_spend_system_all ON hda_month_spend IS 'Счётчик ведёт только система (план MR3, задача Д)';
CREATE POLICY hda_month_spend_internal_select ON hda_month_spend FOR SELECT TO hub_app USING (app.is_internal());
COMMENT ON POLICY hda_month_spend_internal_select ON hda_month_spend IS 'Расход месяца читают сотрудники, как журнал вызовов (экран настроек AI и справки): сумма без текста';
GRANT SELECT, INSERT, UPDATE, DELETE ON hda_month_spend TO hub_app;

CREATE TABLE hda_spend_reservations (
  reservation_id uuid          NOT NULL DEFAULT uuidv7(),
  month          date          NOT NULL,
  scope          text          NOT NULL,
  org_id         uuid,
  usd            numeric(14,6) NOT NULL,
  created_by     text,
  created_on     timestamptz   NOT NULL DEFAULT now(),
  modified_by    text,
  modified_on    timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT hda_spend_reservations_pk PRIMARY KEY (reservation_id),
  CONSTRAINT hda_spend_reservations_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations (org_id),
  CONSTRAINT hda_spend_reservations_c1 CHECK (scope IN ('assistant', 'public') AND (scope = 'assistant' OR org_id IS NULL)),
  CONSTRAINT hda_spend_reservations_c2 CHECK (usd >= 0 AND month = date_trunc('month', month)::date)
);
CREATE INDEX hda_spend_reservations_i1 ON hda_spend_reservations (org_id) WHERE org_id IS NOT NULL;
CREATE INDEX hda_spend_reservations_i2 ON hda_spend_reservations (created_on);
COMMENT ON INDEX hda_spend_reservations_i1 IS 'Внешний ключ: организация';
COMMENT ON INDEX hda_spend_reservations_i2 IS 'Снятие зависших резервов задачей ai.budget';
COMMENT ON TABLE hda_spend_reservations IS 'Резерв оценки вызова модели на время запроса (план MR3, задача Д). Только система';
COMMENT ON COLUMN hda_spend_reservations.reservation_id IS 'Идентификатор резерва';
COMMENT ON COLUMN hda_spend_reservations.month IS 'Первое число месяца по Ташкенту';
COMMENT ON COLUMN hda_spend_reservations.scope IS 'Раздел расхода, как в hda_month_spend';
COMMENT ON COLUMN hda_spend_reservations.org_id IS 'Организация вызова; пусто у вызова без организации и у ответа посетителю';
COMMENT ON COLUMN hda_spend_reservations.usd IS 'Оценка стоимости вызова: вход по длине текста, выход по пределу токенов цели';
COMMENT ON COLUMN hda_spend_reservations.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hda_spend_reservations.created_on IS 'Когда резерв поставлен. Заполняет база';
COMMENT ON COLUMN hda_spend_reservations.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hda_spend_reservations.modified_on IS 'Когда строка изменена последний раз. Заполняет база';

CREATE TRIGGER t_hda_spend_reservations_stamp
  BEFORE INSERT OR UPDATE ON hda_spend_reservations
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hda_spend_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE hda_spend_reservations FORCE ROW LEVEL SECURITY;
CREATE POLICY hda_spend_reservations_system_all ON hda_spend_reservations FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
COMMENT ON POLICY hda_spend_reservations_system_all ON hda_spend_reservations IS 'Резервы ставит и снимает только система (план MR3, задача Д)';
GRANT SELECT, INSERT, UPDATE, DELETE ON hda_spend_reservations TO hub_app;

-- Счётчик по вставке вызова. Месяц по Ташкенту от времени записи. Стоимость: cost_usd у помощника, у ответа посетителю
-- cost_usd + visitor_cost_usd (строки до миграции 0217 хранили её в cost_usd, как publicAnswerSpendTx).
CREATE FUNCTION app.hda_month_spend_add() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  v_month date := date_trunc('month', NEW.created_on AT TIME ZONE 'Asia/Tashkent')::date;
  v_scope text := CASE WHEN NEW.purpose = 'kb_answer_public' THEN 'public' ELSE 'assistant' END;
  v_usd numeric := CASE WHEN NEW.purpose = 'kb_answer_public' THEN NEW.cost_usd + NEW.visitor_cost_usd ELSE NEW.cost_usd END;
BEGIN
  IF v_usd IS NULL OR v_usd = 0 THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.hda_month_spend AS s (month, scope, org_id, spent_usd) VALUES (v_month, v_scope, NULL, v_usd)
    ON CONFLICT (month, scope, org_id) DO UPDATE SET spent_usd = s.spent_usd + EXCLUDED.spent_usd;
  IF v_scope = 'assistant' AND NEW.org_id IS NOT NULL THEN
    INSERT INTO public.hda_month_spend AS s (month, scope, org_id, spent_usd) VALUES (v_month, v_scope, NEW.org_id, v_usd)
      ON CONFLICT (month, scope, org_id) DO UPDATE SET spent_usd = s.spent_usd + EXCLUDED.spent_usd;
  END IF;
  RETURN NULL;
END
$$;
COMMENT ON FUNCTION app.hda_month_spend_add() IS 'Триггер: стоимость нового вызова модели в счётчик расхода месяца (план MR3, задача Д)';
CREATE TRIGGER t_hda_runs_month_spend
  AFTER INSERT ON hda_runs
  FOR EACH ROW EXECUTE FUNCTION app.hda_month_spend_add();

-- Расход текущего месяца из журнала: счётчик начинается не с нуля.
INSERT INTO hda_month_spend (month, scope, org_id, spent_usd)
SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Tashkent')::date, 'assistant', NULL, sum(cost_usd)
  FROM hda_runs
 WHERE purpose <> 'kb_answer_public' AND created_on >= date_trunc('month', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent'
HAVING sum(cost_usd) > 0;
INSERT INTO hda_month_spend (month, scope, org_id, spent_usd)
SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Tashkent')::date, 'assistant', org_id, sum(cost_usd)
  FROM hda_runs
 WHERE purpose <> 'kb_answer_public' AND org_id IS NOT NULL AND created_on >= date_trunc('month', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent'
 GROUP BY org_id
HAVING sum(cost_usd) > 0;
INSERT INTO hda_month_spend (month, scope, org_id, spent_usd)
SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Tashkent')::date, 'public', NULL, sum(cost_usd + visitor_cost_usd)
  FROM hda_runs
 WHERE purpose = 'kb_answer_public' AND created_on >= date_trunc('month', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent'
HAVING sum(cost_usd + visitor_cost_usd) > 0;
