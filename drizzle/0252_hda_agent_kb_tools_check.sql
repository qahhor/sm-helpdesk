-- Веха K8, часть 2а, поток Б (ТЗ KB-56; план K8-2, решение 13; решение 0259): перечень инструментов токена принимает
-- list_kb_gaps и draft_article. Выданные токены их не получают: администратор добавляет явно (agent.token_changed).
-- Каталог вырос до 21 имени, в перечне токена до 30 имён (решение 0259, уточнение 4). Проверка ставится без проверки
-- строк, проверка строк в следующей миграции. Инструментов, которые показывают что-либо клиенту или меняют состояние
-- обращения, в каталоге по-прежнему нет.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hda_agent_tokens DROP CONSTRAINT hda_agent_tokens_c3;
ALTER TABLE hda_agent_tokens ADD CONSTRAINT hda_agent_tokens_c3 CHECK (
  cardinality(tools) BETWEEN 1 AND 30
  AND tools <@ ARRAY['search_tickets', 'get_ticket', 'similar_tickets', 'sla_risk_tickets', 'unsolved_signatures', 'signature_spikes',
                     'search_solutions', 'get_solution', 'list_candidates', 'list_known_problems', 'list_ideas', 'assistant_metrics',
                     'search_code_catalog', 'list_kb_gaps',
                     'add_internal_note', 'draft_solution', 'draft_known_problem', 'create_report',
                     'code_catalog_upsert', 'submit_code_analysis', 'draft_article']::text[]) NOT VALID;
COMMENT ON CONSTRAINT hda_agent_tokens_c3 ON hda_agent_tokens IS 'Перечень инструментов не пустой и только из каталога: инструментов ответа клиенту, смены статуса и других из FR-AGT-05 в каталоге нет (веха K8: пробелы в знаниях и черновики статей)';
