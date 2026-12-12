-- Перевод ответа агента на язык клиента (веха CMP1-1, часть В; решение владельца 0350, поправка 14.3 ТЗ).
--
-- hdt_message_originals: текст ответа сотрудника до машинного перевода. Клиент получает в переписке перевод, который
-- сотрудник проверил, с пометкой о машинном переводе на языке клиента (пометку ставит код). Оригинал виден только
-- сотрудникам и системе: клиент не читает ни одной строки. Строку пишет сотрудник в транзакции ответа, от своего
-- имени; строки не меняются и не удаляются, живут столько же, сколько сообщение.
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdt_message_originals (
  message_id     uuid        NOT NULL,
  org_id         uuid        NOT NULL,
  ticket_id      uuid        NOT NULL,
  body           text        NOT NULL,
  translated_to  text        NOT NULL,
  reviewed_by    uuid        NOT NULL,
  created_by     text,
  created_on     timestamptz NOT NULL DEFAULT now(),
  modified_by    text,
  modified_on    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_message_originals_pk PRIMARY KEY (message_id),
  CONSTRAINT hdt_message_originals_f1 FOREIGN KEY (message_id) REFERENCES hdt_ticket_messages (message_id),
  CONSTRAINT hdt_message_originals_f2 FOREIGN KEY (org_id) REFERENCES hdu_organizations (org_id),
  CONSTRAINT hdt_message_originals_f3 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets (ticket_id),
  CONSTRAINT hdt_message_originals_f4 FOREIGN KEY (reviewed_by) REFERENCES auth."user" ("id"),
  CONSTRAINT hdt_message_originals_c1 CHECK (translated_to IN ('ru', 'uz', 'en')),
  CONSTRAINT hdt_message_originals_c2 CHECK (char_length(body) BETWEEN 1 AND 20000)
);

CREATE INDEX hdt_message_originals_i1 ON hdt_message_originals (org_id);
CREATE INDEX hdt_message_originals_i2 ON hdt_message_originals (ticket_id);
CREATE INDEX hdt_message_originals_i3 ON hdt_message_originals (reviewed_by);
COMMENT ON INDEX hdt_message_originals_i1 IS 'Внешний ключ: организация';
COMMENT ON INDEX hdt_message_originals_i2 IS 'Оригиналы обращения для страницы сотрудника; внешний ключ обращения';
COMMENT ON INDEX hdt_message_originals_i3 IS 'Внешний ключ: кто проверил перевод';

COMMENT ON TABLE hdt_message_originals IS 'Ответ сотрудника до машинного перевода на язык клиента (CMP1-1, решение 0350). Только для сотрудников';
COMMENT ON COLUMN hdt_message_originals.message_id IS 'Сообщение с переводом, которое получил клиент';
COMMENT ON COLUMN hdt_message_originals.org_id IS 'Организация обращения';
COMMENT ON COLUMN hdt_message_originals.ticket_id IS 'Обращение';
COMMENT ON COLUMN hdt_message_originals.body IS 'Текст сотрудника до перевода. Клиенту не показывается';
COMMENT ON COLUMN hdt_message_originals.translated_to IS 'Язык перевода: язык обращения';
COMMENT ON COLUMN hdt_message_originals.reviewed_by IS 'Сотрудник, который проверил перевод и отправил ответ';
COMMENT ON COLUMN hdt_message_originals.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdt_message_originals.created_on IS 'Когда отправлен ответ';
COMMENT ON COLUMN hdt_message_originals.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdt_message_originals.modified_on IS 'Когда строка изменена последний раз. Заполняет база';

CREATE TRIGGER t_hdt_message_originals_stamp
  BEFORE INSERT OR UPDATE ON hdt_message_originals
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdt_message_originals ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_message_originals FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_message_originals_internal_select ON hdt_message_originals FOR SELECT TO hub_app
  USING (app.is_internal() AND EXISTS (SELECT 1 FROM hdt_tickets t WHERE t.ticket_id = hdt_message_originals.ticket_id));
CREATE POLICY hdt_message_originals_staff_insert ON hdt_message_originals FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1', 'agent_l2', 'care', 'admin')
              AND reviewed_by::text = app.user_id()
              AND EXISTS (SELECT 1 FROM hdt_ticket_messages m
                          WHERE m.message_id = hdt_message_originals.message_id AND m.ticket_id = hdt_message_originals.ticket_id
                            AND m.org_id = hdt_message_originals.org_id AND m.author_id::text = app.user_id()
                            AND m.author_type = 'staff' AND NOT m.is_internal));
COMMENT ON POLICY hdt_message_originals_internal_select ON hdt_message_originals IS 'Оригиналы читают сотрудники и система, только по видимым им обращениям. Клиент не читает';
COMMENT ON POLICY hdt_message_originals_staff_insert ON hdt_message_originals IS 'Оригинал пишет автор публичного ответа, который ведёт обращения, от своего имени';
GRANT SELECT, INSERT ON hdt_message_originals TO hub_app;
