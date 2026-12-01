-- Проверка прежних строк по ограничению видов уведомлений, добавленному миграцией 0190 как NOT VALID (порядок W15,
-- строка A2.3). Своя транзакция: просмотр таблицы идёт под SHARE UPDATE EXCLUSIVE, чтение и запись уведомлений не
-- ждут. Перечень 0190 только шире перечня 0176, поэтому прежние строки проходят.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdn_notifications VALIDATE CONSTRAINT hdn_notifications_c1;
