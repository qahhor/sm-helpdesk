-- Веха C4, поток А (ТЗ 19.9 "Сайт", 19.13 "visitor_sessions", 19.16, CH-37, CH-54, C-T9, C-T14; план C4, решения 2,
-- 3, 8, 10, 11; решение 0269): сессии посетителя сайта в чате без входа. Посетитель прошёл проверку "не робот",
-- указал имя и телефон; браузер получил случайный токен, в базе только его sha256. До передачи сотруднику посетитель
-- разговаривает с чат-ботом справки, реплики лежат в turns. Передача создаёт гостя и обращение в "Неопознанных"
-- (guest_user_id, ticket_id, handed_off_on). spam_on: сотрудник отметил обращение "Спам", новые сессии с того же
-- адреса не открываются 30 дней. Только система: клиенты, сотрудники, посетитель и AI-сотрудник строк не видят.
-- Строки удаляет ночная очистка через 30 дней после срока (и после отметки "Спам").

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdh_visitor_sessions (
  session_id     uuid        NOT NULL DEFAULT uuidv7(),
  token_hash     text        NOT NULL,
  name           text        NOT NULL,
  phone          text        NOT NULL,
  locale         text        NOT NULL,
  ip_hash        text,
  page           text,
  turns          jsonb       NOT NULL DEFAULT '[]'::jsonb,
  guest_user_id  uuid,
  ticket_id      uuid,
  handed_off_on  timestamptz,
  spam_on        timestamptz,
  last_active_on timestamptz NOT NULL DEFAULT now(),
  expires_on     timestamptz NOT NULL,
  created_by     text,
  created_on     timestamptz NOT NULL DEFAULT now(),
  modified_by    text,
  modified_on    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdh_visitor_sessions_pk PRIMARY KEY (session_id),
  CONSTRAINT hdh_visitor_sessions_u1 UNIQUE (token_hash),
  CONSTRAINT hdh_visitor_sessions_f1 FOREIGN KEY (guest_user_id) REFERENCES auth."user" ("id") ON DELETE SET NULL,
  CONSTRAINT hdh_visitor_sessions_f2 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets (ticket_id) ON DELETE SET NULL,
  CONSTRAINT hdh_visitor_sessions_c1 CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT hdh_visitor_sessions_c2 CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  CONSTRAINT hdh_visitor_sessions_c3 CHECK (phone ~ '^\+[0-9]{8,15}$'),
  CONSTRAINT hdh_visitor_sessions_c4 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdh_visitor_sessions_c5 CHECK (ip_hash IS NULL OR ip_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT hdh_visitor_sessions_c6 CHECK (page IS NULL OR char_length(page) <= 500),
  CONSTRAINT hdh_visitor_sessions_c7 CHECK (jsonb_typeof(turns) = 'array' AND pg_column_size(turns) <= 262144),
  CONSTRAINT hdh_visitor_sessions_c8 CHECK (handed_off_on IS NULL OR guest_user_id IS NOT NULL OR ticket_id IS NULL)
);

CREATE INDEX hdh_visitor_sessions_i1 ON hdh_visitor_sessions (ip_hash, spam_on) WHERE spam_on IS NOT NULL;
CREATE INDEX hdh_visitor_sessions_i2 ON hdh_visitor_sessions (expires_on);
CREATE INDEX hdh_visitor_sessions_i3 ON hdh_visitor_sessions (guest_user_id) WHERE guest_user_id IS NOT NULL;
CREATE INDEX hdh_visitor_sessions_i4 ON hdh_visitor_sessions (ticket_id) WHERE ticket_id IS NOT NULL;

COMMENT ON TABLE hdh_visitor_sessions IS 'Сессии посетителя сайта в чате без входа (C4): имя, телефон, разговор с чат-ботом до передачи, гость и обращение после';
COMMENT ON COLUMN hdh_visitor_sessions.session_id IS 'Сессия; внешний идентификатор гостя вида webchat';
COMMENT ON COLUMN hdh_visitor_sessions.token_hash IS 'sha256 токена посетителя в шестнадцатеричном виде. Сам токен браузер получает один раз';
COMMENT ON COLUMN hdh_visitor_sessions.name IS 'Имя, которое указал посетитель';
COMMENT ON COLUMN hdh_visitor_sessions.phone IS 'Телефон посетителя в международном виде. Личность не подтверждает (C-T4)';
COMMENT ON COLUMN hdh_visitor_sessions.locale IS 'Язык страницы чата';
COMMENT ON COLUMN hdh_visitor_sessions.ip_hash IS 'HMAC адреса посетителя: предел частоты и отметка "Спам". Сам адрес не хранится';
COMMENT ON COLUMN hdh_visitor_sessions.page IS 'Страница сайта, с которой открыт чат (подсказка сотруднику, в модель не уходит)';
COMMENT ON COLUMN hdh_visitor_sessions.turns IS 'Реплики до передачи: вопросы посетителя, ответы чат-бота справки, оценки. Не больше 30 реплик';
COMMENT ON COLUMN hdh_visitor_sessions.guest_user_id IS 'Гость служебной организации, созданный при передаче';
COMMENT ON COLUMN hdh_visitor_sessions.ticket_id IS 'Обращение в "Неопознанных", созданное при передаче';
COMMENT ON COLUMN hdh_visitor_sessions.handed_off_on IS 'Когда посетитель попросил сотрудника. Повторная передача обращения не создаёт';
COMMENT ON COLUMN hdh_visitor_sessions.spam_on IS 'Сотрудник отметил обращение "Спам": новые сессии с этого адреса закрыты 30 дней';
COMMENT ON COLUMN hdh_visitor_sessions.last_active_on IS 'Последнее сообщение посетителя';
COMMENT ON COLUMN hdh_visitor_sessions.expires_on IS 'Срок токена: 24 часа от последнего сообщения';
COMMENT ON COLUMN hdh_visitor_sessions.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdh_visitor_sessions.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdh_visitor_sessions.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdh_visitor_sessions.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdh_visitor_sessions_u1 ON hdh_visitor_sessions IS 'Токен посетителя уникален';
COMMENT ON CONSTRAINT hdh_visitor_sessions_c1 ON hdh_visitor_sessions IS 'sha256 в шестнадцатеричном виде';
COMMENT ON CONSTRAINT hdh_visitor_sessions_c2 ON hdh_visitor_sessions IS 'Имя от 1 до 100 знаков';
COMMENT ON CONSTRAINT hdh_visitor_sessions_c3 ON hdh_visitor_sessions IS 'Телефон в международном виде: плюс и от 8 до 15 цифр';
COMMENT ON CONSTRAINT hdh_visitor_sessions_c4 ON hdh_visitor_sessions IS 'Язык портала';
COMMENT ON CONSTRAINT hdh_visitor_sessions_c5 ON hdh_visitor_sessions IS 'HMAC адреса в шестнадцатеричном виде';
COMMENT ON CONSTRAINT hdh_visitor_sessions_c6 ON hdh_visitor_sessions IS 'Адрес страницы не длиннее 500 знаков';
COMMENT ON CONSTRAINT hdh_visitor_sessions_c7 ON hdh_visitor_sessions IS 'Реплики массивом не больше 256 КБ';
COMMENT ON CONSTRAINT hdh_visitor_sessions_c8 ON hdh_visitor_sessions IS 'Обращение передачи есть только вместе с гостем';
COMMENT ON INDEX hdh_visitor_sessions_i1 IS 'Адреса, отмеченные "Спам": проверка при новой сессии';
COMMENT ON INDEX hdh_visitor_sessions_i2 IS 'Очистка по сроку';
COMMENT ON INDEX hdh_visitor_sessions_i3 IS 'Сессия гостя: имя и телефон в "Неопознанных"';
COMMENT ON INDEX hdh_visitor_sessions_i4 IS 'Сессия обращения: отметка "Спам"';

CREATE TRIGGER t_hdh_visitor_sessions_stamp
  BEFORE INSERT OR UPDATE ON hdh_visitor_sessions
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdh_visitor_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdh_visitor_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY hdh_visitor_sessions_system_all ON hdh_visitor_sessions FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
COMMENT ON POLICY hdh_visitor_sessions_system_all ON hdh_visitor_sessions IS 'Сессии посетителей читает и пишет только система (19.13)';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdh_visitor_sessions TO hub_app;

-- Чат на сайте один на портал, как клиентский бот Telegram (решение 10 плана C4).
CREATE UNIQUE INDEX hdh_accounts_u3 ON hdh_accounts (kind) WHERE kind = 'webchat_site';
COMMENT ON INDEX hdh_accounts_u3 IS 'Чат на сайте один на портал (C4)';
