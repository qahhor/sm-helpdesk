-- Сроки хранения служебных данных AI (разбор модуля hda, план MR3, задачи А и В; решение 0360, сроки утверждены
-- владельцем 12.12.2026). Ночная задача maintenance.cleanup под системным актором удаляет:
--   - предложения разбора вместе с вызовом модели старше 13 месяцев (иначе внешний ключ hda_triage_suggestions_f3
--     не даёт удалить вызов, и шаг ai_runs падает каждую ночь);
--   - сводки AI-сотрудника и всплески сигнатур старше 13 месяцев (всплеск, на который ссылается событие очереди, остаётся);
--   - решённые кандидаты в решения и их источники через 13 месяцев после решения;
--   - закрытые запросы анализа по коду (ответ или истёкший срок) через 13 месяцев после закрытия;
--   - сканирования кода старше 90 дней, на которые не ссылаются записи каталога и заметки модулей.
--
-- Права только системе, срок стоит и в политике: более свежую строку не удалит ни ошибочный вызов, ни часы, ушедшие
-- вперёд (как у hda_runs, миграция 0310). Клиент и сотрудник права удаления не получают: на таблицы выдаётся DELETE,
-- но других политик удаления у них нет, кроме кандидатов, где удаление и так открыто только системе.

SET LOCAL lock_timeout = '5s';

CREATE POLICY hda_triage_suggestions_system_delete ON hda_triage_suggestions FOR DELETE TO hub_app
  USING (app.actor_type() = 'system'
    AND run_id IN (SELECT r.run_id FROM hda_runs r WHERE r.created_on < now() - interval '13 months'));
COMMENT ON POLICY hda_triage_suggestions_system_delete ON hda_triage_suggestions IS 'Ночная очистка удаляет предложения вместе с вызовом модели старше 13 месяцев (решение 0360)';
GRANT DELETE ON hda_triage_suggestions TO hub_app;

CREATE POLICY hda_agent_reports_system_delete ON hda_agent_reports FOR DELETE TO hub_app
  USING (app.actor_type() = 'system' AND created_on < now() - interval '13 months');
COMMENT ON POLICY hda_agent_reports_system_delete ON hda_agent_reports IS 'Ночная очистка удаляет сводки старше 13 месяцев (решение 0360)';
GRANT DELETE ON hda_agent_reports TO hub_app;

CREATE POLICY hda_signature_spikes_system_delete ON hda_signature_spikes FOR DELETE TO hub_app
  USING (app.actor_type() = 'system' AND detected_on < now() - interval '13 months');
COMMENT ON POLICY hda_signature_spikes_system_delete ON hda_signature_spikes IS 'Ночная очистка удаляет всплески старше 13 месяцев (решение 0360)';
GRANT DELETE ON hda_signature_spikes TO hub_app;

CREATE POLICY hda_solution_candidates_system_delete_decided ON hda_solution_candidates FOR DELETE TO hub_app
  USING (app.actor_type() = 'system' AND status <> 'new' AND decided_on < now() - interval '13 months');
COMMENT ON POLICY hda_solution_candidates_system_delete_decided ON hda_solution_candidates IS 'Ночная очистка удаляет решённых кандидатов через 13 месяцев после решения (решение 0360)';

CREATE POLICY hda_candidate_sources_system_delete ON hda_candidate_sources FOR DELETE TO hub_app
  USING (app.actor_type() = 'system');
COMMENT ON POLICY hda_candidate_sources_system_delete ON hda_candidate_sources IS 'Источники удаляет только система: вместе с кандидатом при ночной очистке (решение 0360)';
GRANT DELETE ON hda_candidate_sources TO hub_app;

CREATE POLICY hda_code_analysis_requests_system_delete ON hda_code_analysis_requests FOR DELETE TO hub_app
  USING (app.actor_type() = 'system' AND status <> 'pending' AND finished_on < now() - interval '13 months');
COMMENT ON POLICY hda_code_analysis_requests_system_delete ON hda_code_analysis_requests IS 'Ночная очистка удаляет закрытые запросы через 13 месяцев после закрытия (решение 0360)';
GRANT DELETE ON hda_code_analysis_requests TO hub_app;

-- Ссылки каталога на сканирование система не читает (знания из кода видят только agent_l2, care, admin): функция
-- владельца отвечает только "используется ли сканирование", других данных не отдаёт, как app.hda_code_signature.
CREATE POLICY hda_code_module_notes_owner_select ON hda_code_module_notes FOR SELECT TO hub_owner USING (true);
COMMENT ON POLICY hda_code_module_notes_owner_select ON hda_code_module_notes IS 'Владелец читает строки для функции app.hda_code_scan_in_use (решение 0360)';

CREATE FUNCTION app.hda_code_scan_in_use(p_scan uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT EXISTS (SELECT 1 FROM public.hda_code_error_entries e WHERE e.scan_id = p_scan)
      OR EXISTS (SELECT 1 FROM public.hda_code_module_notes n WHERE n.scan_id = p_scan)
$$;
COMMENT ON FUNCTION app.hda_code_scan_in_use(uuid) IS 'Истина, если на сканирование ссылается запись каталога ошибок или заметка модуля. Других данных не отдаёт (решение 0360)';
REVOKE ALL ON FUNCTION app.hda_code_scan_in_use(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.hda_code_scan_in_use(uuid) TO hub_app;

CREATE POLICY hda_code_scans_system_delete ON hda_code_scans FOR DELETE TO hub_app
  USING (app.actor_type() = 'system' AND received_on < now() - interval '90 days' AND NOT app.hda_code_scan_in_use(scan_id));
COMMENT ON POLICY hda_code_scans_system_delete ON hda_code_scans IS 'Ночная очистка удаляет сканирования старше 90 дней без ссылок каталога (решение 0360)';
GRANT DELETE ON hda_code_scans TO hub_app;
