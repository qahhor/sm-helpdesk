-- Проверка прежних строк журнала вызовов для ограничения целей, поставленного NOT VALID в 0342_hda_idea_explanation.sql
-- (план MR3, задача З; правило миграций, решение 0244, B-M1).

SET LOCAL lock_timeout = '5s';
ALTER TABLE hda_runs VALIDATE CONSTRAINT hda_runs_c1;
