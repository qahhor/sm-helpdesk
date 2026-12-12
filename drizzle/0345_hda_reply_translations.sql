-- Перевод ответа сотрудника на язык клиента через фоновый процесс (решение 0361, уточнение CMP1-1, часть В).
--
-- По ТЗ 13.5 ключ Claude лежит только у фонового процесса, поэтому портал модель не вызывает. Кнопка "Перевести" ставит
-- строку "готовится" с текстом ответа и задание ai.reply_translation; фоновый процесс вырезает имена, организацию,
-- почту и телефоны, переводит и пишет итог в строку. Поле ответа спрашивает итог, пока он не придёт. Строку видит
-- только сотрудник, который её поставил, и система; клиент не видит ни одной строки. Текст ответа живёт час: строки
-- старше часа удаляет фоновый процесс.
SET LOCAL lock_timeout = '5s';

CREATE TABLE hda_reply_translations (
  translation_id  uuid        NOT NULL DEFAULT uuidv7(),
  org_id          uuid        NOT NULL,
  ticket_id       uuid        NOT NULL,
  requested_by    uuid        NOT NULL,
  from_locale     text        NOT NULL,
  to_locale       text        NOT NULL,
  source_text     text        NOT NULL,
  status          text        NOT NULL DEFAULT 'pending',
  result_text     text,
  created_by      text,
  created_on      timestamptz NOT NULL DEFAULT now(),
  modified_by     text,
  modified_on     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hda_reply_translations_pk PRIMARY KEY (translation_id),
  CONSTRAINT hda_reply_translations_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations (org_id),
  CONSTRAINT hda_reply_translations_f2 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets (ticket_id),
  CONSTRAINT hda_reply_translations_f3 FOREIGN KEY (requested_by) REFERENCES auth."user" ("id"),
  CONSTRAINT hda_reply_translations_c1 CHECK (from_locale IN ('ru', 'uz', 'en') AND to_locale IN ('ru', 'uz', 'en') AND from_locale <> to_locale),
  CONSTRAINT hda_reply_translations_c2 CHECK (status IN ('pending', 'ready', 'limited', 'failed')),
  CONSTRAINT hda_reply_translations_c3 CHECK ((status = 'ready') = (result_text IS NOT NULL)),
  CONSTRAINT hda_reply_translations_c4 CHECK (char_length(source_text) BETWEEN 1 AND 3000)
);

CREATE INDEX hda_reply_translations_i1 ON hda_reply_translations (org_id);
CREATE INDEX hda_reply_translations_i2 ON hda_reply_translations (ticket_id);
CREATE INDEX hda_reply_translations_i3 ON hda_reply_translations (requested_by);
CREATE INDEX hda_reply_translations_i4 ON hda_reply_translations (created_on);
COMMENT ON INDEX hda_reply_translations_i1 IS 'Внешний ключ: организация';
COMMENT ON INDEX hda_reply_translations_i2 IS 'Внешний ключ: обращение';
COMMENT ON INDEX hda_reply_translations_i3 IS 'Внешний ключ: кто попросил перевод';
COMMENT ON INDEX hda_reply_translations_i4 IS 'Удаление строк старше часа';

COMMENT ON TABLE hda_reply_translations IS 'Перевод ответа сотрудника на язык клиента, который делает фоновый процесс (решение 0361). Не переписка: клиент не видит, строки живут час';
COMMENT ON COLUMN hda_reply_translations.translation_id IS 'Идентификатор перевода';
COMMENT ON COLUMN hda_reply_translations.org_id IS 'Организация обращения';
COMMENT ON COLUMN hda_reply_translations.ticket_id IS 'Обращение, в которое пишется ответ';
COMMENT ON COLUMN hda_reply_translations.requested_by IS 'Сотрудник, нажавший "Перевести": только он видит итог';
COMMENT ON COLUMN hda_reply_translations.from_locale IS 'Язык ответа сотрудника';
COMMENT ON COLUMN hda_reply_translations.to_locale IS 'Язык обращения, на который переводится ответ';
COMMENT ON COLUMN hda_reply_translations.source_text IS 'Текст ответа сотрудника до очистки; в модель уходит после вырезания имён, организации, почты и телефонов';
COMMENT ON COLUMN hda_reply_translations.status IS 'pending (готовится), ready (перевод готов), limited (исчерпан предел), failed (не получился)';
COMMENT ON COLUMN hda_reply_translations.result_text IS 'Перевод для поля ответа; сотрудник правит его и отмечает "Проверил"';
COMMENT ON COLUMN hda_reply_translations.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hda_reply_translations.created_on IS 'Когда попросили перевод. Через час строка удаляется';
COMMENT ON COLUMN hda_reply_translations.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hda_reply_translations.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hda_reply_translations_c3 ON hda_reply_translations IS 'Текст перевода есть ровно у готовой строки';

CREATE TRIGGER t_hda_reply_translations_stamp
  BEFORE INSERT OR UPDATE ON hda_reply_translations
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hda_reply_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE hda_reply_translations FORCE ROW LEVEL SECURITY;
CREATE POLICY hda_reply_translations_owner_select ON hda_reply_translations FOR SELECT TO hub_app
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND requested_by::text = app.user_id()));
CREATE POLICY hda_reply_translations_staff_insert ON hda_reply_translations FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1', 'agent_l2', 'care', 'admin')
              AND requested_by::text = app.user_id() AND status = 'pending' AND result_text IS NULL
              AND EXISTS (SELECT 1 FROM hdt_tickets t WHERE t.ticket_id = hda_reply_translations.ticket_id AND t.org_id = hda_reply_translations.org_id));
CREATE POLICY hda_reply_translations_system_update ON hda_reply_translations FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hda_reply_translations_system_delete ON hda_reply_translations FOR DELETE TO hub_app USING (app.actor_type() = 'system');
COMMENT ON POLICY hda_reply_translations_owner_select ON hda_reply_translations IS 'Строку читают только поставивший её сотрудник и система. Клиент не читает';
COMMENT ON POLICY hda_reply_translations_staff_insert ON hda_reply_translations IS 'Запрос ставит сотрудник, который ведёт обращения, от своего имени, по видимому ему обращению, без перевода';
COMMENT ON POLICY hda_reply_translations_system_update ON hda_reply_translations IS 'Перевод и итог пишет фоновый процесс';
COMMENT ON POLICY hda_reply_translations_system_delete ON hda_reply_translations IS 'Строки старше часа удаляет фоновый процесс';
GRANT SELECT, INSERT, UPDATE, DELETE ON hda_reply_translations TO hub_app;
