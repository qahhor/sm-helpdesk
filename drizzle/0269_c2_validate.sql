-- Веха C2 (план C2, миграции; решение 0263): проверка ограничения hdu_memberships_c2, поставленного NOT VALID в 0267,
-- по всем строкам. Прежние строки подходят: значение channel только добавлено к перечню.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdu_memberships VALIDATE CONSTRAINT hdu_memberships_c2;
