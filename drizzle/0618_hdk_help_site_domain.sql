-- План HDK3, Д2 и Д3 (вариант В1, утверждён владельцем 25.12.2026): свой домен и оформление сайта базы. Заменяет решение
-- 0326 о единственном домене справки. Домен это поддомен компании в её учётной записи Cloudflare; запись CNAME создаёт
-- человек, ключа с правом менять DNS у портала нет.
--
-- Политики hdk_help_sites (миграция 0327) не меняются: домен задаёт и меняет управляющий базой (5), посетитель видит
-- строку только открытой базы. Соответствие "домен - база" читается из этой таблицы на каждый запрос.
SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_help_sites ADD COLUMN domain text;
ALTER TABLE hdk_help_sites ADD COLUMN domain_status text;
ALTER TABLE hdk_help_sites ADD COLUMN domain_checked_on timestamptz;
ALTER TABLE hdk_help_sites ADD COLUMN home_blocks text[] NOT NULL DEFAULT '{sections,popular,releases,ask}';
ALTER TABLE hdk_help_sites ADD COLUMN footer_links jsonb NOT NULL DEFAULT '[]';
ALTER TABLE hdk_help_sites ADD CONSTRAINT hdk_help_sites_c3 CHECK (domain ~ '^[a-z0-9.-]{4,200}$' AND domain = lower(domain)) NOT VALID;
ALTER TABLE hdk_help_sites ADD CONSTRAINT hdk_help_sites_c4
  CHECK ((domain IS NULL) = (domain_status IS NULL) AND domain_status IN ('dns', 'certificate', 'active', 'error')) NOT VALID;
ALTER TABLE hdk_help_sites ADD CONSTRAINT hdk_help_sites_c5 CHECK (home_blocks <@ '{sections,popular,releases,ask}') NOT VALID;
ALTER TABLE hdk_help_sites ADD CONSTRAINT hdk_help_sites_c6 CHECK (jsonb_typeof(footer_links) = 'array' AND jsonb_array_length(footer_links) <= 6) NOT VALID;
CREATE UNIQUE INDEX hdk_help_sites_u3 ON hdk_help_sites (domain);

COMMENT ON COLUMN hdk_help_sites.domain IS 'Свой домен сайта базы (docs.smartup24.com); пусто: сайт открывается на адресе портала';
COMMENT ON COLUMN hdk_help_sites.domain_status IS 'Состояние домена: dns (ждёт запись), certificate (ждёт сертификат), active (работает, адреса портала перенаправляют на него), error (отвечает другой сервер)';
COMMENT ON COLUMN hdk_help_sites.domain_checked_on IS 'Когда домен проверяли последний раз';
COMMENT ON COLUMN hdk_help_sites.home_blocks IS 'Блоки главной по порядку показа: sections, popular, releases, ask';
COMMENT ON COLUMN hdk_help_sites.footer_links IS 'Ссылки подвала сайта: [{label, url}], до 6';
COMMENT ON CONSTRAINT hdk_help_sites_c3 ON hdk_help_sites IS 'Домен строчными латинскими буквами';
COMMENT ON CONSTRAINT hdk_help_sites_c4 ON hdk_help_sites IS 'Состояние есть только у домена, из списка';
COMMENT ON CONSTRAINT hdk_help_sites_c5 ON hdk_help_sites IS 'Блоки главной из списка';
COMMENT ON CONSTRAINT hdk_help_sites_c6 ON hdk_help_sites IS 'Ссылок подвала не больше шести';
COMMENT ON INDEX hdk_help_sites_u3 IS 'Один домен, одна база';
