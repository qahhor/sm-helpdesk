-- Категории и теги статей (веха K0, задача 4; ТЗ KB-16, 18.8 строка 4389; решения 0188 и 0192). Таблицы с префиксом
-- модуля hdk (решение 0188, пункт 8): в ТЗ kb_tags и kb_article_tags. Категория статьи это модуль Smartup
-- (hdk_articles.module_id, раздел модуля hdk_sections.module_id); здесь только теги.
--
-- Кто что видит (ТЗ: "Теги опубликованных статей видны по правилу статьи"):
-- - сотрудник видит тег без статей и тег, у которого есть статья, видимая ему по уровню в пространстве (уровень 1);
--   тег, который стоит только у статей закрытых ему пространств, ему не виден (app.kb_tag_visible);
-- - клиент и посетитель видят тег, только если он есть в tag_ids видимой им строки копии опубликованного
--   hdk_published (клиент public и clients, посетитель public): политика читает копию под тем же актором;
-- - связи статьи с тегом видят только сотрудники по уровню и система.
-- Тег создаёт автор (уровень 2 хотя бы в одном пространстве), переименовывает и удаляет управляющий (уровень 5 хотя
-- бы в одном пространстве; администратор портала всегда 5). Связь ставит и снимает автор статьи (уровень 2 в её
-- пространстве). Теги копии для читателей ставит публикация и правка тегов публикующим (уровень 4), см. решение 0192.

-- ---------------------------------------------------------------------------
-- hdk_tags: теги, название на языках
-- ---------------------------------------------------------------------------
CREATE TABLE hdk_tags (
  tag_id      uuid        NOT NULL DEFAULT uuidv7(),
  name        jsonb       NOT NULL,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_tags_pk PRIMARY KEY (tag_id),
  -- Русское название обязательно; узбекское и английское необязательны; других ключей нет. Проверка "name ? 'ru'"
  -- нужна: без ключа остальные условия дают пусто, а пустой итог CHECK пропускает.
  CONSTRAINT hdk_tags_c1 CHECK (jsonb_typeof(name) = 'object' AND name - 'ru' - 'uz' - 'en' = '{}'::jsonb
                                AND name ? 'ru' AND jsonb_typeof(name -> 'ru') = 'string' AND char_length(name ->> 'ru') BETWEEN 1 AND 60 AND name ->> 'ru' = btrim(name ->> 'ru')),
  CONSTRAINT hdk_tags_c2 CHECK ((NOT name ? 'uz' OR (jsonb_typeof(name -> 'uz') = 'string' AND char_length(name ->> 'uz') BETWEEN 1 AND 60 AND name ->> 'uz' = btrim(name ->> 'uz')))
                                AND (NOT name ? 'en' OR (jsonb_typeof(name -> 'en') = 'string' AND char_length(name ->> 'en') BETWEEN 1 AND 60 AND name ->> 'en' = btrim(name ->> 'en'))))
);

-- Два тега с одним русским названием без учёта регистра не нужны: это один тег.
CREATE UNIQUE INDEX hdk_tags_u1 ON hdk_tags (lower(name ->> 'ru'));

COMMENT ON TABLE hdk_tags IS 'Теги статей базы знаний (KB-16). Клиенту и посетителю виден только тег видимой им опубликованной статьи, сотруднику по уровню';
COMMENT ON COLUMN hdk_tags.tag_id IS 'Идентификатор тега';
COMMENT ON COLUMN hdk_tags.name IS 'Название тега по языкам: { ru, uz?, en? }, до 60 знаков, ru обязательно. Данные, а не строка интерфейса';
COMMENT ON COLUMN hdk_tags.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_tags.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_tags.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_tags.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_tags_c1 ON hdk_tags IS 'Название объектом только с ключами ru, uz, en; русское обязательно, 1-60 знаков без пробелов по краям';
COMMENT ON CONSTRAINT hdk_tags_c2 ON hdk_tags IS 'Узбекское и английское название, если есть: строка 1-60 знаков без пробелов по краям';
COMMENT ON INDEX hdk_tags_u1 IS 'Русское название тега уникально без учёта регистра';

