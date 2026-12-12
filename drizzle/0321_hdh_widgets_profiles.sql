-- Виджеты сайтов и профиль канала (план EXT1-3; решение владельца 0331, ответы 0341; разбор базы DB1, пункты К4 и К5).
-- 1. Профиль аккаунта канала любого вида: назначение (поддержка, продажи, партнёры), очередь новых обращений и включён
--    ли ответ AI. Профиль только задаёт параметры общих модулей: своих правил ответов, сроков и прав у канала нет.
--    Нет строки профиля: поддержка, первая линия, AI включён (как было до этой миграции).
-- 2. Адреса сайтов виджета: один сайт привязан к одному виджету (UNIQUE origin). Задаёт администратор на экране.
-- 3. Открытый ключ встраивания у каждого чата сайта: страница чата получает его в адресе, прокси ставит в
--    frame-ancestors адреса этого виджета.
-- 4. Сессия посетителя помнит виджет, через который открыт чат: передача сотруднику берёт его профиль.

SET LOCAL lock_timeout = '5s';

-- 1. Профиль аккаунта.
CREATE TABLE hdh_account_profiles (
  account_id  uuid        NOT NULL,
  purpose     text        NOT NULL DEFAULT 'support',
  queue       text        NOT NULL DEFAULT 'l1',
  ai_enabled  boolean     NOT NULL DEFAULT true,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdh_account_profiles_pk PRIMARY KEY (account_id),
  CONSTRAINT hdh_account_profiles_f1 FOREIGN KEY (account_id) REFERENCES hdh_accounts (account_id) ON DELETE CASCADE,
  CONSTRAINT hdh_account_profiles_c1 CHECK (purpose IN ('support', 'sales', 'partners')),
  CONSTRAINT hdh_account_profiles_c2 CHECK (queue IN ('l1', 'l2', 'care'))
);

COMMENT ON TABLE hdh_account_profiles IS 'Профиль аккаунта канала (план EXT1-3, решение 0341): назначение, очередь новых обращений, ответ AI';
COMMENT ON COLUMN hdh_account_profiles.account_id IS 'Аккаунт канала';
COMMENT ON COLUMN hdh_account_profiles.purpose IS 'Назначение: support (поддержка), sales (продажи), partners (партнёры). Выбирает приветствие и подпись для сотрудника';
COMMENT ON COLUMN hdh_account_profiles.queue IS 'Очередь новых обращений из этого аккаунта. Список очередей тот же, что у обращений (hdt pref QUEUES)';
COMMENT ON COLUMN hdh_account_profiles.ai_enabled IS 'Отвечает ли AI: помощник первой линии в мессенджере, ответ справки в чате сайта. Выключено: только ссылки на статьи и сотрудник';
COMMENT ON COLUMN hdh_account_profiles.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdh_account_profiles.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdh_account_profiles.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdh_account_profiles.modified_on IS 'Когда строка изменена последний раз. Заполняет база';

CREATE TRIGGER t_hdh_account_profiles_stamp
  BEFORE INSERT OR UPDATE ON hdh_account_profiles
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdh_account_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdh_account_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY hdh_account_profiles_system_select ON hdh_account_profiles FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdh_account_profiles_admin_all ON hdh_account_profiles FOR ALL TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() = 'admin')
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
COMMENT ON POLICY hdh_account_profiles_system_select ON hdh_account_profiles IS 'Система читает профиль при приёме сообщения и передаче посетителя сотруднику';
COMMENT ON POLICY hdh_account_profiles_admin_all ON hdh_account_profiles IS 'Профиль задаёт администратор на экране "Каналы"';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdh_account_profiles TO hub_app;

-- 2. Адреса сайтов виджета.
CREATE TABLE hdh_account_origins (
  account_id  uuid        NOT NULL,
  origin      text        NOT NULL,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdh_account_origins_pk PRIMARY KEY (account_id, origin),
  CONSTRAINT hdh_account_origins_u1 UNIQUE (origin),
  CONSTRAINT hdh_account_origins_f1 FOREIGN KEY (account_id) REFERENCES hdh_accounts (account_id) ON DELETE CASCADE,
  CONSTRAINT hdh_account_origins_c1 CHECK (origin ~ '^https?://[a-z0-9.-]+(:[0-9]{1,5})?$' AND char_length(origin) <= 200)
);

