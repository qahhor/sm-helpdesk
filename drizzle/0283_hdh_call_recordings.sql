-- Веха C7, поток А (ТЗ 19.11 "Запись и расшифровка", 19.13, CH-45, CH-49, C-T11; план C7, решения 1-4, 8;
-- решения 0272 и 0273): ссылка на запись разговора отдельно от звонка.
--
-- hdh_call_recordings: ссылка АТС на запись звонка (download_url события call-end или свежая ссылка по uuid). Сама
-- запись остаётся в АТС, портал её не хранит. Ссылка - секрет на предъявителя: хранится зашифрованной
-- (src/security/secret-box.ts, контекст "hdh_call_recordings:<аккаунт>:<звонок АТС>"), в списки, поток событий и
-- журналы не попадает, выдаётся только точкой входа GET /api/calls/{id}/recording с записью в журнале аудита.
-- Строку пишет система при разборе события АТС, только при включённой настройке telephony.recording; удаляет
-- ночная очистка по сроку (telephony.keep_days, 365 суток), обезличивание человека и отвязка канала. Читают
-- сотрудники (выдачу ограничивает код: роли линий) и система; клиент, посетитель и AI-сотрудник не видят ни строки.
-- Таблица новая: ограничения проверяются сразу, NOT VALID не нужен.

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdh_call_recordings (
  recording_id uuid        NOT NULL DEFAULT uuidv7(),
  call_id      uuid        NOT NULL,
  sealed_url   text        NOT NULL,
  received_on  timestamptz NOT NULL DEFAULT now(),
  delete_after timestamptz NOT NULL,
  created_by   text,
  created_on   timestamptz NOT NULL DEFAULT now(),
  modified_by  text,
  modified_on  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdh_call_recordings_pk PRIMARY KEY (recording_id),
  CONSTRAINT hdh_call_recordings_u1 UNIQUE (call_id),
  CONSTRAINT hdh_call_recordings_f1 FOREIGN KEY (call_id) REFERENCES hdh_calls (call_id) ON DELETE CASCADE,
  CONSTRAINT hdh_call_recordings_c1 CHECK (sealed_url ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' AND char_length(sealed_url) <= 4000),
  CONSTRAINT hdh_call_recordings_c2 CHECK (delete_after > received_on)
);

CREATE INDEX hdh_call_recordings_i1 ON hdh_call_recordings (delete_after);

COMMENT ON TABLE hdh_call_recordings IS 'Ссылки АТС на записи разговоров (C7, CH-45, CH-49): зашифрованы, выдаются только с записью в журнале аудита. Звука в портале нет';
COMMENT ON COLUMN hdh_call_recordings.recording_id IS 'Строка ссылки';
COMMENT ON COLUMN hdh_call_recordings.call_id IS 'Звонок: одна ссылка на звонок';
COMMENT ON COLUMN hdh_call_recordings.sealed_url IS 'Ссылка АТС на запись, зашифрованная AES-256-GCM (secret-box v1)';
COMMENT ON COLUMN hdh_call_recordings.received_on IS 'Когда ссылка получена из события АТС';
COMMENT ON COLUMN hdh_call_recordings.delete_after IS 'Когда строку удалит ночная очистка (срок telephony.keep_days)';
COMMENT ON COLUMN hdh_call_recordings.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdh_call_recordings.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdh_call_recordings.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdh_call_recordings.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdh_call_recordings_u1 ON hdh_call_recordings IS 'Одна ссылка на звонок: повтор события второй строки не создаёт';
COMMENT ON CONSTRAINT hdh_call_recordings_c1 ON hdh_call_recordings IS 'Только зашифрованное значение secret-box, не открытая ссылка';
COMMENT ON CONSTRAINT hdh_call_recordings_c2 ON hdh_call_recordings IS 'Срок удаления позже получения';
COMMENT ON INDEX hdh_call_recordings_i1 IS 'Ночная очистка по сроку хранения';

CREATE TRIGGER t_hdh_call_recordings_stamp
  BEFORE INSERT OR UPDATE ON hdh_call_recordings
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdh_call_recordings ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdh_call_recordings FORCE ROW LEVEL SECURITY;
CREATE POLICY hdh_call_recordings_staff_select ON hdh_call_recordings FOR SELECT TO hub_app
  USING (app.actor_type() IN ('staff', 'system'));
COMMENT ON POLICY hdh_call_recordings_staff_select ON hdh_call_recordings IS 'Ссылки читают сотрудники (выдачу проверяет код: роли линий, настройка, аудит) и система; клиент и AI-сотрудник нет';
CREATE POLICY hdh_call_recordings_system_write ON hdh_call_recordings FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
COMMENT ON POLICY hdh_call_recordings_system_write ON hdh_call_recordings IS 'Ссылки пишет и удаляет только система: разбор события АТС, очистка по сроку, обезличивание';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdh_call_recordings TO hub_app;