CREATE TRIGGER t_hdk_tags_stamp
  BEFORE INSERT OR UPDATE ON hdk_tags
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- ---------------------------------------------------------------------------
-- hdk_article_tags: какие теги у статьи
-- ---------------------------------------------------------------------------
CREATE TABLE hdk_article_tags (
  article_id  uuid        NOT NULL,
  tag_id      uuid        NOT NULL,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  -- Пара уникальна; индекс первичного ключа покрывает внешний ключ статьи.
  CONSTRAINT hdk_article_tags_pk PRIMARY KEY (article_id, tag_id),
  CONSTRAINT hdk_article_tags_f1 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id) ON DELETE CASCADE,
  CONSTRAINT hdk_article_tags_f2 FOREIGN KEY (tag_id) REFERENCES hdk_tags (tag_id) ON DELETE CASCADE
);

CREATE INDEX hdk_article_tags_i1 ON hdk_article_tags (tag_id);

COMMENT ON TABLE hdk_article_tags IS 'Теги статьи (KB-16). Видят сотрудники по уровню в пространстве статьи и система; клиенту закрыто, ему теги идут через tag_ids копии';
COMMENT ON COLUMN hdk_article_tags.article_id IS 'Статья';
COMMENT ON COLUMN hdk_article_tags.tag_id IS 'Тег. Удаление тега снимает его со всех статей';
COMMENT ON COLUMN hdk_article_tags.created_by IS 'Кто поставил тег. Заполняет база';
COMMENT ON COLUMN hdk_article_tags.created_on IS 'Когда поставлен тег. Заполняет база';
COMMENT ON COLUMN hdk_article_tags.modified_by IS 'Кто изменил строку последним. Заполняет база; строка не меняется';
COMMENT ON COLUMN hdk_article_tags.modified_on IS 'Когда строка изменена последний раз. Заполняет база; строка не меняется';
COMMENT ON INDEX hdk_article_tags_i1 IS 'Статьи тега: фильтр списка и внешний ключ тега';

CREATE TRIGGER t_hdk_article_tags_stamp
  BEFORE INSERT OR UPDATE ON hdk_article_tags
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- ---------------------------------------------------------------------------
-- hdk_published.tag_ids: теги копии для читателей
-- ---------------------------------------------------------------------------
-- Постоянное значение по умолчанию: колонка добавляется без перезаписи таблицы, триггеры не вызываются. До вехи тегов
-- не было, у всех копий пусто.
ALTER TABLE hdk_published ADD COLUMN tag_ids uuid[] NOT NULL DEFAULT '{}';
CREATE INDEX hdk_published_i3 ON hdk_published USING gin (tag_ids);
COMMENT ON COLUMN hdk_published.tag_ids IS 'Теги статьи для читателей: ставит публикация и правка тегов публикующим. Клиент и посетитель видят тег, только если он здесь (миграция 0146)';
COMMENT ON INDEX hdk_published_i3 IS 'Поиск копий по тегу: политика чтения тегов клиентом и посетителем';

