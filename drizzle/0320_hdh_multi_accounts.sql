-- Несколько аккаунтов каждого вида (план EXT1-2, решения 1-3; решение владельца 0331; разбор базы DB1, пункты К1-К3).
-- 1. Снимается правило "один бот, один номер, один чат сайта, одна АТС на портал" (уникальные индексы u2-u5).
--    Вместо него признак основного аккаунта: не больше одного основного на вид. Основной бот отправляет уведомления,
--    вход и привязку; основной чат сайта открывается на странице чата; основная АТС звонит из обращения, если у
--    сотрудника номера на нескольких АТС. Уже подключённые аккаунты становятся основными.
-- 2. Секреты аккаунта (токен бота, ключ API АТС, секрет приложения WhatsApp) хранятся зашифрованными ключом
--    ENCRYPTION_KEY, как токен бота дежурных (hdn_channel_secrets) и секреты серверов Smartup. Читает и пишет только
--    система: право администратора проверяет код экрана, запись в журнал аудита в той же транзакции.
-- 3. Внутренний номер сотрудника задаётся на своей АТС: номер 101 двух АТС не конфликтует.

SET LOCAL lock_timeout = '5s';

-- Миграции выполняет hub_owner, а у таблиц каналов FORCE ROW LEVEL SECURITY без политик для него: UPDATE и DELETE
-- ниже видели бы 0 строк (решение 0343). Как в 0141 (решение 0188): временные политики для hub_owner живут только
-- внутри транзакции этой миграции и удаляются в конце файла; FORCE не снимается, набор политик после миграции прежний.
CREATE POLICY hdh_accounts_owner_migrate ON hdh_accounts FOR ALL TO hub_owner USING (true) WITH CHECK (true);
CREATE POLICY hdh_staff_extensions_owner_migrate ON hdh_staff_extensions FOR ALL TO hub_owner USING (true) WITH CHECK (true);

-- 1. Основной аккаунт вида.
DROP INDEX hdh_accounts_u2;
DROP INDEX hdh_accounts_u3;
DROP INDEX hdh_accounts_u4;
DROP INDEX hdh_accounts_u5;

ALTER TABLE hdh_accounts ADD COLUMN is_primary boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN hdh_accounts.is_primary IS 'Основной аккаунт своего вида (решение 0331): уведомления и вход через основной бот, основной чат сайта, основная АТС для звонка из обращения';

-- Прежний единственный аккаунт каждого вида становится основным (до этой миграции их было не больше одного на вид).
UPDATE hdh_accounts SET is_primary = true WHERE kind IN ('telegram_bot', 'whatsapp_number', 'webchat_site', 'pbx');

CREATE UNIQUE INDEX hdh_accounts_u2 ON hdh_accounts (kind) WHERE is_primary;
COMMENT ON INDEX hdh_accounts_u2 IS 'Не больше одного основного аккаунта на вид (решение 0331)';

-- 2. Секреты аккаунта.
CREATE TABLE hdh_account_secrets (
  account_id  uuid        NOT NULL,
  name        text        NOT NULL,
  sealed      text        NOT NULL,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdh_account_secrets_pk PRIMARY KEY (account_id, name),
  CONSTRAINT hdh_account_secrets_f1 FOREIGN KEY (account_id) REFERENCES hdh_accounts (account_id) ON DELETE CASCADE,
  CONSTRAINT hdh_account_secrets_c1 CHECK (name IN ('token', 'webhook_secret', 'app_secret', 'verify_token', 'api_key')),
  CONSTRAINT hdh_account_secrets_c2 CHECK (sealed ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$')
);

COMMENT ON TABLE hdh_account_secrets IS 'Секреты аккаунтов каналов, заданные администратором в портале (план EXT1-2, решение 2): только зашифрованными';
COMMENT ON COLUMN hdh_account_secrets.account_id IS 'Аккаунт канала';
COMMENT ON COLUMN hdh_account_secrets.name IS 'Какой секрет: token (бот Telegram, доступ WhatsApp), webhook_secret (секрет вебхука Telegram), app_secret и verify_token (WhatsApp), api_key (АТС)';
COMMENT ON COLUMN hdh_account_secrets.sealed IS 'Значение, зашифрованное ключом ENCRYPTION_KEY. Открытый текст база не принимает';
COMMENT ON COLUMN hdh_account_secrets.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdh_account_secrets.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdh_account_secrets.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdh_account_secrets.modified_on IS 'Когда строка изменена последний раз. Заполняет база';

CREATE TRIGGER t_hdh_account_secrets_stamp
  BEFORE INSERT OR UPDATE ON hdh_account_secrets
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdh_account_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdh_account_secrets FORCE ROW LEVEL SECURITY;
CREATE POLICY hdh_account_secrets_system_select ON hdh_account_secrets FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdh_account_secrets_system_insert ON hdh_account_secrets FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdh_account_secrets_system_update ON hdh_account_secrets FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdh_account_secrets_system_delete ON hdh_account_secrets FOR DELETE TO hub_app USING (app.actor_type() = 'system');
COMMENT ON POLICY hdh_account_secrets_system_select ON hdh_account_secrets IS 'Секрет читает только система: на экране он не показывается';
COMMENT ON POLICY hdh_account_secrets_system_insert ON hdh_account_secrets IS 'Секрет записывает система после проверки, что действует администратор';
COMMENT ON POLICY hdh_account_secrets_system_update ON hdh_account_secrets IS 'Секрет меняет система после проверки, что действует администратор, и при смене ключа шифрования';
COMMENT ON POLICY hdh_account_secrets_system_delete ON hdh_account_secrets IS 'Секрет удаляет система по команде администратора';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdh_account_secrets TO hub_app;

-- 3. Внутренние номера по АТС. Прежние номера относятся к единственной АТС; без АТС номер ни к чему не относится.
ALTER TABLE hdh_staff_extensions ADD COLUMN account_id uuid;
COMMENT ON COLUMN hdh_staff_extensions.account_id IS 'АТС, на которой у сотрудника этот внутренний номер (решение 0331)';
UPDATE hdh_staff_extensions SET account_id = (SELECT account_id FROM hdh_accounts WHERE kind = 'pbx' ORDER BY created_on LIMIT 1);
DELETE FROM hdh_staff_extensions WHERE account_id IS NULL;
ALTER TABLE hdh_staff_extensions ALTER COLUMN account_id SET NOT NULL;

ALTER TABLE hdh_staff_extensions DROP CONSTRAINT hdh_staff_extensions_pk;
ALTER TABLE hdh_staff_extensions DROP CONSTRAINT hdh_staff_extensions_u1;
ALTER TABLE hdh_staff_extensions ADD CONSTRAINT hdh_staff_extensions_pk PRIMARY KEY (user_id, account_id);
ALTER TABLE hdh_staff_extensions ADD CONSTRAINT hdh_staff_extensions_u1 UNIQUE (account_id, extension);
ALTER TABLE hdh_staff_extensions ADD CONSTRAINT hdh_staff_extensions_f2 FOREIGN KEY (account_id) REFERENCES hdh_accounts (account_id) ON DELETE CASCADE;
COMMENT ON CONSTRAINT hdh_staff_extensions_pk ON hdh_staff_extensions IS 'Один внутренний номер сотрудника на каждой АТС';
COMMENT ON CONSTRAINT hdh_staff_extensions_u1 ON hdh_staff_extensions IS 'Один сотрудник на внутренний номер в пределах своей АТС';

DROP POLICY hdh_accounts_owner_migrate ON hdh_accounts;
DROP POLICY hdh_staff_extensions_owner_migrate ON hdh_staff_extensions;
