-- Веха C5, потоки А и Б (ТЗ 19.8, 19.13 "wa_templates", CH-16, CH-31, CH-33; план C5, решения 1, 2, 5; решение 0270):
-- WhatsApp. Код привязки получает вид whatsapp (полная привязка кодом из профиля). Номер WhatsApp один на портал, как
-- клиентский бот Telegram. Шаблоны сообщений синхронизируются с Meta: читают сотрудники, пишет только система.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdu_link_codes DROP CONSTRAINT hdu_link_codes_c1;
ALTER TABLE hdu_link_codes ADD CONSTRAINT hdu_link_codes_c1 CHECK (kind IN ('telegram', 'whatsapp')) NOT VALID;
COMMENT ON CONSTRAINT hdu_link_codes_c1 ON hdu_link_codes IS 'Канал кода привязки: telegram или whatsapp (C5)';

CREATE UNIQUE INDEX hdh_accounts_u4 ON hdh_accounts (kind) WHERE kind = 'whatsapp_number';
COMMENT ON INDEX hdh_accounts_u4 IS 'Номер WhatsApp один на портал (C5, решение ТЗ 86)';

CREATE TABLE hdh_wa_templates (
  template_id  uuid        NOT NULL DEFAULT uuidv7(),
  account_id   uuid        NOT NULL,
  name         text        NOT NULL,
  locale       text        NOT NULL,
  category     text        NOT NULL,
  status       text        NOT NULL,
  body         text        NOT NULL DEFAULT '',
  variables    smallint    NOT NULL DEFAULT 0,
  synced_on    timestamptz NOT NULL DEFAULT now(),
  created_by   text,
  created_on   timestamptz NOT NULL DEFAULT now(),
  modified_by  text,
  modified_on  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdh_wa_templates_pk PRIMARY KEY (template_id),
  CONSTRAINT hdh_wa_templates_u1 UNIQUE (account_id, name, locale),
  CONSTRAINT hdh_wa_templates_f1 FOREIGN KEY (account_id) REFERENCES hdh_accounts (account_id) ON DELETE CASCADE,
  CONSTRAINT hdh_wa_templates_c1 CHECK (name ~ '^[a-z0-9_]+$' AND char_length(name) <= 512),
  CONSTRAINT hdh_wa_templates_c2 CHECK (locale ~ '^[a-z]{2,3}(_[A-Z]{2})?$'),
  CONSTRAINT hdh_wa_templates_c3 CHECK (char_length(category) BETWEEN 1 AND 40 AND char_length(status) BETWEEN 1 AND 40),
  CONSTRAINT hdh_wa_templates_c4 CHECK (char_length(body) <= 2048),
  CONSTRAINT hdh_wa_templates_c5 CHECK (variables BETWEEN 0 AND 20)
);

COMMENT ON TABLE hdh_wa_templates IS 'Шаблоны сообщений WhatsApp из кабинета Meta (C5, CH-33): синхронизация раз в сутки и кнопкой';
COMMENT ON COLUMN hdh_wa_templates.template_id IS 'Строка шаблона';
COMMENT ON COLUMN hdh_wa_templates.account_id IS 'Номер WhatsApp';
COMMENT ON COLUMN hdh_wa_templates.name IS 'Название шаблона в Meta';
COMMENT ON COLUMN hdh_wa_templates.locale IS 'Код языка шаблона в Meta (ru, uz, en, en_US)';
COMMENT ON COLUMN hdh_wa_templates.category IS 'Категория Meta: UTILITY, MARKETING, AUTHENTICATION';
COMMENT ON COLUMN hdh_wa_templates.status IS 'Состояние утверждения Meta: APPROVED и другие. Отправляется только APPROVED';
COMMENT ON COLUMN hdh_wa_templates.body IS 'Текст тела шаблона с переменными {{1}}';
COMMENT ON COLUMN hdh_wa_templates.variables IS 'Число переменных тела';
COMMENT ON COLUMN hdh_wa_templates.synced_on IS 'Последняя синхронизация с Meta';
COMMENT ON COLUMN hdh_wa_templates.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdh_wa_templates.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdh_wa_templates.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdh_wa_templates.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdh_wa_templates_u1 ON hdh_wa_templates IS 'Шаблон номера: одно название на язык';
COMMENT ON CONSTRAINT hdh_wa_templates_c1 ON hdh_wa_templates IS 'Название по правилам Meta: строчные латинские буквы, цифры, _';
COMMENT ON CONSTRAINT hdh_wa_templates_c2 ON hdh_wa_templates IS 'Код языка Meta';
COMMENT ON CONSTRAINT hdh_wa_templates_c3 ON hdh_wa_templates IS 'Категория и состояние не пустые и короткие';
COMMENT ON CONSTRAINT hdh_wa_templates_c4 ON hdh_wa_templates IS 'Тело шаблона не длиннее 2048 знаков';
COMMENT ON CONSTRAINT hdh_wa_templates_c5 ON hdh_wa_templates IS 'Не больше 20 переменных';

CREATE TRIGGER t_hdh_wa_templates_stamp
  BEFORE INSERT OR UPDATE ON hdh_wa_templates
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdh_wa_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdh_wa_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY hdh_wa_templates_internal_select ON hdh_wa_templates FOR SELECT TO hub_app USING (app.is_internal());
COMMENT ON POLICY hdh_wa_templates_internal_select ON hdh_wa_templates IS 'Шаблоны видят сотрудники и система';
CREATE POLICY hdh_wa_templates_system_write ON hdh_wa_templates FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
COMMENT ON POLICY hdh_wa_templates_system_write ON hdh_wa_templates IS 'Синхронизацию с Meta пишет только система';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdh_wa_templates TO hub_app;
