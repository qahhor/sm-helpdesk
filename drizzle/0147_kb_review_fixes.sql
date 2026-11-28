-- Независимая проверка вехи K0 (серверная часть), находки B1, B2, B5, B11 (решение 0199). Применённые миграции
-- 0110, 0117, 0143-0146 не правятся: представления заменяются с теми же колонками, правила добавляются новыми
-- триггерами, индексом и ограничительными политиками. Все изменения сужают доступ, ни одна политика не снимается.

-- ---------------------------------------------------------------------------
-- B1. AI-сотрудник видит статьи только пространств, открытых второй линии
-- ---------------------------------------------------------------------------
-- Решение координатора (0199, пункт 1): агент видит опубликованные статьи тех пространств, где у роли agent_l2 уровень
-- не ниже 1. В трёх пространствах по умолчанию у agent_l2 уровень 4 (миграция 0144): выдача агента как до K0. Новое
-- пространство, закрытое второй линии, агенту не видно, пока его не откроют ей. Учётная запись agent_bot в
-- hdk_space_members не бывает: агент не сотрудник, app.kb_level у него 0, поэтому правило отдельное.

CREATE FUNCTION app.agent_kb_spaces() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT coalesce(array_agg(m.space_id), '{}') FROM public.hdk_space_members m
   WHERE app.actor_type() = 'agent' AND m.role = 'agent_l2' AND m.level >= 1
$$;
COMMENT ON FUNCTION app.agent_kb_spaces() IS 'Пространства, статьи которых видит AI-сотрудник: где у роли agent_l2 уровень не ниже 1 (решение 0199). Не агенту пусто';

CREATE OR REPLACE VIEW hda_agent_solutions WITH (security_barrier = true) AS
SELECT p.article_id, p.article_number AS number, p.locale, p.type, p.audience, p.title, p.body_text, p.module_ids,
       p.is_machine, p.is_outdated, p.published_on, a.shown_count, a.helped_count, a.not_helped_count,
       a.staff_useful_count, a.modified_on AS article_modified_on
  FROM hdk_published p
  JOIN hdk_articles a ON a.article_id = p.article_id
 WHERE app.actor_type() = 'agent'
   AND app.agent_token_active()
   AND app.agent_ticket_id() IS NULL
   AND p.space_id = ANY ((SELECT app.agent_kb_spaces())::uuid[]);
COMMENT ON VIEW hda_agent_solutions IS 'Опубликованные решения для AI-сотрудника (FR-AGT-03): копия публикации пространств, открытых второй линии (уровень agent_l2 не ниже 1, решение 0199), и статистика (просмотры, помогло, не помогло, пригодилось сотрудникам). Черновиков нет. Токену запуска пусто';

-- Кандидат и известная проблема ссылаются на статью идентификатором: статью закрытого агенту пространства ссылка не
-- выдаёт (пусто), сам кандидат и проблема видны по прежним правилам.
CREATE OR REPLACE VIEW hda_agent_candidates WITH (security_barrier = true) AS
SELECT c.candidate_id, c.module_id,
       CASE WHEN c.article_id IS NULL OR EXISTS (SELECT 1 FROM hdk_articles a WHERE a.article_id = c.article_id AND a.space_id = ANY ((SELECT app.agent_kb_spaces())::uuid[]))
            THEN c.article_id END AS article_id,
       c.locale, c.title, c.problem, c.steps, c.status, c.source_count,
       c.org_count, c.created_on, c.modified_on,
       ARRAY(SELECT t.number FROM hda_candidate_sources s JOIN hdt_tickets t ON t.ticket_id = s.ticket_id
              WHERE s.candidate_id = c.candidate_id ORDER BY t.number) AS source_numbers
  FROM hda_solution_candidates c
 WHERE app.actor_type() = 'agent'
   AND app.agent_token_active()
   AND app.agent_ticket_id() IS NULL
   AND NOT EXISTS (SELECT 1 FROM hda_candidate_sources s WHERE s.candidate_id = c.candidate_id AND NOT app.agent_can_see_org(s.org_id));
COMMENT ON VIEW hda_agent_candidates IS 'Кандидаты в решения для AI-сотрудника (FR-AGT-03): текст черновика AI и номера обращений-источников. Кандидат с источником организации без AI-обработки не выдаётся; статья пространства, закрытого второй линии, в article_id не выдаётся (решение 0199). Токену запуска пусто';

CREATE OR REPLACE VIEW hda_agent_problems WITH (security_barrier = true) AS
SELECT p.problem_id, p.number, p.status, p.module_id,
       CASE WHEN p.workaround_solution_id IS NULL OR EXISTS (SELECT 1 FROM hdk_articles a WHERE a.article_id = p.workaround_solution_id AND a.space_id = ANY ((SELECT app.agent_kb_spaces())::uuid[]))
            THEN p.workaround_solution_id END AS workaround_solution_id,
       p.internal_title, p.show_to_clients,
       p.first_seen_on, p.last_seen_on, p.fixed_on, p.closed_on, p.ticket_count, p.org_count, p.created_on, p.modified_on,
       ARRAY(SELECT s.signature FROM hdp_problem_signatures s WHERE s.problem_id = p.problem_id AND s.is_active ORDER BY s.signature) AS signatures
  FROM hdp_problems p
 WHERE app.actor_type() = 'agent'
   AND app.agent_token_active()
   AND app.agent_ticket_id() IS NULL
   AND (NOT EXISTS (SELECT 1 FROM hdt_tickets t WHERE t.known_problem_id = p.problem_id)
        OR EXISTS (SELECT 1 FROM hdt_tickets t WHERE t.known_problem_id = p.problem_id AND app.agent_can_see_org(t.org_id)));
