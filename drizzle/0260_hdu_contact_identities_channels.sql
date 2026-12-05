-- Веха C0, поток А (ТЗ 19.6 "кто такой отправитель", 19.13; план C0, решение 8; решение 0261): привязки каналов
-- для всех каналов этапа 3. Вид: telegram, whatsapp, phone, webchat, test (заглушка канала). Подтверждение:
-- none (гость из канала), phone_match (мессенджер подтвердил номер, совпал ровно с одним пользователем), linked
-- (одноразовый код из сессии портала). Источник: smartup, messenger, staff. Политики прежние: клиент видит и удаляет
-- только свою строку, сотрудники читают, пишет система под hub_auth.
-- Проверки ставятся NOT VALID по правилу миграций (решение 0244, B-M1), VALIDATE в миграции 0264.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdu_contact_identities ADD COLUMN source text NOT NULL DEFAULT 'messenger';

ALTER TABLE hdu_contact_identities DROP CONSTRAINT hdu_contact_identities_c1;
ALTER TABLE hdu_contact_identities DROP CONSTRAINT hdu_contact_identities_c2;
ALTER TABLE hdu_contact_identities DROP CONSTRAINT hdu_contact_identities_c3;
ALTER TABLE hdu_contact_identities ADD CONSTRAINT hdu_contact_identities_c1 CHECK (kind IN ('telegram', 'whatsapp', 'phone', 'webchat', 'test')) NOT VALID;
ALTER TABLE hdu_contact_identities ADD CONSTRAINT hdu_contact_identities_c2 CHECK (verified IN ('none', 'phone_match', 'linked')) NOT VALID;
ALTER TABLE hdu_contact_identities ADD CONSTRAINT hdu_contact_identities_c3 CHECK (
  CASE kind
    WHEN 'telegram' THEN external_id ~ '^[0-9]{1,20}$'
    WHEN 'whatsapp' THEN external_id ~ '^[0-9]{5,20}$'
    WHEN 'phone' THEN external_id ~ '^\+[0-9]{5,20}$'
    ELSE external_id ~ '^[A-Za-z0-9_.:-]{1,100}$'
  END) NOT VALID;
ALTER TABLE hdu_contact_identities ADD CONSTRAINT hdu_contact_identities_c5 CHECK (source IN ('smartup', 'messenger', 'staff')) NOT VALID;

COMMENT ON TABLE hdu_contact_identities IS 'Аккаунты пользователя в каналах связи (ТЗ 19.13): Telegram, WhatsApp, телефон, чат, заглушка канала. Привязка кодом из портала, совпадение номера или гость из канала';
COMMENT ON COLUMN hdu_contact_identities.kind IS 'Канал: telegram, whatsapp, phone, webchat, test (заглушка канала, не в production)';
COMMENT ON COLUMN hdu_contact_identities.external_id IS 'Идентификатор в канале: у Telegram числовой id, у WhatsApp номер без плюса, у телефона номер с плюсом';
COMMENT ON COLUMN hdu_contact_identities.verified IS 'Как подтверждена привязка: none (гость из канала), phone_match (мессенджер подтвердил номер, совпал с одним пользователем), linked (одноразовый код из сессии портала)';
COMMENT ON COLUMN hdu_contact_identities.source IS 'Откуда идентификатор: smartup (профиль Smartup), messenger (канал сам сообщил), staff (внёс сотрудник)';
COMMENT ON CONSTRAINT hdu_contact_identities_c1 ON hdu_contact_identities IS 'Вид канала из закрытого списка';
COMMENT ON CONSTRAINT hdu_contact_identities_c2 ON hdu_contact_identities IS 'Подтверждение из закрытого списка';
COMMENT ON CONSTRAINT hdu_contact_identities_c3 ON hdu_contact_identities IS 'Вид внешнего идентификатора зависит от канала';
COMMENT ON CONSTRAINT hdu_contact_identities_c5 ON hdu_contact_identities IS 'Источник идентификатора из закрытого списка';
