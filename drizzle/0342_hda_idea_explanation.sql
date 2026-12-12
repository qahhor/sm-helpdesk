-- Своя цель вызова для машинного черновика объяснения выбора идеи месяца (разбор модуля hda, план MR3, задача З;
-- решение 0360). Раньше вызов шёл под целью idea_translation, и журнал и расходы не отличали его от перевода идей.
-- В модель уходит текст объяснения, который пишет сотрудник Smartup (данных клиентов в нём нет): строка перечня 14.3 в
-- решении 0360.
--
-- Список включает цели ticket_summary и reply_translation плана CMP1-1 (решение 0350, миграция 0330): миграции идут по
-- номерам, и эта, более поздняя, не должна снять их разрешение. Проверка прежних строк: 0343.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hda_runs DROP CONSTRAINT hda_runs_c1;
ALTER TABLE hda_runs ADD CONSTRAINT hda_runs_c1 CHECK (purpose IN (
  'solution_draft', 'translation', 'idea_translation', 'first_line', 'triage', 'message_translation', 'thanks',
  'problem_translation', 'announcement_translation', 'candidate', 'kb_answer', 'kb_answer_public', 'kb_quality',
  'kb_article_draft', 'kb_release_draft', 'ticket_summary', 'reply_translation', 'idea_explanation'
)) NOT VALID;
COMMENT ON COLUMN hda_runs.purpose IS 'Цель вызова: solution_draft, translation, idea_translation, idea_explanation (черновик объяснения выбора идеи месяца), first_line (ответ и разбор первой линии одним вызовом), triage (только разбор), message_translation (перевод сообщения клиента), thanks (благодарность), problem_translation и announcement_translation (переводы публичных текстов), candidate (кандидат в решение), kb_answer (ответ по справке клиенту), kb_answer_public (ответ по справке посетителю, свой месячный предел), kb_quality (проверка качества статьи), kb_article_draft (черновик статьи с Claude), kb_release_draft (черновик релиза), ticket_summary и reply_translation (помощник агента, CMP1-1)';