COMMENT ON VIEW hda_agent_problems IS 'Известные проблемы для AI-сотрудника (FR-AGT-03): внутреннее название, статус, счётчики и действующие сигнатуры. Без владельца и разбивки по организациям. Проблема, все привязанные обращения которой из организаций без AI-обработки, не выдаётся; обходное решение из пространства, закрытого второй линии, не выдаётся (решение 0199). Токену запуска пусто';

-- ---------------------------------------------------------------------------
-- B2 и B6. Аудитория public до вехи K2: снять в K2
-- ---------------------------------------------------------------------------
-- Публичных статей до K2 нет (решение 0188, пункт 5): раньше это держала только схема Zod точек входа
-- (STAFF_AUDIENCES). Теперь база отклоняет установку аудитории public у статьи любым актором, включая систему и
-- владельца базы, и max_audience public у любого пространства, кроме Справки по умолчанию (её создаёт миграция 0144 и
-- app.hdk_default_spaces()). Публичную статью тестов ставит суперпользователь, выключив триггер статьи внутри своей
-- транзакции (tests/integration/isolation/seed-everything.ts, withPublicAudience): каскад аудитории в копию и индекс
-- и перенос в Справку при этом работают. Снять в K2: согласование публикации public заменит этот запрет (DROP TRIGGER
-- t_hdk_articles_no_public, t_hdk_spaces_no_public и функции ниже).

CREATE FUNCTION app.hdk_articles_no_public() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.audience = 'public' AND (TG_OP = 'INSERT' OR OLD.audience IS DISTINCT FROM 'public') THEN
    RAISE EXCEPTION 'Статья: аудитория public до вехи K2 не ставится' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_articles_no_public() IS 'Триггер до вехи K2 (снять в K2): аудиторию public статье не ставит никто, решение 0188, пункт 5; решение 0199';

CREATE TRIGGER t_hdk_articles_no_public
  BEFORE INSERT OR UPDATE OF audience ON hdk_articles
  FOR EACH ROW EXECUTE FUNCTION app.hdk_articles_no_public();

CREATE FUNCTION app.hdk_spaces_no_public() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.max_audience = 'public' AND NOT (NEW.is_default AND NEW.code = 'help') THEN
    RAISE EXCEPTION 'Пространство: аудитория public до вехи K2 только у Справки' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_spaces_no_public() IS 'Триггер до вехи K2 (снять в K2): max_audience public только у Справки по умолчанию; решение 0199';

CREATE TRIGGER t_hdk_spaces_no_public
  BEFORE INSERT OR UPDATE OF max_audience ON hdk_spaces
  FOR EACH ROW EXECUTE FUNCTION app.hdk_spaces_no_public();

-- ---------------------------------------------------------------------------
-- B5. hub kb:distribute раскладывает пространство один раз
-- ---------------------------------------------------------------------------
-- Повторный запуск не создаёт заново удалённые управляющим разделы модулей и не ставит раздел статьям, которые автор
-- оставил без раздела: разложенное пространство помечено строкой hdk_space_distributions. Два одновременных запуска:
-- второй ждёт строку первого на первичном ключе и пропускает пространство. Раздел модуля верхнего уровня в
-- пространстве один (hdk_sections_u3); таблица разделов мала, индекс строится без CONCURRENTLY.

CREATE TABLE hdk_space_distributions (
  space_id       uuid        NOT NULL,
  distributed_on timestamptz NOT NULL DEFAULT now(),
  created_by     text,
  created_on     timestamptz NOT NULL DEFAULT now(),
  modified_by    text,
  modified_on    timestamptz NOT NULL DEFAULT now(),
  -- Индекс первичного ключа покрывает внешний ключ пространства.
  CONSTRAINT hdk_space_distributions_pk PRIMARY KEY (space_id),
  CONSTRAINT hdk_space_distributions_f1 FOREIGN KEY (space_id) REFERENCES hdk_spaces (space_id)
);

COMMENT ON TABLE hdk_space_distributions IS 'Пространства, решения которых команда hub kb:distribute уже разложила по разделам модулей (решения 0191 и 0199): повторный запуск их пропускает. Пишет и читает только система';
COMMENT ON COLUMN hdk_space_distributions.space_id IS 'Разложенное пространство';
COMMENT ON COLUMN hdk_space_distributions.distributed_on IS 'Когда команда разложила пространство';
COMMENT ON COLUMN hdk_space_distributions.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_space_distributions.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_space_distributions.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_space_distributions.modified_on IS 'Когда строка изменена последний раз. Заполняет база';

