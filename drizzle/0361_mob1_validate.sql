-- Веха MOB1 (решение 0410): проверка ограничений, поставленных NOT VALID в 0360, по всем строкам. Прежние строки
-- подходят: новые колонки серверов пусты, каналы очереди из прежнего списка.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdu_servers VALIDATE CONSTRAINT hdu_servers_c17;
ALTER TABLE hdu_servers VALIDATE CONSTRAINT hdu_servers_c18;
ALTER TABLE hdn_outbox VALIDATE CONSTRAINT hdn_outbox_c1;
