-- HDA1 (решение 0564), части Б и В.
--
-- 1. Причина передачи staff_replied: публичный ответ сотрудника останавливает помощника, чтобы Тез не отвечал поверх
--    сотрудника (часть Б). В hdt_tickets_c19 и hda_runs_c8, тот же перечень, что AI_HANDOFF_REASONS в hdt/pref.ts и
--    hda/pref.ts.
-- 2. Цель ui_translation: предварительный перевод строк интерфейса (FR-I18N-10, решение 0161) идёт через общий путь
--    вызова с журналом и месячным пределом (часть В). Что уходит в модель, не меняется: строки messages и глоссарий.
--
-- Список расширяется, прежние строки ему соответствуют. Ограничения ставятся NOT VALID, проверка прежних строк отдельной
-- миграцией 0531 (правило миграций, решение 0244).

ALTER TABLE hdt_tickets DROP CONSTRAINT hdt_tickets_c19;
ALTER TABLE hdt_tickets ADD CONSTRAINT hdt_tickets_c19 CHECK (ai_handoff_reason IS NULL OR ai_handoff_reason IN (
  'customer_request', 'not_helped', 'no_solution', 'restricted_topic', 'p1', 'low_confidence', 'reply_limit',
  'ai_failure', 'ai_disabled', 'ai_limit', 'no_text', 'language', 'known_problem', 'outage', 'staff_replied'
)) NOT VALID;
COMMENT ON CONSTRAINT hdt_tickets_c19 ON hdt_tickets IS 'Причина передачи из перечня FR-AI-14, уточнений no_text, language, причин M5c known_problem, outage и HDA1 staff_replied (ответил сотрудник)';

ALTER TABLE hda_runs DROP CONSTRAINT hda_runs_c8;
ALTER TABLE hda_runs ADD CONSTRAINT hda_runs_c8 CHECK (handoff_reason IS NULL OR handoff_reason IN (
  'customer_request', 'not_helped', 'no_solution', 'restricted_topic', 'p1', 'low_confidence', 'reply_limit',
  'ai_failure', 'ai_disabled', 'ai_limit', 'no_text', 'language', 'known_problem', 'outage', 'staff_replied'
)) NOT VALID;
COMMENT ON CONSTRAINT hda_runs_c8 ON hda_runs IS 'Причина передачи из того же перечня, что hdt_tickets_c19';

ALTER TABLE hda_runs DROP CONSTRAINT hda_runs_c1;
ALTER TABLE hda_runs ADD CONSTRAINT hda_runs_c1 CHECK (purpose IN (
  'solution_draft', 'translation', 'idea_translation', 'first_line', 'triage', 'message_translation', 'thanks',
  'problem_translation', 'announcement_translation', 'candidate', 'kb_answer', 'kb_answer_public', 'kb_quality',
  'kb_article_draft', 'kb_release_draft', 'ticket_summary', 'reply_translation', 'idea_explanation', 'free_answer',
  'ui_translation'
)) NOT VALID;
COMMENT ON COLUMN hda_runs.purpose IS 'Цель вызова: solution_draft, translation, idea_translation, idea_explanation (черновик объяснения выбора идеи месяца), first_line (ответ и разбор первой линии одним вызовом), triage (только разбор), message_translation (перевод сообщения клиента), thanks (благодарность), problem_translation и announcement_translation (переводы публичных текстов), candidate (кандидат в решение), kb_answer (ответ по справке клиенту), kb_answer_public (ответ по справке посетителю, свой месячный предел), kb_quality (проверка качества статьи), kb_article_draft (черновик статьи с Claude), kb_release_draft (черновик релиза), ticket_summary и reply_translation (помощник агента, CMP1-1), free_answer (свободный ответ помощника по источникам, решение 0450), ui_translation (предварительный перевод строк интерфейса командой консоли, FR-I18N-10, HDA1)';
