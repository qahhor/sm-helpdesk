-- MR12 часть Б (решение 0510): проверка прежних строк для ограничений, поставленных NOT VALID в
-- 0504_hdk_answers_clarify.sql (правило миграций, решение 0244). Прежние строки все в режиме answer, итоги не менялись.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdk_answers VALIDATE CONSTRAINT hdk_answers_c12;
ALTER TABLE hdk_answers VALIDATE CONSTRAINT hdk_answers_c3;
ALTER TABLE hdk_answers VALIDATE CONSTRAINT hdk_answers_c8;
