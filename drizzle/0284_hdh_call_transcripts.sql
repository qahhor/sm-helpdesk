-- Веха C7, поток А (ТЗ 19.11 "Запись и расшифровка", 19.13 "call_transcripts", CH-50, CH-30; C-I5, C-I8; план C7,
-- решения 5-9; решения 0272 и 0273): машинная расшифровка звонка или голосового сообщения.
--
-- hdh_call_transcripts: расшифровка ровно одного источника - звонка с записью или голосового вложения обращения.
-- Текст и краткий итог даёт сервис расшифровки (KotibAI, ответы владельца 0272, пункты 2 и 4), оба помечены как
-- машинные. В переписку обращения, события, уведомления, поиск и выгрузки текст не пишется: внутренние заметки
-- читает AI-сотрудник (C-I8). Сотрудник линии ставит запрос "Расшифровать" (строка pending от своего имени, запись
-- аудита в той же транзакции) и повторяет неудачный (failed -> pending); остальное пишет система: фоновая задача
-- channel.transcribe, ночная очистка по сроку, обезличивание и отвязка канала. Читают сотрудники и система; клиент,
-- посетитель и AI-сотрудник не видят ни строки. Таблица новая: ограничения проверяются сразу, NOT VALID не нужен.

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdh_call_transcripts (
  transcript_id  uuid        NOT NULL DEFAULT uuidv7(),
  call_id        uuid,
  attachment_id  uuid,
  provider       text        NOT NULL,
  language       text,
  state          text        NOT NULL DEFAULT 'pending',
  body           text,
  summary        text,
  is_machine     boolean     NOT NULL DEFAULT true,
  duration_s     integer,
  failure        text,
  requested_by   uuid,
  delete_after   timestamptz NOT NULL,
  created_by     text,
  created_on     timestamptz NOT NULL DEFAULT now(),
  modified_by    text,
  modified_on    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdh_call_transcripts_pk PRIMARY KEY (transcript_id),
  CONSTRAINT hdh_call_transcripts_u1 UNIQUE (call_id),
  CONSTRAINT hdh_call_transcripts_u2 UNIQUE (attachment_id),
  CONSTRAINT hdh_call_transcripts_f1 FOREIGN KEY (call_id) REFERENCES hdh_calls (call_id) ON DELETE CASCADE,
  CONSTRAINT hdh_call_transcripts_f2 FOREIGN KEY (attachment_id) REFERENCES hdt_attachments (attachment_id) ON DELETE CASCADE,
  CONSTRAINT hdh_call_transcripts_f3 FOREIGN KEY (requested_by) REFERENCES auth."user" ("id") ON DELETE SET NULL,
  CONSTRAINT hdh_call_transcripts_c1 CHECK (num_nonnulls(call_id, attachment_id) = 1),
  CONSTRAINT hdh_call_transcripts_c2 CHECK (provider ~ '^[a-z_]{1,40}$'),
  CONSTRAINT hdh_call_transcripts_c3 CHECK (language IS NULL OR language ~ '^[a-z]{2,3}$'),
  CONSTRAINT hdh_call_transcripts_c4 CHECK (state IN ('pending', 'done', 'failed')),
  CONSTRAINT hdh_call_transcripts_c5 CHECK (body IS NULL OR char_length(body) <= 100000),
  CONSTRAINT hdh_call_transcripts_c6 CHECK (summary IS NULL OR char_length(summary) <= 4000),
  CONSTRAINT hdh_call_transcripts_c7 CHECK (is_machine),
  CONSTRAINT hdh_call_transcripts_c8 CHECK (duration_s IS NULL OR duration_s BETWEEN 0 AND 86400),
  CONSTRAINT hdh_call_transcripts_c9 CHECK ((state = 'done') = (body IS NOT NULL)),
  CONSTRAINT hdh_call_transcripts_c10 CHECK (summary IS NULL OR state = 'done'),
  CONSTRAINT hdh_call_transcripts_c11 CHECK ((state = 'failed') = (failure IS NOT NULL)),
  CONSTRAINT hdh_call_transcripts_c12 CHECK (failure IS NULL OR failure IN ('not_connected', 'disabled', 'unavailable', 'failed', 'too_large'))
);

