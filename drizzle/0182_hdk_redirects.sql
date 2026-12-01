-- Веха K3 "Чтение", поток А, задача А2 (ТЗ KB-42, 18.8 kb_redirects, K-T3, K-I14; решения 2 и 3 плана K3; решение 0230).
--
-- Статья и раздел справки ищутся по номеру, slug в адресе только сверяется: смена заголовка и перенос статьи строк
-- перенаправления не требуют. hdk_redirects держит то, что по номеру не найти: прежний адрес раздела после смены его
-- названия (пишет триггер ниже), произвольные старые пути под /kb/ (наполнит K8). Замена архивной статьи читается из
-- hdk_articles.replaced_by_id, строки для неё нет.
--
-- Пути хранятся без языка: /kb/... Язык подставляет код из адреса запроса. Цель строки: статья (to_article_id) или
-- внутренний путь справки (to_path). Ограничение to_path закрывает открытое перенаправление: путь начинается с /kb,
-- каждый отрезок начинается с буквы или цифры, схемы, двойной черты, обратной черты, точек-отрезков и строки запроса в
-- нём быть не может. Строку читает только система; цель читает актор запросившего (код api): цель ему не видна, значит
-- "не найдено" без заголовка.

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_redirects (
  redirect_id   uuid        NOT NULL DEFAULT uuidv7(),
  to_article_id uuid,
  from_path     text        NOT NULL,
  to_path       text,
  hits          bigint      NOT NULL DEFAULT 0,
  created_by    text,
  created_on    timestamptz NOT NULL DEFAULT now(),
  modified_by   text,
  modified_on   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_redirects_pk PRIMARY KEY (redirect_id),
  CONSTRAINT hdk_redirects_f1 FOREIGN KEY (to_article_id) REFERENCES hdk_articles (article_id) ON DELETE CASCADE,
  CONSTRAINT hdk_redirects_u1 UNIQUE (from_path),
  CONSTRAINT hdk_redirects_c1 CHECK ((to_article_id IS NULL) <> (to_path IS NULL)),
  CONSTRAINT hdk_redirects_c2 CHECK (char_length(from_path) <= 300 AND from_path ~ '^/kb(/[a-z0-9][a-z0-9._-]*)+$'),
  CONSTRAINT hdk_redirects_c3 CHECK (to_path IS NULL OR (char_length(to_path) <= 300 AND to_path ~ '^/kb(/[a-z0-9][a-z0-9._-]*)*$')),
  CONSTRAINT hdk_redirects_c4 CHECK (to_path IS NULL OR to_path <> from_path),
  CONSTRAINT hdk_redirects_c5 CHECK (hits >= 0)
);

CREATE INDEX hdk_redirects_i1 ON hdk_redirects (to_article_id);

COMMENT ON TABLE hdk_redirects IS 'Прежние адреса справки, которые не найти по номеру статьи или раздела (KB-42): прежний адрес раздела после смены названия, старые пути под /kb/. Читает и пишет только система; цель читает актор запросившего';
COMMENT ON COLUMN hdk_redirects.redirect_id IS 'Идентификатор строки';
COMMENT ON COLUMN hdk_redirects.to_article_id IS 'Цель: статья. Действующий адрес строит код из копии, видимой запросившему. Пусто, если цель это путь';
COMMENT ON COLUMN hdk_redirects.from_path IS 'Прежний путь без языка, начинается с /kb/ (например /kb/s/12-sklad)';
COMMENT ON COLUMN hdk_redirects.to_path IS 'Цель: внутренний путь справки без языка (/kb, /kb/s/12, /kb/a/7). Пусто, если цель это статья';
COMMENT ON COLUMN hdk_redirects.hits IS 'Сколько раз по строке перенаправили. Пишет система';
COMMENT ON COLUMN hdk_redirects.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_redirects.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_redirects.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_redirects.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_redirects_f1 ON hdk_redirects IS 'Статья-цель: строка уходит вместе со статьёй';
COMMENT ON CONSTRAINT hdk_redirects_u1 ON hdk_redirects IS 'У прежнего пути одна цель; индекс поиска строки по пути';
COMMENT ON CONSTRAINT hdk_redirects_c1 ON hdk_redirects IS 'Цель ровно одна: статья или путь';
COMMENT ON CONSTRAINT hdk_redirects_c2 ON hdk_redirects IS 'Прежний путь: под /kb/, до 300 знаков, отрезки из строчной латиницы, цифр, точки, подчёркивания и дефиса, отрезок начинается с буквы или цифры';
COMMENT ON CONSTRAINT hdk_redirects_c3 ON hdk_redirects IS 'Путь-цель только внутри справки: /kb и отрезки тем же правилом. Схема, другой узел, строка запроса и выход из /kb невозможны (открытое перенаправление закрыто)';
COMMENT ON CONSTRAINT hdk_redirects_c4 ON hdk_redirects IS 'Путь не ведёт сам на себя';
COMMENT ON CONSTRAINT hdk_redirects_c5 ON hdk_redirects IS 'Счётчик не отрицательный';
COMMENT ON INDEX hdk_redirects_i1 IS 'Внешний ключ статьи-цели';

