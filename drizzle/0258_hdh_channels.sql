-- Веха C0, поток А (ТЗ 19.6, 19.13, 19.15; план C0, решения 1, 4, 5, 7, 17; решение 0261): аккаунты каналов,
-- диалоги, связи диалога с обращением и ссылки на сообщения канала.
--
-- Кто что может:
-- - аккаунт канала создаёт и меняет администратор (staff_role = admin), читает и отмечает приём система; остальные
--   сотрудники только читают: поле ответа показывает, включён ли канал (отступление от 19.13 "только admin", решение
--   0261). Секретов в строке нет: secret_ref называет переменную окружения, ключ вебхука хранится хешем;
-- - диалоги, связи и ссылки на сообщения пишет система (разбор событий и отправка), читают сотрудники;
-- - клиент, посетитель и AI-сотрудник: политик нет, ни одной строки (строки изоляции C-I5).

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- hdh_accounts: аккаунт канала (бот, номер, сайт чата, АТС, заглушка)
-- ---------------------------------------------------------------------------
CREATE TABLE hdh_accounts (
  account_id       uuid        NOT NULL DEFAULT uuidv7(),
  kind             text        NOT NULL,
  name             text        NOT NULL,
  config           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  secret_ref       text,
  webhook_key_hash text        NOT NULL,
  status           text        NOT NULL DEFAULT 'active',
  last_inbound_on  timestamptz,
  created_by       text,
  created_on       timestamptz NOT NULL DEFAULT now(),
  modified_by      text,
  modified_on      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdh_accounts_pk PRIMARY KEY (account_id),
  CONSTRAINT hdh_accounts_u1 UNIQUE (webhook_key_hash),
  CONSTRAINT hdh_accounts_c1 CHECK (kind IN ('telegram_bot', 'whatsapp_number', 'webchat_site', 'pbx', 'test')),
  CONSTRAINT hdh_accounts_c2 CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  CONSTRAINT hdh_accounts_c3 CHECK (jsonb_typeof(config) = 'object' AND pg_column_size(config) <= 8192),
  CONSTRAINT hdh_accounts_c4 CHECK (secret_ref IS NULL OR secret_ref ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  CONSTRAINT hdh_accounts_c5 CHECK (webhook_key_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT hdh_accounts_c6 CHECK (status IN ('active', 'disabled'))
);

COMMENT ON TABLE hdh_accounts IS 'Аккаунты каналов связи (ТЗ 19.13): бот Telegram, номер WhatsApp, сайт чата, АТС, заглушка test. Меняет администратор, читают сотрудники; секретов в строке нет';
COMMENT ON COLUMN hdh_accounts.account_id IS 'Идентификатор аккаунта';
COMMENT ON COLUMN hdh_accounts.kind IS 'Вид: telegram_bot, whatsapp_number, webchat_site, pbx, test (заглушка канала, не в production)';
COMMENT ON COLUMN hdh_accounts.name IS 'Название для сотрудников';
COMMENT ON COLUMN hdh_accounts.config IS 'Открытые настройки: имя бота, идентификатор номера, домен сайта. Без секретов';
COMMENT ON COLUMN hdh_accounts.secret_ref IS 'Имя переменной окружения с секретом канала (токен бота, секрет приложения). Значения в базе нет';
COMMENT ON COLUMN hdh_accounts.webhook_key_hash IS 'sha256 случайного ключа из адреса вебхука в шестнадцатеричном виде. Сам ключ показывается администратору один раз';
COMMENT ON COLUMN hdh_accounts.status IS 'active (принимает и отправляет) или disabled (событие записывается, отправителю уходит ссылка на портал, CH-20)';
COMMENT ON COLUMN hdh_accounts.last_inbound_on IS 'Когда принято последнее событие. Пишет система';
COMMENT ON COLUMN hdh_accounts.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdh_accounts.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdh_accounts.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdh_accounts.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdh_accounts_u1 ON hdh_accounts IS 'Ключ вебхука находит ровно один аккаунт';
COMMENT ON CONSTRAINT hdh_accounts_c1 ON hdh_accounts IS 'Вид аккаунта из закрытого списка';
COMMENT ON CONSTRAINT hdh_accounts_c2 ON hdh_accounts IS 'Название от 1 до 100 знаков';
COMMENT ON CONSTRAINT hdh_accounts_c3 ON hdh_accounts IS 'Настройки объектом не больше 8 КБ';
COMMENT ON CONSTRAINT hdh_accounts_c4 ON hdh_accounts IS 'Ссылка на секрет: имя переменной окружения';
COMMENT ON CONSTRAINT hdh_accounts_c5 ON hdh_accounts IS 'Хеш ключа вебхука: sha256 в шестнадцатеричном виде';
COMMENT ON CONSTRAINT hdh_accounts_c6 ON hdh_accounts IS 'Состояние аккаунта';

CREATE TRIGGER t_hdh_accounts_stamp
  BEFORE INSERT OR UPDATE ON hdh_accounts
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdh_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdh_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY hdh_accounts_system_select ON hdh_accounts FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdh_accounts_system_update ON hdh_accounts FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdh_accounts_admin_all ON hdh_accounts FOR ALL TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() = 'admin')
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
COMMENT ON POLICY hdh_accounts_system_select ON hdh_accounts IS 'Система находит аккаунт по ключу вебхука и читает его при отправке';
COMMENT ON POLICY hdh_accounts_system_update ON hdh_accounts IS 'Система отмечает время последнего приёма';
CREATE POLICY hdh_accounts_staff_select ON hdh_accounts FOR SELECT TO hub_app USING (app.actor_type() = 'staff');
COMMENT ON POLICY hdh_accounts_admin_all ON hdh_accounts IS 'Аккаунты создаёт, включает и выключает администратор (ТЗ 19.13, CH-20)';
COMMENT ON POLICY hdh_accounts_staff_select ON hdh_accounts IS 'Сотрудники читают аккаунт без секретов: включён ли канал для ответа (решение 0261)';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdh_accounts TO hub_app;

-- ---------------------------------------------------------------------------
-- hdh_threads: диалог канала (личный чат, группа, номер)
-- ---------------------------------------------------------------------------
CREATE TABLE hdh_threads (
  thread_id       uuid        NOT NULL DEFAULT uuidv7(),
  account_id      uuid        NOT NULL,
  kind            text        NOT NULL,
  external_id     text        NOT NULL,
  user_id         uuid,
  org_id          uuid,
  linked_by       uuid,
  settings        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  last_inbound_on timestamptz,
  status          text        NOT NULL DEFAULT 'active',
  status_reason   text,
  created_by      text,
  created_on      timestamptz NOT NULL DEFAULT now(),
  modified_by     text,
  modified_on     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdh_threads_pk PRIMARY KEY (thread_id),
  CONSTRAINT hdh_threads_u1 UNIQUE (account_id, external_id),
  CONSTRAINT hdh_threads_f1 FOREIGN KEY (account_id) REFERENCES hdh_accounts (account_id),
  CONSTRAINT hdh_threads_f2 FOREIGN KEY (user_id) REFERENCES auth."user" ("id") ON DELETE SET NULL,
  CONSTRAINT hdh_threads_f3 FOREIGN KEY (org_id) REFERENCES hdu_organizations (org_id),
  CONSTRAINT hdh_threads_c1 CHECK (kind IN ('private', 'group')),
  CONSTRAINT hdh_threads_c2 CHECK (char_length(external_id) BETWEEN 1 AND 100),
  CONSTRAINT hdh_threads_c3 CHECK (jsonb_typeof(settings) = 'object' AND pg_column_size(settings) <= 4096),
  CONSTRAINT hdh_threads_c4 CHECK (status IN ('active', 'blocked', 'closed')),
  CONSTRAINT hdh_threads_c5 CHECK (status_reason IS NULL OR char_length(status_reason) <= 200),
  CONSTRAINT hdh_threads_c6 CHECK (kind = 'private' OR user_id IS NULL)
);

CREATE INDEX hdh_threads_i1 ON hdh_threads (user_id) WHERE user_id IS NOT NULL;

COMMENT ON TABLE hdh_threads IS 'Диалоги каналов (ТЗ 19.13): личный чат с ботом, группа проекта, номер. Пишет система, читают сотрудники';
COMMENT ON COLUMN hdh_threads.thread_id IS 'Идентификатор диалога';
COMMENT ON COLUMN hdh_threads.account_id IS 'Аккаунт канала';
COMMENT ON COLUMN hdh_threads.kind IS 'private (личный диалог) или group (группа проекта, привязка в вехе C2)';
COMMENT ON COLUMN hdh_threads.external_id IS 'Идентификатор чата, группы или номера в канале';
COMMENT ON COLUMN hdh_threads.user_id IS 'Пользователь портала за личным диалогом (привязанный, опознанный или гость). Для группы пусто';
COMMENT ON COLUMN hdh_threads.org_id IS 'Организация группы проекта. Привязку делает care или admin (веха C2)';
COMMENT ON COLUMN hdh_threads.linked_by IS 'Сотрудник, привязавший группу к организации (веха C2)';
COMMENT ON COLUMN hdh_threads.settings IS 'Настройки диалога: язык, подсказки бота в группе (CH-26)';
COMMENT ON COLUMN hdh_threads.last_inbound_on IS 'Когда пришло последнее сообщение отправителя';
COMMENT ON COLUMN hdh_threads.status IS 'active, blocked (канал отказал в доставке, например бот заблокирован) или closed';
COMMENT ON COLUMN hdh_threads.status_reason IS 'Причина blocked для сотрудника: код ответа канала, без текста сообщений';
COMMENT ON COLUMN hdh_threads.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdh_threads.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdh_threads.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdh_threads.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdh_threads_u1 ON hdh_threads IS 'Один диалог на внешний идентификатор в аккаунте';
COMMENT ON CONSTRAINT hdh_threads_c1 ON hdh_threads IS 'Вид диалога';
COMMENT ON CONSTRAINT hdh_threads_c2 ON hdh_threads IS 'Внешний идентификатор до 100 знаков';
COMMENT ON CONSTRAINT hdh_threads_c3 ON hdh_threads IS 'Настройки объектом не больше 4 КБ';
COMMENT ON CONSTRAINT hdh_threads_c4 ON hdh_threads IS 'Состояние диалога';
COMMENT ON CONSTRAINT hdh_threads_c5 ON hdh_threads IS 'Причина до 200 знаков';
COMMENT ON CONSTRAINT hdh_threads_c6 ON hdh_threads IS 'Пользователь есть только у личного диалога';
COMMENT ON INDEX hdh_threads_i1 IS 'Личные диалоги пользователя: выбор канала в поле ответа';

CREATE TRIGGER t_hdh_threads_stamp
  BEFORE INSERT OR UPDATE ON hdh_threads
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdh_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdh_threads FORCE ROW LEVEL SECURITY;
CREATE POLICY hdh_threads_system_all ON hdh_threads FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdh_threads_staff_select ON hdh_threads FOR SELECT TO hub_app USING (app.actor_type() = 'staff');
COMMENT ON POLICY hdh_threads_system_all ON hdh_threads IS 'Диалоги создаёт и меняет система при разборе событий и отправке';
COMMENT ON POLICY hdh_threads_staff_select ON hdh_threads IS 'Диалоги читают сотрудники: выбор канала, состояние доставки';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdh_threads TO hub_app;

-- ---------------------------------------------------------------------------
-- hdh_ticket_links: обращение и диалог, в котором оно ведётся
-- ---------------------------------------------------------------------------
CREATE TABLE hdh_ticket_links (
  link_id                  uuid        NOT NULL DEFAULT uuidv7(),
  ticket_id                uuid        NOT NULL,
  thread_id                uuid        NOT NULL,
  root_external_message_id text,
  is_active                boolean     NOT NULL DEFAULT true,
  created_by               text,
  created_on               timestamptz NOT NULL DEFAULT now(),
  modified_by              text,
  modified_on              timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdh_ticket_links_pk PRIMARY KEY (link_id),
  CONSTRAINT hdh_ticket_links_u1 UNIQUE (ticket_id, thread_id),
  CONSTRAINT hdh_ticket_links_f1 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets (ticket_id) ON DELETE CASCADE,
  CONSTRAINT hdh_ticket_links_f2 FOREIGN KEY (thread_id) REFERENCES hdh_threads (thread_id),
  CONSTRAINT hdh_ticket_links_c1 CHECK (root_external_message_id IS NULL OR char_length(root_external_message_id) <= 100)
);

CREATE INDEX hdh_ticket_links_i1 ON hdh_ticket_links (thread_id) WHERE is_active;

COMMENT ON TABLE hdh_ticket_links IS 'Связь обращения с диалогом канала (ТЗ 19.13): в каком диалоге ведётся обращение. Пишет система, читают сотрудники';
COMMENT ON COLUMN hdh_ticket_links.link_id IS 'Идентификатор связи';
COMMENT ON COLUMN hdh_ticket_links.ticket_id IS 'Обращение';
COMMENT ON COLUMN hdh_ticket_links.thread_id IS 'Диалог канала';
COMMENT ON COLUMN hdh_ticket_links.root_external_message_id IS 'Сообщение канала, с которого началось обращение (группа: ответ на него дополняет обращение)';
COMMENT ON COLUMN hdh_ticket_links.is_active IS 'Связь действует: обращение открыто в этом диалоге';
COMMENT ON COLUMN hdh_ticket_links.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdh_ticket_links.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdh_ticket_links.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdh_ticket_links.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdh_ticket_links_u1 ON hdh_ticket_links IS 'Одна связь на пару обращение и диалог';
COMMENT ON CONSTRAINT hdh_ticket_links_c1 ON hdh_ticket_links IS 'Внешний идентификатор до 100 знаков';
COMMENT ON INDEX hdh_ticket_links_i1 IS 'Открытые обращения диалога: выбор обращения для входящего сообщения (CH-12)';

CREATE TRIGGER t_hdh_ticket_links_stamp
  BEFORE INSERT OR UPDATE ON hdh_ticket_links
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdh_ticket_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdh_ticket_links FORCE ROW LEVEL SECURITY;
CREATE POLICY hdh_ticket_links_system_all ON hdh_ticket_links FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdh_ticket_links_staff_select ON hdh_ticket_links FOR SELECT TO hub_app USING (app.actor_type() = 'staff');
COMMENT ON POLICY hdh_ticket_links_system_all ON hdh_ticket_links IS 'Связи создаёт и меняет система';
COMMENT ON POLICY hdh_ticket_links_staff_select ON hdh_ticket_links IS 'Связи читают сотрудники';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdh_ticket_links TO hub_app;

-- ---------------------------------------------------------------------------
-- hdh_message_refs: сообщение обращения и его идентификатор в канале
-- ---------------------------------------------------------------------------
CREATE TABLE hdh_message_refs (
  ref_id              uuid        NOT NULL DEFAULT uuidv7(),
  thread_id           uuid        NOT NULL,
  ticket_id           uuid        NOT NULL,
  message_id          uuid,
  outbox_id           uuid,
  external_message_id text        NOT NULL,
  direction           text        NOT NULL,
  created_by          text,
  created_on          timestamptz NOT NULL DEFAULT now(),
  modified_by         text,
  modified_on         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdh_message_refs_pk PRIMARY KEY (ref_id),
  CONSTRAINT hdh_message_refs_u1 UNIQUE (thread_id, external_message_id),
  CONSTRAINT hdh_message_refs_f1 FOREIGN KEY (thread_id) REFERENCES hdh_threads (thread_id),
  CONSTRAINT hdh_message_refs_f2 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets (ticket_id) ON DELETE CASCADE,
  CONSTRAINT hdh_message_refs_f3 FOREIGN KEY (message_id) REFERENCES hdt_ticket_messages (message_id) ON DELETE CASCADE,
  CONSTRAINT hdh_message_refs_c1 CHECK (char_length(external_message_id) BETWEEN 1 AND 100),
  CONSTRAINT hdh_message_refs_c2 CHECK (direction IN ('in', 'out')),
  CONSTRAINT hdh_message_refs_c3 CHECK (direction = 'in' OR outbox_id IS NOT NULL)
);

CREATE INDEX hdh_message_refs_i1 ON hdh_message_refs (outbox_id) WHERE outbox_id IS NOT NULL;

COMMENT ON TABLE hdh_message_refs IS 'Сообщения канала, связанные с обращением (ТЗ 19.13): ответ клиента на сообщение обращения и отметки доставки. Пишет система, читают сотрудники';
COMMENT ON COLUMN hdh_message_refs.ref_id IS 'Идентификатор ссылки';
COMMENT ON COLUMN hdh_message_refs.thread_id IS 'Диалог канала';
COMMENT ON COLUMN hdh_message_refs.ticket_id IS 'Обращение';
COMMENT ON COLUMN hdh_message_refs.message_id IS 'Сообщение обращения. Пусто у служебного сообщения бота (вопрос с кнопками)';
COMMENT ON COLUMN hdh_message_refs.outbox_id IS 'Строка очереди исходящих, которая отправила сообщение (у исходящих)';
COMMENT ON COLUMN hdh_message_refs.external_message_id IS 'Идентификатор сообщения в канале';
COMMENT ON COLUMN hdh_message_refs.direction IS 'in (от клиента) или out (от портала)';
COMMENT ON COLUMN hdh_message_refs.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdh_message_refs.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdh_message_refs.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdh_message_refs.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdh_message_refs_u1 ON hdh_message_refs IS 'Сообщение канала связано с одним обращением';
COMMENT ON CONSTRAINT hdh_message_refs_c1 ON hdh_message_refs IS 'Внешний идентификатор от 1 до 100 знаков';
COMMENT ON CONSTRAINT hdh_message_refs_c2 ON hdh_message_refs IS 'Направление сообщения';
COMMENT ON CONSTRAINT hdh_message_refs_c3 ON hdh_message_refs IS 'У исходящего сообщения есть строка очереди';
COMMENT ON INDEX hdh_message_refs_i1 IS 'Отметки доставки находят ссылку по строке очереди';

CREATE TRIGGER t_hdh_message_refs_stamp
  BEFORE INSERT OR UPDATE ON hdh_message_refs
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdh_message_refs ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdh_message_refs FORCE ROW LEVEL SECURITY;
CREATE POLICY hdh_message_refs_system_all ON hdh_message_refs FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdh_message_refs_staff_select ON hdh_message_refs FOR SELECT TO hub_app USING (app.actor_type() = 'staff');
COMMENT ON POLICY hdh_message_refs_system_all ON hdh_message_refs IS 'Ссылки пишет система при разборе и отправке';
COMMENT ON POLICY hdh_message_refs_staff_select ON hdh_message_refs IS 'Ссылки читают сотрудники';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdh_message_refs TO hub_app;
