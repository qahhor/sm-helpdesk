-- Проверка ограничения ключа встраивания у прежних строк (решение 0342): в 0321 оно добавлено NOT VALID (решение 0244,
-- B-M1). Ключи прежним чатам сайта 0321 выдаёт сама, под NO FORCE ROW LEVEL SECURITY (решение 0343).

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdh_accounts VALIDATE CONSTRAINT hdh_accounts_c7;
