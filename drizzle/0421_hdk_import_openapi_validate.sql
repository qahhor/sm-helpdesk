-- DOC1-3 (решение 0490): проверка прежних строк для ограничения, поставленного NOT VALID в 0420_hdk_import_openapi.sql
-- (правило миграций, решение 0244). Список значений только расширен: прежние строки в него входят.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdk_import_runs VALIDATE CONSTRAINT hdk_import_runs_c1;