-- ---------------------------------------------------------------------------
-- Видимость тега сотруднику
-- ---------------------------------------------------------------------------
-- Связи читаются все, а не видимые актору: иначе тег, стоящий только у статей закрытого пространства, выглядел бы
-- тегом без статей и был бы виден. Функция с правами владельца (политики *_owner_select).
CREATE FUNCTION app.kb_tag_visible(tag uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE app.actor_type()
    WHEN 'system' THEN true
    WHEN 'staff' THEN cardinality(app.kb_spaces(1)) > 0
      AND (NOT EXISTS (SELECT 1 FROM public.hdk_article_tags x WHERE x.tag_id = tag)
           OR EXISTS (SELECT 1 FROM public.hdk_article_tags x JOIN public.hdk_articles a ON a.article_id = x.article_id
                       WHERE x.tag_id = tag AND app.kb_level(a.space_id) >= 1))
    ELSE false
  END
$$;
COMMENT ON FUNCTION app.kb_tag_visible(uuid) IS 'Виден ли тег сотруднику или системе: система все; сотрудник с уровнем 1 хотя бы в одном пространстве видит тег без статей и тег статьи видимого ему пространства. Клиенту и посетителю ложь (у них своя политика)';

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
ALTER TABLE hdk_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_tags FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_tags_staff_select ON hdk_tags FOR SELECT TO hub_app
  USING (app.actor_type() IN ('staff', 'system') AND app.kb_tag_visible(tag_id));
-- Подзапрос читает копию под тем же актором: её политики оставляют клиенту public и clients, посетителю только public.
CREATE POLICY hdk_tags_reader_select ON hdk_tags FOR SELECT TO hub_app
  USING (app.actor_type() IN ('client', 'public') AND EXISTS (SELECT 1 FROM hdk_published p WHERE p.tag_ids @> ARRAY[hdk_tags.tag_id]));
CREATE POLICY hdk_tags_writer_insert ON hdk_tags FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(2))) > 0));
CREATE POLICY hdk_tags_manager_update ON hdk_tags FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(5))) > 0 AND app.kb_tag_visible(tag_id))
  WITH CHECK (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(5))) > 0);
CREATE POLICY hdk_tags_manager_delete ON hdk_tags FOR DELETE TO hub_app
  USING (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(5))) > 0 AND app.kb_tag_visible(tag_id));
COMMENT ON POLICY hdk_tags_staff_select ON hdk_tags IS 'Сотрудник видит тег без статей и тег статьи видимого ему пространства (app.kb_tag_visible); система все';
COMMENT ON POLICY hdk_tags_reader_select ON hdk_tags IS 'Клиент и посетитель видят тег, только если он в tag_ids видимой им копии опубликованного (ТЗ 18.8: по правилу статьи)';
COMMENT ON POLICY hdk_tags_writer_insert ON hdk_tags IS 'Тег создаёт автор (уровень 2 хотя бы в одном пространстве) и система';
COMMENT ON POLICY hdk_tags_manager_update ON hdk_tags IS 'Название меняет управляющий (уровень 5 хотя бы в одном пространстве) у видимого ему тега';
COMMENT ON POLICY hdk_tags_manager_delete ON hdk_tags IS 'Видимый тег удаляет управляющий (уровень 5 хотя бы в одном пространстве); связи уходят каскадом';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_tags TO hub_app;

ALTER TABLE hdk_article_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_article_tags FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_article_tags_staff_select ON hdk_article_tags FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND EXISTS (SELECT 1 FROM hdk_articles a WHERE a.article_id = hdk_article_tags.article_id));
CREATE POLICY hdk_article_tags_system_select ON hdk_article_tags FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_article_tags_writer_insert ON hdk_article_tags FOR INSERT TO hub_app
  WITH CHECK (app.kb_article_at(article_id, 2) AND EXISTS (SELECT 1 FROM hdk_tags t WHERE t.tag_id = hdk_article_tags.tag_id));
CREATE POLICY hdk_article_tags_writer_delete ON hdk_article_tags FOR DELETE TO hub_app USING (app.kb_article_at(article_id, 2));
CREATE POLICY hdk_article_tags_owner_select ON hdk_article_tags FOR SELECT TO hub_owner USING (true);
COMMENT ON POLICY hdk_article_tags_staff_select ON hdk_article_tags IS 'Связи видит сотрудник, которому видна статья (уровень 1 в её пространстве)';
COMMENT ON POLICY hdk_article_tags_system_select ON hdk_article_tags IS 'Система читает все связи';
COMMENT ON POLICY hdk_article_tags_writer_insert ON hdk_article_tags IS 'Тег статье ставит автор (уровень 2 в пространстве статьи) и система, только видимый ему тег';
COMMENT ON POLICY hdk_article_tags_writer_delete ON hdk_article_tags IS 'Тег со статьи снимает автор (уровень 2 в пространстве статьи) и система';
COMMENT ON POLICY hdk_article_tags_owner_select ON hdk_article_tags IS 'Владелец читает связи в функции SECURITY DEFINER app.kb_tag_visible';
GRANT SELECT, INSERT, DELETE ON hdk_article_tags TO hub_app;
