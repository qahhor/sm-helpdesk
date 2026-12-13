-- DOC1-3 (план docs/plans/DOC1.md, решение 0490): импорт спецификации OpenAPI в черновики API-справочника.
-- Источник импорта openapi рядом с notion, markdown, docx и site. CHECK к существующей таблице ставится NOT VALID,
-- проверка прежних строк в 0421 (правило миграций, решение 0244). Список значений только расширен.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdk_import_runs DROP CONSTRAINT hdk_import_runs_c1;
ALTER TABLE hdk_import_runs ADD CONSTRAINT hdk_import_runs_c1 CHECK (source IN ('notion', 'markdown', 'docx', 'openapi', 'site')) NOT VALID;