CREATE TRIGGER t_hdk_space_distributions_stamp
  BEFORE INSERT OR UPDATE ON hdk_space_distributions
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdk_space_distributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_space_distributions FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_space_distributions_system_select ON hdk_space_distributions FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_space_distributions_system_insert ON hdk_space_distributions FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'system');
COMMENT ON POLICY hdk_space_distributions_system_select ON hdk_space_distributions IS 'Отметки распределения читает только система (команда hub kb:distribute)';
COMMENT ON POLICY hdk_space_distributions_system_insert ON hdk_space_distributions IS 'Отметку распределения ставит только система; строка не меняется и не удаляется';
GRANT SELECT, INSERT ON hdk_space_distributions TO hub_app;

CREATE UNIQUE INDEX hdk_sections_u3 ON hdk_sections (space_id, module_id) WHERE parent_id IS NULL AND module_id IS NOT NULL;
COMMENT ON INDEX hdk_sections_u3 IS 'Один раздел модуля верхнего уровня в пространстве: раздел, в который hub kb:distribute и перенос между пространствами ставят статьи модуля';

-- ---------------------------------------------------------------------------
-- B11. Сигнатуры ошибок и исходы подсказки по уровню в пространстве статьи
-- ---------------------------------------------------------------------------
-- Таблицы этапа 1 hdk_error_signatures, hdk_signature_orgs и hdk_deflection_events сотрудник видел целиком
-- (app.is_internal()): с уровнем 0 в пространстве ему были видны идентификатор статьи, сигнатура и образец текста
-- ошибки решений закрытого пространства. Ограничительные политики (AS RESTRICTIVE) сужают все действия сотрудника до
-- строк статей видимых ему пространств (уровень 1); строки без статьи (сигнатура без решения, исход без показанных
-- решений) видны как раньше. Система, клиент и агент не затронуты: условие истинно для любого актора, кроме staff.
-- Политики этапа 1 не снимаются. hdk_suggest_misses статей не содержит (текст запроса и модуль), её не касается.
-- При уровнях по умолчанию (миграция 0144) все роли видят все три пространства: права как до вехи.

CREATE FUNCTION app.kb_articles_in(articles uuid[], spaces uuid[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT NOT EXISTS (SELECT 1 FROM public.hdk_articles a WHERE a.article_id = ANY (articles) AND a.space_id <> ALL (spaces)) $$;
COMMENT ON FUNCTION app.kb_articles_in(uuid[], uuid[]) IS 'Истина, если все статьи из списка лежат в пространствах spaces (несуществующие не мешают). Для политик: app.kb_articles_in(ids, (SELECT app.kb_spaces(1))::uuid[])';

CREATE POLICY hdk_error_signatures_staff_all_guard ON hdk_error_signatures AS RESTRICTIVE FOR ALL TO hub_app
  USING (app.actor_type() <> 'staff' OR article_id IS NULL OR app.kb_articles_in(ARRAY[article_id], (SELECT app.kb_spaces(1))::uuid[]))
  WITH CHECK (app.actor_type() <> 'staff' OR article_id IS NULL OR app.kb_articles_in(ARRAY[article_id], (SELECT app.kb_spaces(1))::uuid[]));
COMMENT ON POLICY hdk_error_signatures_staff_all_guard ON hdk_error_signatures IS 'Сотрудник видит и меняет сигнатуру решения только пространства, где его уровень не ниже 1 (решение 0199); сигнатура без решения как раньше';

CREATE POLICY hdk_signature_orgs_staff_all_guard ON hdk_signature_orgs AS RESTRICTIVE FOR ALL TO hub_app
  USING (app.actor_type() <> 'staff' OR EXISTS (SELECT 1 FROM hdk_error_signatures s WHERE s.signature_id = hdk_signature_orgs.signature_id))
  WITH CHECK (app.actor_type() <> 'staff' OR EXISTS (SELECT 1 FROM hdk_error_signatures s WHERE s.signature_id = hdk_signature_orgs.signature_id));
COMMENT ON POLICY hdk_signature_orgs_staff_all_guard ON hdk_signature_orgs IS 'Сотрудник видит организации только видимой ему сигнатуры (решение 0199)';

CREATE POLICY hdk_deflection_events_staff_all_guard ON hdk_deflection_events AS RESTRICTIVE FOR ALL TO hub_app
  USING (app.actor_type() <> 'staff' OR cardinality(shown_article_ids) = 0 OR app.kb_articles_in(shown_article_ids, (SELECT app.kb_spaces(1))::uuid[]))
  WITH CHECK (app.actor_type() <> 'staff' OR cardinality(shown_article_ids) = 0 OR app.kb_articles_in(shown_article_ids, (SELECT app.kb_spaces(1))::uuid[]));
COMMENT ON POLICY hdk_deflection_events_staff_all_guard ON hdk_deflection_events IS 'Сотрудник видит исход подсказки, только если все показанные решения из пространств, где его уровень не ниже 1 (решение 0199)';
