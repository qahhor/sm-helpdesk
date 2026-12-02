-- Цели вызова модели kb_quality (проверка качества статьи) и kb_article_draft (черновик статьи с Claude) в журнале
-- вызовов (веха K5, задача 0; решения 11 и 17 плана K5, решение владельца 0245). Ограничение пересобирается с пределом
-- ожидания и как NOT VALID: просмотра прежних строк под ACCESS EXCLUSIVE нет, новые и изменённые строки проверяются
-- сразу. Прежние строки проверяет миграция 0221 своей транзакцией (как 0212 и 0213). Перечень: все цели AI_PURPOSES
-- (src/modules/hda/pref.ts), его сверяет tests/unit/kb-k5-pref.test.ts.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hda_runs DROP CONSTRAINT hda_runs_c1;
ALTER TABLE hda_runs ADD CONSTRAINT hda_runs_c1 CHECK (purpose IN (
  'solution_draft', 'translation', 'idea_translation', 'first_line', 'triage', 'message_translation', 'thanks',
  'problem_translation', 'announcement_translation', 'candidate', 'kb_answer', 'kb_answer_public', 'kb_quality',
  'kb_article_draft'
)) NOT VALID;
COMMENT ON CONSTRAINT hda_runs_c1 ON hda_runs IS 'Цель вызова: перечень AI_PURPOSES модуля hda';
COMMENT ON COLUMN hda_runs.purpose IS 'Цель вызова: solution_draft, translation, idea_translation, first_line (ответ и разбор первой линии одним вызовом), triage (только разбор), message_translation (перевод сообщения клиента), thanks (благодарность), problem_translation и announcement_translation (переводы публичных текстов), candidate (кандидат в решение), kb_answer (ответ по справке клиенту), kb_answer_public (ответ по справке посетителю, свой месячный предел), kb_quality (проверка качества статьи), kb_article_draft (черновик статьи с Claude)';
