-- План HDK3, часть В: проверка ограничения вида базы, добавленного миграцией 0616 (решение 0244).
SET LOCAL lock_timeout = '5s';
ALTER TABLE hdk_spaces VALIDATE CONSTRAINT hdk_spaces_c6;
