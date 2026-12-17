-- HDA2 (решение 0568): проверка прежних строк для ограничений, поставленных NOT VALID в миграциях 0560 и 0564
-- (правило миграций, решение 0244). Новые столбцы пусты у прежних строк, проверка проходит без правки данных.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hda_spend_reservations VALIDATE CONSTRAINT hda_spend_reservations_c3;
ALTER TABLE hda_free_answers VALIDATE CONSTRAINT hda_free_answers_c9;
