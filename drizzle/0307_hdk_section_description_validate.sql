-- Описание раздела (план IMP2, решение 10): проверка прежних строк для ограничения, поставленного NOT VALID в
-- 0307_hdk_section_description.sql (правило миграций, решение 0244, B-M1). У прежних строк описание пустое.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdk_section_translations VALIDATE CONSTRAINT hdk_section_translations_c4;
