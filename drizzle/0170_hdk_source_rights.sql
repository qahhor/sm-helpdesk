-- Волна W15, строка A1.1 (решение владельца 0221; docs/decisions/0224): права на сигнатуры ошибок и очередь кандидатов
-- идут от уровня в пространстве, а не от роли этапа 1. Это согласованное расширение доступа: рецензент (уровень 3)
-- без роли черновика этапа 1 (роль product в Справке и "Для клиентов") привязывает сигнатуры и создаёт решение из
-- обращения. Остальное только уточняется: роль без уровня автора в пространстве права больше не даёт.
--
-- Правило одно (app.kb_can_bind): система; сотрудник с уровнем не ниже 3 в пространстве; сотрудник с уровнем автора
-- (2) и ролью черновика этапа 1 (app.kb_can_write: agent_l1, agent_l2, care, admin). Вторая ветка сохраняет права
-- первой линии, у которой по ТЗ 18.5 уровень автора: без неё решение 0221 отняло бы у неё сценарий этапа 1.
--
-- Какое пространство у строки:
--   hdk_error_signatures с решением: пространство решения; без решения (ошибка встречалась, решения нет): любое
--     пространство, где у сотрудника есть право;
--   hda_solution_candidates, hda_candidate_sources: "Внутреннее" по умолчанию, куда ложится черновик из кандидата
--     (решение 0211, пункт 4). Текст кандидата недоверенный, поэтому очередь не шире этого пространства.
-- Имена, действия и вид политик не меняются (ALTER POLICY). Ограничивающая политика чтения по уровню 1
-- (hdk_error_signatures_staff_all_guard, 0147) и политики системы остаются как были.
--
-- Журнал: строка kb.source_rights_migrated от системы. Под FORCE ROW LEVEL SECURITY у владельца нет политики вставки в
-- журнал; её даёт временная политика hdc_audit_log_owner_migrate только на эту строку, она создаётся и снимается в этой
-- транзакции (как в 0163, решение 0221).

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION app.kb_can_bind(space uuid) RETURNS boolean LANGUAGE sql STABLE AS
$$
  SELECT app.actor_type() = 'system'
      OR (app.actor_type() = 'staff' AND (app.kb_level(space) >= 3 OR (app.kb_level(space) >= 2 AND app.kb_can_write())))
$$;
COMMENT ON FUNCTION app.kb_can_bind(uuid) IS 'Право на сигнатуры ошибок, решение из обращения и очередь кандидатов в пространстве (решение 0221): система; сотрудник с уровнем 3; сотрудник с уровнем автора (2) и ролью черновика этапа 1. Пространства нет или оно не видно: ложь';

-- Политики сравнивают пространство решения с этим массивом внутри (SELECT ...): функция считается один раз на запрос.
CREATE FUNCTION app.kb_bind_spaces() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT coalesce(array_agg(s.space_id), '{}') FROM public.hdk_spaces s WHERE app.actor_type() = 'staff' AND app.kb_can_bind(s.space_id) $$;
COMMENT ON FUNCTION app.kb_bind_spaces() IS 'Пространства, где у сотрудника есть право app.kb_can_bind (только свои: уровни других не раскрывает). Не сотруднику пустой массив';

ALTER POLICY hdk_error_signatures_writer_insert ON hdk_error_signatures
  WITH CHECK (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND CASE
    WHEN article_id IS NULL THEN cardinality((SELECT app.kb_bind_spaces())) > 0
    ELSE app.kb_articles_in(ARRAY[article_id], (SELECT app.kb_bind_spaces())) END));
ALTER POLICY hdk_error_signatures_writer_update ON hdk_error_signatures
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND CASE
    WHEN article_id IS NULL THEN cardinality((SELECT app.kb_bind_spaces())) > 0
    ELSE app.kb_articles_in(ARRAY[article_id], (SELECT app.kb_bind_spaces())) END))
  WITH CHECK (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND CASE
    WHEN article_id IS NULL THEN cardinality((SELECT app.kb_bind_spaces())) > 0
    ELSE app.kb_articles_in(ARRAY[article_id], (SELECT app.kb_bind_spaces())) END));
COMMENT ON POLICY hdk_error_signatures_writer_insert ON hdk_error_signatures IS 'Сигнатуру заводит система при создании обращения и сотрудник с правом app.kb_can_bind в пространстве решения (решение 0221); без решения: с правом хотя бы в одном пространстве';
COMMENT ON POLICY hdk_error_signatures_writer_update ON hdk_error_signatures IS 'Привязку к решению меняет сотрудник с правом app.kb_can_bind в пространстве решения до и после правки (решение 0221), счётчики система';

ALTER POLICY hda_solution_candidates_writer_select ON hda_solution_candidates
  USING (app.actor_type() = 'system' OR (SELECT app.kb_can_bind(app.kb_space_by_code('internal'))));
ALTER POLICY hda_solution_candidates_writer_update ON hda_solution_candidates
  USING (app.actor_type() = 'system' OR (SELECT app.kb_can_bind(app.kb_space_by_code('internal'))))
  WITH CHECK (app.actor_type() = 'system' OR (SELECT app.kb_can_bind(app.kb_space_by_code('internal'))));
ALTER POLICY hda_candidate_sources_writer_select ON hda_candidate_sources
  USING (app.actor_type() = 'system' OR (SELECT app.kb_can_bind(app.kb_space_by_code('internal'))));
COMMENT ON POLICY hda_solution_candidates_writer_select ON hda_solution_candidates IS 'Кандидатов читают система и сотрудники с правом app.kb_can_bind во "Внутреннем" (решение 0221). Клиент не читает';
COMMENT ON POLICY hda_solution_candidates_writer_update ON hda_solution_candidates IS 'Склейку пишет система, решение по кандидату сотрудник с правом app.kb_can_bind во "Внутреннем" (решение 0221)';
COMMENT ON POLICY hda_candidate_sources_writer_select ON hda_candidate_sources IS 'Источники читают система и сотрудники с правом app.kb_can_bind во "Внутреннем" (решение 0221). Клиент не читает';
COMMENT ON TABLE hda_solution_candidates IS 'Кандидаты в решения из закрытых обращений (логическое имя solution_candidates, FR-CAND-01..09). Пишет система, решают сотрудники с правом app.kb_can_bind во "Внутреннем" (решение 0221), клиент не видит. В поисковый индекс не попадает';

CREATE POLICY hdc_audit_log_owner_migrate ON hdc_audit_log FOR INSERT TO hub_owner
  WITH CHECK (actor_type = 'system' AND actor_id IS NULL AND action = 'kb.source_rights_migrated');

INSERT INTO hdc_audit_log (actor_type, actor_id, action, object_type, object_id, diff)
VALUES ('system', NULL, 'kb.source_rights_migrated', 'kb_space', NULL,
        jsonb_build_object('migration', '0170', 'decision', '0221', 'from', 'role', 'to', 'space_level', 'level', 3));

DROP POLICY hdc_audit_log_owner_migrate ON hdc_audit_log;
