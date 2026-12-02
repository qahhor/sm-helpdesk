-- Отметки ночного обхода ссылок (веха K5, проход исправлений; решение 0244, находки B-I3 и B-M10). Ночной обход
-- kb.links берёт опубликованные копии, дольше всего не обходившиеся, первыми. Раньше "дольше всего" считалось по
-- итогам ссылок hdk_link_checks, а у копии без ссылок итогов нет: такие копии всегда стояли в начале выборки, и при
-- 2000 и больше копий без ссылок обход не доходил ни до одной копии со ссылками. Строка здесь это время последнего
-- обхода версии, которое пишется и при нуле ссылок, и при сбое копии.
--
-- Кто что может:
-- - читает, пишет и меняет только система (задача kb.links); удаления нет, строка уходит каскадом с версией;
-- - сотрудник, клиент, посетитель и AI-сотрудник: политик нет, ни одной строки.
--
-- Здесь же комментарии к внешним ключам hdk_link_checks, которых не было в 0234 (находка B-M10).

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_link_sweeps (
  version_id  uuid        NOT NULL,
  swept_on    timestamptz NOT NULL DEFAULT now(),
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_link_sweeps_pk PRIMARY KEY (version_id),
  CONSTRAINT hdk_link_sweeps_f1 FOREIGN KEY (version_id) REFERENCES hdk_article_versions (version_id) ON DELETE CASCADE
);

COMMENT ON TABLE hdk_link_sweeps IS 'Когда ночной обход ссылок последний раз проходил опубликованную версию, в том числе без ссылок и со сбоем: обход берёт дольше всего не обходившиеся первыми. Только система';
COMMENT ON COLUMN hdk_link_sweeps.version_id IS 'Опубликованная версия статьи. Удаление версии удаляет строку';
COMMENT ON COLUMN hdk_link_sweeps.swept_on IS 'Когда ночной обход последний раз прошёл версию';
COMMENT ON COLUMN hdk_link_sweeps.created_by IS 'Кто создал строку. У системы пусто. Заполняет база';
COMMENT ON COLUMN hdk_link_sweeps.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_link_sweeps.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_link_sweeps.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_link_sweeps_f1 ON hdk_link_sweeps IS 'Версия статьи; строка удаляется вместе с версией. Первичный ключ покрывает и внешний ключ';

CREATE TRIGGER t_hdk_link_sweeps_stamp
  BEFORE INSERT OR UPDATE ON hdk_link_sweeps
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdk_link_sweeps ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_link_sweeps FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_link_sweeps_system_all ON hdk_link_sweeps FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
COMMENT ON POLICY hdk_link_sweeps_system_all ON hdk_link_sweeps IS 'Ночной обход ссылок отмечает пройденные версии';
GRANT SELECT, INSERT, UPDATE ON hdk_link_sweeps TO hub_app;

COMMENT ON CONSTRAINT hdk_link_checks_f1 ON hdk_link_checks IS 'Статья ссылки; строки удаляются вместе со статьёй';
COMMENT ON CONSTRAINT hdk_link_checks_f2 ON hdk_link_checks IS 'Проверенная версия статьи; строки удаляются вместе с версией';
