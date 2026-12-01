-- Отключение ответов справки посетителям до конца месяца (веха K4, задача 7; ТЗ KB-48, K-T8; решение 14 плана K4,
-- решение ТЗ 81; решение 0236). Месячный предел посетителей ai.kb_public_budget_usd считается по цели
-- kb_answer_public отдельно от общего предела. Когда расход его достиг, задача ai.budget пишет строку причины
-- kb_public (одна на месяц), запись журнала аудита и одно уведомление администраторам; строка видна на экране
-- настроек AI и снимается там же. Строка kb_public не отключает помощника в обращениях: общий выключатель это только
-- budget_total. Таблица маленькая (строка на организацию и месяц): ограничения пересобираются без NOT VALID.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hda_org_cutoffs DROP CONSTRAINT hda_org_cutoffs_c1;
ALTER TABLE hda_org_cutoffs ADD CONSTRAINT hda_org_cutoffs_c1 CHECK (reason IN ('budget_share', 'budget_total', 'kb_public'));
ALTER TABLE hda_org_cutoffs DROP CONSTRAINT hda_org_cutoffs_c2;
ALTER TABLE hda_org_cutoffs ADD CONSTRAINT hda_org_cutoffs_c2 CHECK ((reason IN ('budget_total', 'kb_public')) = (org_id IS NULL));
DROP INDEX hda_org_cutoffs_u2;
CREATE UNIQUE INDEX hda_org_cutoffs_u2 ON hda_org_cutoffs (month, reason) WHERE org_id IS NULL;

COMMENT ON CONSTRAINT hda_org_cutoffs_c1 ON hda_org_cutoffs IS 'Причина отключения: доля организации, весь предел, предел ответов посетителям';
COMMENT ON CONSTRAINT hda_org_cutoffs_c2 ON hda_org_cutoffs IS 'Организация есть ровно у отключения по доле; у отключения всех и ответов посетителям её нет';
COMMENT ON INDEX hda_org_cutoffs_u2 IS 'Одна строка "отключены все" и одна строка "ответы посетителям" на месяц';
COMMENT ON COLUMN hda_org_cutoffs.reason IS 'Причина: budget_share (организация расходует предел), budget_total (предел исчерпан, отключены все), kb_public (исчерпан месячный предел ответов справки посетителям, отключены только они)';
