-- RET1. Проверка прежних строк отдельно от короткой блокировки.
SET LOCAL lock_timeout = '5s';
ALTER TABLE hdn_notifications VALIDATE CONSTRAINT hdn_notifications_c1;
