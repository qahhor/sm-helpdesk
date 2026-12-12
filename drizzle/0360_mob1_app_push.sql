-- Веха MOB1 (план docs/plans/MOB1.md, раздел 5а; решение 0410): уведомления в мобильном приложении Smartup через
-- сервер Smartup. Портал не ходит в FCM и APNs: он отправляет подписанное событие на адрес сервера Smartup, а тот
-- шлёт push своим приложениям.
--
-- 1. Реестр серверов: адрес событий и секрет подписи (зашифрован, как секрет токена контекста; роли hub_app закрыт:
--    GRANT миграции 0005 перечисляет колонки).
-- 2. Очередь исходящих: канал app.
-- 3. Настройки уведомлений: канал "Приложение Smartup", по умолчанию включён.
-- Проверки к существующим таблицам ставятся NOT VALID, проверка всех строк идёт миграцией 0361 (решение 0244).

SET LOCAL lock_timeout = '5s';

-- Новые колонки добавляются в конец таблицы: описание Drizzle сверяет порядок колонок.
ALTER TABLE hdu_servers ADD COLUMN push_url text;
ALTER TABLE hdu_servers ADD COLUMN push_secret text;
ALTER TABLE hdu_servers ADD CONSTRAINT hdu_servers_c17 CHECK (push_url IS NULL OR push_url ~ '^https?://[^#@\s]+$') NOT VALID;
ALTER TABLE hdu_servers ADD CONSTRAINT hdu_servers_c18
  CHECK (push_secret IS NULL OR push_secret ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$') NOT VALID;
COMMENT ON COLUMN hdu_servers.push_url IS 'Адрес событий для push в приложении Smartup (MOB1). Пусто: событий нет. Только внешний узел (угроза T16)';
COMMENT ON COLUMN hdu_servers.push_secret IS 'Секрет подписи событий push (HMAC-SHA256), зашифрован ключом ENCRYPTION_KEY. Приложению под ролью hub_app недоступен';
COMMENT ON CONSTRAINT hdu_servers_c17 ON hdu_servers IS 'Адрес событий push: схема http или https, без учётной записи и якоря';
COMMENT ON CONSTRAINT hdu_servers_c18 ON hdu_servers IS 'Секрет событий push лежит только запечатанным (src/security/secret-box.ts)';

ALTER TABLE hdn_outbox DROP CONSTRAINT hdn_outbox_c1;
ALTER TABLE hdn_outbox ADD CONSTRAINT hdn_outbox_c1 CHECK (channel IN ('email', 'telegram', 'whatsapp', 'webchat', 'test', 'app')) NOT VALID;
COMMENT ON CONSTRAINT hdn_outbox_c1 ON hdn_outbox IS 'Канал строки: почта, Telegram, WhatsApp, чат, заглушка канала, приложение Smartup (MOB1)';

ALTER TABLE hdn_notification_prefs ADD COLUMN app_enabled boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN hdn_notification_prefs.app_enabled IS 'Получать ли такие уведомления в приложении Smartup через сервер Smartup (MOB1). По умолчанию да';
