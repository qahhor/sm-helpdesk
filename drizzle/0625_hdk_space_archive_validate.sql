-- План HDK3, Ж2 (решение 0677): проверка ограничения hdk_spaces_c7 из 0624 отдельной миграцией.
SET LOCAL lock_timeout = '5s';
ALTER TABLE hdk_spaces VALIDATE CONSTRAINT hdk_spaces_c7;