CREATE INDEX hdh_call_transcripts_i1 ON hdh_call_transcripts (delete_after);

COMMENT ON TABLE hdh_call_transcripts IS 'Машинные расшифровки звонков и голосовых сообщений (C7, CH-50, CH-30): текст и итог сервиса расшифровки, только сотрудникам';
COMMENT ON COLUMN hdh_call_transcripts.transcript_id IS 'Расшифровка';
COMMENT ON COLUMN hdh_call_transcripts.call_id IS 'Звонок с записью; пусто у голосового вложения';
COMMENT ON COLUMN hdh_call_transcripts.attachment_id IS 'Голосовое вложение обращения; пусто у звонка';
COMMENT ON COLUMN hdh_call_transcripts.provider IS 'Сервис расшифровки: kotibai; memory - заглушка тестов';
COMMENT ON COLUMN hdh_call_transcripts.language IS 'Язык расшифровки, код ISO 639; пусто - не определён';
COMMENT ON COLUMN hdh_call_transcripts.state IS 'pending: ждёт фоновой задачи; done: готова; failed: не получилась';
COMMENT ON COLUMN hdh_call_transcripts.body IS 'Текст расшифровки (машинный, возможны ошибки)';
COMMENT ON COLUMN hdh_call_transcripts.summary IS 'Краткий итог разговора от сервиса расшифровки (машинный)';
COMMENT ON COLUMN hdh_call_transcripts.is_machine IS 'Пометка "машинная расшифровка": всегда да, текст пишет не человек';
COMMENT ON COLUMN hdh_call_transcripts.duration_s IS 'Длительность расшифрованного звука в секундах';
COMMENT ON COLUMN hdh_call_transcripts.failure IS 'Причина неудачи: not_connected, disabled, unavailable, failed, too_large';
COMMENT ON COLUMN hdh_call_transcripts.requested_by IS 'Сотрудник, который нажал "Расшифровать"';
COMMENT ON COLUMN hdh_call_transcripts.delete_after IS 'Когда строку удалит ночная очистка (срок telephony.keep_days)';
COMMENT ON COLUMN hdh_call_transcripts.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdh_call_transcripts.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdh_call_transcripts.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdh_call_transcripts.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdh_call_transcripts_u1 ON hdh_call_transcripts IS 'Одна расшифровка на звонок: повтор нажатия и задачи второй строки не создаёт';
COMMENT ON CONSTRAINT hdh_call_transcripts_u2 ON hdh_call_transcripts IS 'Одна расшифровка на голосовое вложение';
COMMENT ON CONSTRAINT hdh_call_transcripts_c1 ON hdh_call_transcripts IS 'Источник ровно один: звонок или вложение';
COMMENT ON CONSTRAINT hdh_call_transcripts_c2 ON hdh_call_transcripts IS 'Код сервиса из безопасных знаков';
COMMENT ON CONSTRAINT hdh_call_transcripts_c3 ON hdh_call_transcripts IS 'Язык кодом ISO 639';
COMMENT ON CONSTRAINT hdh_call_transcripts_c4 ON hdh_call_transcripts IS 'Состояние из закрытого списка';
COMMENT ON CONSTRAINT hdh_call_transcripts_c5 ON hdh_call_transcripts IS 'Текст не длиннее 100 000 знаков';
COMMENT ON CONSTRAINT hdh_call_transcripts_c6 ON hdh_call_transcripts IS 'Итог не длиннее 4000 знаков';
COMMENT ON CONSTRAINT hdh_call_transcripts_c7 ON hdh_call_transcripts IS 'Расшифровка всегда машинная';
COMMENT ON CONSTRAINT hdh_call_transcripts_c8 ON hdh_call_transcripts IS 'Длительность не больше суток';
COMMENT ON CONSTRAINT hdh_call_transcripts_c9 ON hdh_call_transcripts IS 'Текст есть только у готовой расшифровки';
COMMENT ON CONSTRAINT hdh_call_transcripts_c10 ON hdh_call_transcripts IS 'Итог только у готовой расшифровки';
COMMENT ON CONSTRAINT hdh_call_transcripts_c11 ON hdh_call_transcripts IS 'Причина есть только у неудачной';
COMMENT ON CONSTRAINT hdh_call_transcripts_c12 ON hdh_call_transcripts IS 'Причина неудачи из закрытого списка';
COMMENT ON INDEX hdh_call_transcripts_i1 IS 'Ночная очистка по сроку хранения';

