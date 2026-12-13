-- Проверка прежних строк журнала вызовов для ограничения целей, поставленного NOT VALID в 0400_hda_free_answers.sql
-- (решение 0450, план HG1, шаг HG1-3; правило миграций, решение 0244, B-M1).

SET LOCAL lock_timeout = '5s';
ALTER TABLE hda_runs VALIDATE CONSTRAINT hda_runs_c1;
