-- Проверка прежних строк для ограничений, поставленных NOT VALID в 0530_hda1_staff_replied_ui_translation.sql
-- (HDA1, решение 0564; правило миграций, решение 0244).

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdt_tickets VALIDATE CONSTRAINT hdt_tickets_c19;
ALTER TABLE hda_runs VALIDATE CONSTRAINT hda_runs_c8;
ALTER TABLE hda_runs VALIDATE CONSTRAINT hda_runs_c1;
