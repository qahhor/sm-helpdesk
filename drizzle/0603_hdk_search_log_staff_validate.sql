-- План HDK3, часть Б2: проверка ограничений журнала поиска, добавленных миграцией 0602 (решение 0244).
SET LOCAL lock_timeout = '5s';
ALTER TABLE hdk_search_log VALIDATE CONSTRAINT hdk_search_log_c2;
ALTER TABLE hdk_search_log VALIDATE CONSTRAINT hdk_search_log_c3;