COMMENT ON TABLE hdh_account_origins IS 'Адреса сайтов, которым можно встраивать чат сайта (план EXT1-3, решение 0341): один сайт у одного виджета';
COMMENT ON COLUMN hdh_account_origins.account_id IS 'Аккаунт чата сайта (вид webchat_site)';
COMMENT ON COLUMN hdh_account_origins.origin IS 'Начало адреса сайта: схема, узел и порт, без пути, строчными буквами';
COMMENT ON COLUMN hdh_account_origins.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdh_account_origins.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdh_account_origins.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdh_account_origins.modified_on IS 'Когда строка изменена последний раз. Заполняет база';

CREATE TRIGGER t_hdh_account_origins_stamp
  BEFORE INSERT OR UPDATE ON hdh_account_origins
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdh_account_origins ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdh_account_origins FORCE ROW LEVEL SECURITY;
CREATE POLICY hdh_account_origins_system_select ON hdh_account_origins FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdh_account_origins_admin_all ON hdh_account_origins FOR ALL TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() = 'admin')
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
COMMENT ON POLICY hdh_account_origins_system_select ON hdh_account_origins IS 'Система загружает адреса встраивания для прокси';
COMMENT ON POLICY hdh_account_origins_admin_all ON hdh_account_origins IS 'Адреса сайтов задаёт администратор на экране "Каналы"';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdh_account_origins TO hub_app;

-- 3. Ключ встраивания чата сайта. Ключ открытый (стоит в коде вставки на сайте), он только выбирает виджет.
ALTER TABLE hdh_accounts ADD COLUMN embed_key text;
-- Ограничение к прежней таблице добавляется NOT VALID и проверяется миграцией 0323 (решение 0244, B-M1): без
-- просмотра всей таблицы под ACCESS EXCLUSIVE. Новые и изменённые строки оно проверяет сразу.
ALTER TABLE hdh_accounts ADD CONSTRAINT hdh_accounts_c7 CHECK (embed_key IS NULL OR (kind = 'webchat_site' AND embed_key ~ '^[0-9a-f]{32}$')) NOT VALID;
CREATE UNIQUE INDEX hdh_accounts_u3 ON hdh_accounts (embed_key) WHERE embed_key IS NOT NULL;
COMMENT ON COLUMN hdh_accounts.embed_key IS 'Открытый ключ встраивания чата сайта (план EXT1-3): выбирает виджет и его адреса сайтов. Только у вида webchat_site';
COMMENT ON INDEX hdh_accounts_u3 IS 'Ключ встраивания однозначно находит виджет';
-- Ключи прежним чатам сайта. Временная политика для hub_owner только внутри этой транзакции (решение 0343, как 0141),
-- иначе UPDATE под FORCE ROW LEVEL SECURITY не видит строк.
CREATE POLICY hdh_accounts_owner_migrate ON hdh_accounts FOR ALL TO hub_owner USING (true) WITH CHECK (true);
UPDATE hdh_accounts SET embed_key = replace(gen_random_uuid()::text, '-', '') WHERE kind = 'webchat_site';
DROP POLICY hdh_accounts_owner_migrate ON hdh_accounts;

-- 4. Виджет сессии посетителя. Пусто: сессия открыта без ключа (основной чат сайта).
ALTER TABLE hdh_visitor_sessions ADD COLUMN account_id uuid;
ALTER TABLE hdh_visitor_sessions ADD CONSTRAINT hdh_visitor_sessions_f3 FOREIGN KEY (account_id) REFERENCES hdh_accounts (account_id) ON DELETE SET NULL;
CREATE INDEX hdh_visitor_sessions_i5 ON hdh_visitor_sessions (account_id) WHERE account_id IS NOT NULL;
COMMENT ON COLUMN hdh_visitor_sessions.account_id IS 'Чат сайта (виджет), через который открыта сессия; пусто: основной чат сайта';