CREATE TRIGGER t_hdk_redirects_stamp
  BEFORE INSERT OR UPDATE ON hdk_redirects
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdk_redirects ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_redirects FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_redirects_system_select ON hdk_redirects FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_redirects_system_insert ON hdk_redirects FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdk_redirects_system_update ON hdk_redirects FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdk_redirects_owner_select ON hdk_redirects FOR SELECT TO hub_owner USING (true);
CREATE POLICY hdk_redirects_owner_insert ON hdk_redirects FOR INSERT TO hub_owner WITH CHECK (true);
CREATE POLICY hdk_redirects_owner_delete ON hdk_redirects FOR DELETE TO hub_owner USING (true);
COMMENT ON POLICY hdk_redirects_system_select ON hdk_redirects IS 'Строку перенаправления читает только система: посетитель, клиент, сотрудник и агент не видят ни одной';
COMMENT ON POLICY hdk_redirects_system_insert ON hdk_redirects IS 'Строку добавляет только система (перенос старых адресов, K8)';
COMMENT ON POLICY hdk_redirects_system_update ON hdk_redirects IS 'Система увеличивает счётчик; право на колонку только у hits, цель строки приложение не меняет';
COMMENT ON POLICY hdk_redirects_owner_select ON hdk_redirects IS 'Владелец находит строку в триггере адреса раздела (SECURITY DEFINER)';
COMMENT ON POLICY hdk_redirects_owner_insert ON hdk_redirects IS 'Прежний адрес раздела пишет триггер от владельца';
COMMENT ON POLICY hdk_redirects_owner_delete ON hdk_redirects IS 'Триггер снимает строку адреса, который снова стал действующим';
GRANT SELECT, INSERT ON hdk_redirects TO hub_app;
GRANT UPDATE (hits) ON hdk_redirects TO hub_app;

-- ---------------------------------------------------------------------------
-- Прежний адрес раздела при смене slug
-- ---------------------------------------------------------------------------
-- Название раздела правит управляющий пространством (уровень 5), строк hdk_redirects он не видит и не пишет: функция
-- работает с правами владельца. Наружу она ничего не отвечает. Цель строки это раздел по номеру (/kb/s/12):
-- действующий slug подставляется при чтении, поэтому второе переименование не даёт цепочки. Адрес, который снова стал
-- действующим, из таблицы снимается: иначе он вёл бы сам на себя. Прежний slug не по правилу пути (старые данные)
-- строки не получает: смена названия из-за этого не падает.
CREATE FUNCTION app.hdk_section_translations_redirect() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  section_number bigint;
  old_path text;
BEGIN
  SELECT s.number INTO section_number FROM public.hdk_sections s WHERE s.section_id = NEW.section_id;
  IF section_number IS NULL THEN
    RETURN NULL;
  END IF;
  DELETE FROM public.hdk_redirects r WHERE r.from_path = '/kb/s/' || section_number || '-' || NEW.slug;
  old_path := '/kb/s/' || section_number || '-' || OLD.slug;
  IF OLD.slug <> '' AND char_length(old_path) <= 300 AND old_path ~ '^/kb(/[a-z0-9][a-z0-9._-]*)+$' THEN
    INSERT INTO public.hdk_redirects (from_path, to_path) VALUES (old_path, '/kb/s/' || section_number)
    ON CONFLICT (from_path) DO NOTHING;
  END IF;
  RETURN NULL;
END
$$;
COMMENT ON FUNCTION app.hdk_section_translations_redirect() IS 'Триггер: при смене адреса (slug) раздела пишет прежний адрес в hdk_redirects с целью "раздел по номеру" и снимает строку адреса, который снова стал действующим (KB-42)';

CREATE TRIGGER t_hdk_section_translations_redirect
  AFTER UPDATE OF slug ON hdk_section_translations
  FOR EACH ROW WHEN (OLD.slug IS DISTINCT FROM NEW.slug)
  EXECUTE FUNCTION app.hdk_section_translations_redirect();
