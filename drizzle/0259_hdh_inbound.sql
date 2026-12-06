-- Веха C0, поток А (ТЗ CH-13, 19.6, 19.13, 19.15, C-T2, C-T7; план C0, решение 6; решение 0261): сырые события
-- каналов. Обработчик вебхука только проверяет подпись и записывает строку; уникальный ключ (аккаунт, событие)
-- отбрасывает повторную доставку. Разбор в фоновом процессе отмечает строку в той же транзакции, что пишет сообщение.
-- Строки старше 30 дней удаляет ночная очистка. Только система: сотрудники, клиенты и AI-сотрудник строк не видят.

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdh_inbound (
  inbound_id        uuid        NOT NULL DEFAULT uuidv7(),
  account_id        uuid        NOT NULL,
  external_event_id text        NOT NULL,
  raw               jsonb       NOT NULL,
  received_on       timestamptz NOT NULL DEFAULT now(),
  occurred_on       timestamptz,
  processed_on      timestamptz,
  result            text,
  attempts          integer     NOT NULL DEFAULT 0,
  thread_id         uuid,
  ticket_id         uuid,
  created_by        text,
  created_on        timestamptz NOT NULL DEFAULT now(),
  modified_by       text,
  modified_on       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdh_inbound_pk PRIMARY KEY (inbound_id),
  CONSTRAINT hdh_inbound_u1 UNIQUE (account_id, external_event_id),
  CONSTRAINT hdh_inbound_f1 FOREIGN KEY (account_id) REFERENCES hdh_accounts (account_id),
  CONSTRAINT hdh_inbound_f2 FOREIGN KEY (thread_id) REFERENCES hdh_threads (thread_id),
  CONSTRAINT hdh_inbound_f3 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets (ticket_id) ON DELETE SET NULL,
  CONSTRAINT hdh_inbound_c1 CHECK (char_length(external_event_id) BETWEEN 1 AND 200),
  CONSTRAINT hdh_inbound_c2 CHECK (pg_column_size(raw) <= 262144),
  CONSTRAINT hdh_inbound_c3 CHECK (result IS NULL OR result IN ('message', 'command', 'button', 'delivery', 'duplicate', 'stale',
                                                                 'ignored', 'rate_limited', 'awaiting_choice', 'disabled', 'failed')),
  CONSTRAINT hdh_inbound_c4 CHECK (attempts BETWEEN 0 AND 20),
  CONSTRAINT hdh_inbound_c5 CHECK ((processed_on IS NULL) = (result IS NULL OR result = 'awaiting_choice'))
);

CREATE INDEX hdh_inbound_i1 ON hdh_inbound (received_on);
CREATE INDEX hdh_inbound_i2 ON hdh_inbound (thread_id) WHERE result = 'awaiting_choice';

COMMENT ON TABLE hdh_inbound IS 'Сырые события каналов (ТЗ 19.13): каждое событие записывается один раз и разбирается один раз (CH-13). Только система, хранятся 30 дней';
COMMENT ON COLUMN hdh_inbound.inbound_id IS 'Идентификатор строки';
COMMENT ON COLUMN hdh_inbound.account_id IS 'Аккаунт канала, принявший событие';
COMMENT ON COLUMN hdh_inbound.external_event_id IS 'Идентификатор события в канале: уникален в пределах аккаунта, повтор отбрасывается';
COMMENT ON COLUMN hdh_inbound.raw IS 'Тело события как пришло, до 256 КБ. Удаляется вместе со строкой через 30 дней (C-T7)';
COMMENT ON COLUMN hdh_inbound.received_on IS 'Когда событие принято вебхуком';
COMMENT ON COLUMN hdh_inbound.occurred_on IS 'Время события по каналу. Событие старше суток не разбирается (C-T2)';
COMMENT ON COLUMN hdh_inbound.processed_on IS 'Когда разбор закончен. Пусто: ждёт разбора или выбора обращения кнопкой';
COMMENT ON COLUMN hdh_inbound.result IS 'Итог разбора: message, command, button, delivery, duplicate, stale, ignored, rate_limited, awaiting_choice (ждёт выбора обращения), disabled (канал выключен), failed';
COMMENT ON COLUMN hdh_inbound.attempts IS 'Попыток разбора';
COMMENT ON COLUMN hdh_inbound.thread_id IS 'Диалог, к которому отнесено событие';
COMMENT ON COLUMN hdh_inbound.ticket_id IS 'Обращение, в которое попало сообщение';
COMMENT ON COLUMN hdh_inbound.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdh_inbound.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdh_inbound.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdh_inbound.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdh_inbound_u1 ON hdh_inbound IS 'Событие канала записывается один раз (CH-13)';
COMMENT ON CONSTRAINT hdh_inbound_c1 ON hdh_inbound IS 'Идентификатор события от 1 до 200 знаков';
COMMENT ON CONSTRAINT hdh_inbound_c2 ON hdh_inbound IS 'Тело события не больше 256 КБ';
COMMENT ON CONSTRAINT hdh_inbound_c3 ON hdh_inbound IS 'Итог разбора из закрытого списка';
COMMENT ON CONSTRAINT hdh_inbound_c4 ON hdh_inbound IS 'Попыток разбора не больше 20';
COMMENT ON CONSTRAINT hdh_inbound_c5 ON hdh_inbound IS 'Отметка разбора есть у каждого итога, кроме ожидания выбора';
COMMENT ON INDEX hdh_inbound_i1 IS 'Очистка по сроку хранения';
COMMENT ON INDEX hdh_inbound_i2 IS 'Сообщение диалога, которое ждёт выбора обращения кнопкой';

CREATE TRIGGER t_hdh_inbound_stamp
  BEFORE INSERT OR UPDATE ON hdh_inbound
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdh_inbound ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdh_inbound FORCE ROW LEVEL SECURITY;
CREATE POLICY hdh_inbound_system_all ON hdh_inbound FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
COMMENT ON POLICY hdh_inbound_system_all ON hdh_inbound IS 'Сырые события пишет, разбирает и удаляет только система';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdh_inbound TO hub_app;