CREATE TRIGGER t_hdh_call_transcripts_stamp
  BEFORE INSERT OR UPDATE ON hdh_call_transcripts
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdh_call_transcripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdh_call_transcripts FORCE ROW LEVEL SECURITY;
CREATE POLICY hdh_call_transcripts_staff_select ON hdh_call_transcripts FOR SELECT TO hub_app
  USING (app.actor_type() IN ('staff', 'system'));
COMMENT ON POLICY hdh_call_transcripts_staff_select ON hdh_call_transcripts IS 'Расшифровки читают сотрудники (роли линий и аудит открытия текста проверяет код) и система; клиент и AI-сотрудник нет (C-I5, C-I8)';
CREATE POLICY hdh_call_transcripts_staff_request ON hdh_call_transcripts FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND state = 'pending' AND body IS NULL AND summary IS NULL AND failure IS NULL
              AND requested_by::text = app.user_id()::text);
COMMENT ON POLICY hdh_call_transcripts_staff_request ON hdh_call_transcripts IS 'Сотрудник ставит запрос "Расшифровать" от своего имени: пустая строка pending';
CREATE POLICY hdh_call_transcripts_staff_retry ON hdh_call_transcripts FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND state = 'failed')
  WITH CHECK (app.actor_type() = 'staff' AND state = 'pending' AND requested_by::text = app.user_id()::text);
COMMENT ON POLICY hdh_call_transcripts_staff_retry ON hdh_call_transcripts IS 'Сотрудник повторяет неудачную расшифровку: failed -> pending от своего имени';
CREATE POLICY hdh_call_transcripts_system_write ON hdh_call_transcripts FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
COMMENT ON POLICY hdh_call_transcripts_system_write ON hdh_call_transcripts IS 'Текст, итог и состояние пишет система (фоновая задача), удаляет очистка и обезличивание';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdh_call_transcripts TO hub_app;

-- Сотрудник при повторе меняет только состояние, причину и того, кто попросил: источник, текст и срок пишет система.
CREATE FUNCTION app.hdh_call_transcripts_staff_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF app.actor_type() <> 'staff' THEN
    RETURN NEW;
  END IF;
  IF (NEW.call_id, NEW.attachment_id, NEW.provider, NEW.language, NEW.body, NEW.summary, NEW.is_machine, NEW.duration_s, NEW.delete_after)
     IS DISTINCT FROM
     (OLD.call_id, OLD.attachment_id, OLD.provider, OLD.language, OLD.body, OLD.summary, OLD.is_machine, OLD.duration_s, OLD.delete_after)
     OR NEW.failure IS NOT NULL THEN
    RAISE EXCEPTION 'сотрудник только повторяет неудачную расшифровку' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdh_call_transcripts_staff_guard() IS 'Триггер: сотрудник меняет у расшифровки только состояние failed -> pending от своего имени (C7)';
CREATE TRIGGER t_hdh_call_transcripts_staff_guard BEFORE UPDATE ON hdh_call_transcripts FOR EACH ROW EXECUTE FUNCTION app.hdh_call_transcripts_staff_guard();
