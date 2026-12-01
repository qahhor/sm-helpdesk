-- Проверка прежних строк по ограничению видов уведомлений, добавленному миграцией 0176 как NOT VALID (W15, строка
-- A2.3; долг K2 B11). Своя транзакция: просмотр таблицы идёт под SHARE UPDATE EXCLUSIVE, чтение и запись уведомлений
-- не ждут. Перечень 0176 только шире перечня 0166, поэтому прежние строки проходят.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdn_notifications VALIDATE CONSTRAINT hdn_notifications_c1;
