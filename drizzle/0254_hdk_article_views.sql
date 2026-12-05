-- Веха K8, часть 2а, поток А (ТЗ KB-53; план K8-2, решения 2, 3; решение 0259): просмотры статей по дням.
--
-- Строка на статью, язык, зону и день, запись увеличивает число. Пользователя, организации, адреса и сессии в строке
-- нет: KB-53 просит число, 14.3 требует минимума данных. Зоны: agent (рабочее место сотрудника), cabinet (кабинет
-- клиента), public (открытая справка), widget (виджет). Кто что может:
-- - пишет и удаляет система: код проверяет видимость статьи актором читателя и записывает просмотр системным актором,
--   как журнал поиска hdk_search_log (решение 0259, уточнение 5); строки старше 13 месяцев удаляет ночная очистка;
-- - читает сотрудник с уровнем 2 в пространстве статьи;
-- - клиент, посетитель и AI-сотрудник: политик нет, ни одной строки.

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_article_views (
  article_id  uuid        NOT NULL,
  locale      text        NOT NULL,
  zone        text        NOT NULL,
  day         date        NOT NULL,
  count       integer     NOT NULL DEFAULT 1,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_article_views_pk PRIMARY KEY (article_id, day, zone, locale),
  CONSTRAINT hdk_article_views_f1 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id) ON DELETE CASCADE,
  CONSTRAINT hdk_article_views_c1 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_article_views_c2 CHECK (zone IN ('agent', 'cabinet', 'public', 'widget')),
  CONSTRAINT hdk_article_views_c3 CHECK (count >= 1)
);

-- Очистка по сроку хранения.
CREATE INDEX hdk_article_views_i1 ON hdk_article_views (day);

COMMENT ON TABLE hdk_article_views IS 'Просмотры статей по дням (KB-53): статья, язык, зона, день и число. Без пользователя, организации и адреса. Пишет система, читает сотрудник с уровнем 2 в пространстве статьи; хранится 13 месяцев';
COMMENT ON COLUMN hdk_article_views.article_id IS 'Статья';
COMMENT ON COLUMN hdk_article_views.locale IS 'Язык показанной копии: ru, uz, en';
COMMENT ON COLUMN hdk_article_views.zone IS 'Где читали: agent (рабочее место сотрудника), cabinet (кабинет клиента), public (открытая справка), widget (виджет)';
COMMENT ON COLUMN hdk_article_views.day IS 'День просмотра по UTC';
COMMENT ON COLUMN hdk_article_views.count IS 'Сколько просмотров за день. Повтор с одного адреса на открытой справке за 30 минут не считается';
COMMENT ON COLUMN hdk_article_views.created_by IS 'Кто создал строку. У системы пусто. Заполняет база';
COMMENT ON COLUMN hdk_article_views.created_on IS 'Когда записан первый просмотр дня. Заполняет база';
COMMENT ON COLUMN hdk_article_views.modified_by IS 'Кто изменил строку последним. У системы пусто. Заполняет база';
COMMENT ON COLUMN hdk_article_views.modified_on IS 'Когда записан последний просмотр дня. Заполняет база';
COMMENT ON CONSTRAINT hdk_article_views_c1 ON hdk_article_views IS 'Язык портала';
COMMENT ON CONSTRAINT hdk_article_views_c2 ON hdk_article_views IS 'Зона просмотра';
COMMENT ON CONSTRAINT hdk_article_views_c3 ON hdk_article_views IS 'В строке хотя бы один просмотр';
COMMENT ON INDEX hdk_article_views_i1 IS 'Очистка по сроку хранения';

CREATE TRIGGER t_hdk_article_views_stamp
  BEFORE INSERT OR UPDATE ON hdk_article_views
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdk_article_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_article_views FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_article_views_system_all ON hdk_article_views FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdk_article_views_staff_select ON hdk_article_views FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND EXISTS (
    SELECT 1 FROM hdk_articles a WHERE a.article_id = hdk_article_views.article_id AND a.space_id = ANY ((SELECT app.kb_spaces(2))::uuid[])));
COMMENT ON POLICY hdk_article_views_system_all ON hdk_article_views IS 'Пишет просмотры система после проверки видимости статьи читателем, старые строки удаляет ночная очистка';
COMMENT ON POLICY hdk_article_views_staff_select ON hdk_article_views IS 'Читает сотрудник с уровнем 2 в пространстве статьи (план K8-2, решение 7)';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_article_views TO hub_app;
