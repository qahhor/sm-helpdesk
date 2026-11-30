-- Медиатека (веха K1, задача 4; ТЗ KB-41, KB-59, 18.8 строки 4385-4386 "Файл отдаётся по правилу audience. Запись:
-- уровень 2"; решение 0204). Таблицы с префиксом модуля hdk (решение 0188, пункт 8): в ТЗ kb_media, kb_media_usages.
--
-- Изображение хранится один раз и используется во многих статьях. Строка медиатеки принадлежит пространству загрузки,
-- а не статье. Узел image документа ссылается на неё атрибутом fileId (имя атрибута прежнее: документы этапа 1 не
-- меняются). Каждая строка hdk_article_files переносится сюда с тем же идентификатором, ключом хранилища, хешем и итогом
-- антивируса; пространство берётся у статьи. Таблица hdk_article_files и её политики остаются как есть, код после K1
-- её не читает и не пишет (решение 4 плана K1).
--
-- Кто что может:
-- - читает сотрудник с уровнем 1 в пространстве загрузки или с видимой ему статьёй, где изображение использовано
--   (app.kb_media_visible); система все;
-- - загружает автор (уровень 2) пространства загрузки, всегда на проверку антивирусом, до 5 МБ (KB-59; перенесённые
--   строки этапа 1 до 10 МБ остаются);
-- - описание на трёх языках и версию Smartup снимка правит автор (уровень 2) пространства загрузки; остальные колонки
--   (итог проверки, ключ, размеры, аудитория) пишет система или сама база;
-- - удаляет изображение без использований управляющий (уровень 5) или загрузивший автор; система (уборка);
-- - клиент, посетитель и AI-сотрудник: политик нет. Клиенту файл отдаёт обработчик, если идентификатор есть в file_ids
--   видимой ему копии hdk_published (решение 16 плана M5, без изменений).
-- Использования пишет только база: триггер на hdk_article_versions по узлам image документа, по строке на изображение и
-- версию статьи (всех состояний: прежняя версия держит изображение для истории и отката). Аудиторию изображения
-- (самую широкую среди опубликованных копий) пересчитывает триггер hdk_published.
--
-- Перенос читает hdk_article_files под FORCE ROW LEVEL SECURITY: у владельца базы на ней нет политики чтения. Политика
-- чтения для hub_owner создаётся внутри транзакции миграции и удаляется в ней же, как в 0141 (снаружи её не видно,
-- FORCE не снимается, набор политик после миграции прежний). Так же временная политика чтения версий статьи: на
-- новой базе 0150 выполняется раньше 0160, где появляется hdk_article_versions_owner_select.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Проверки значений
-- ---------------------------------------------------------------------------
CREATE FUNCTION app.kb_media_alt_valid(alt jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS
$$
  SELECT jsonb_typeof(alt) = 'object'
     AND NOT EXISTS (SELECT 1 FROM jsonb_each(alt) e
                      WHERE e.key NOT IN ('ru', 'uz', 'en') OR jsonb_typeof(e.value) <> 'string'
                         OR char_length(e.value #>> '{}') NOT BETWEEN 1 AND 300 OR e.value #>> '{}' <> btrim(e.value #>> '{}'))
$$;
COMMENT ON FUNCTION app.kb_media_alt_valid(jsonb) IS 'Описание изображения: объект с ключами ru, uz, en, значения 1-300 знаков без пробелов по краям';

-- Идентификаторы изображений (узлы image, attrs.fileId) документа без повторов; неверный идентификатор не считается
-- (документ проверяет схема Zod, функция не бросает ошибку на чужом тексте).
CREATE FUNCTION app.kb_doc_file_ids(doc jsonb) RETURNS uuid[] LANGUAGE sql IMMUTABLE AS
$$
  SELECT coalesce(array_agg(DISTINCT lower(x #>> '{}')::uuid), '{}')
    FROM jsonb_path_query(doc, '$.** ? (@.type == "image").attrs.fileId') AS x
   WHERE jsonb_typeof(x) = 'string' AND x #>> '{}' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
$$;
COMMENT ON FUNCTION app.kb_doc_file_ids(jsonb) IS 'Идентификаторы изображений медиатеки (узлы image, attrs.fileId) документа без повторов';

-- ---------------------------------------------------------------------------
-- hdk_media: изображения
-- ---------------------------------------------------------------------------
CREATE TABLE hdk_media (
  media_id        uuid        NOT NULL DEFAULT uuidv7(),
  space_id        uuid        NOT NULL,
  storage_key     text        NOT NULL,
  file_name       text        NOT NULL,
  mime            text        NOT NULL,
  size            integer     NOT NULL,
  sha256          text,
  width           integer,
  height          integer,
  alt             jsonb       NOT NULL DEFAULT '{}',
  product_version text,
  audience        text,
  scan_status     text        NOT NULL DEFAULT 'pending',
  created_by      text,
  created_on      timestamptz NOT NULL DEFAULT now(),
  modified_by     text,
  modified_on     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_media_pk PRIMARY KEY (media_id),
  CONSTRAINT hdk_media_f1 FOREIGN KEY (space_id) REFERENCES hdk_spaces (space_id),
  CONSTRAINT hdk_media_u1 UNIQUE (storage_key),
  CONSTRAINT hdk_media_c1 CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
  -- 10 МБ держат перенесённые изображения этапа 1; новые строки до 5 МБ (триггер вставки, KB-59).
  CONSTRAINT hdk_media_c2 CHECK (size BETWEEN 1 AND 10485760),
  CONSTRAINT hdk_media_c3 CHECK (scan_status IN ('pending', 'clean', 'infected', 'rejected')),
  CONSTRAINT hdk_media_c4 CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT hdk_media_c5 CHECK (char_length(file_name) BETWEEN 1 AND 255 AND char_length(storage_key) <= 300),
  CONSTRAINT hdk_media_c6 CHECK (app.kb_media_alt_valid(alt)),
  CONSTRAINT hdk_media_c7 CHECK (product_version IS NULL OR product_version ~ '^[0-9]{1,2}\.[0-9]{1,3}(\.[0-9]{1,4})?$'),
  CONSTRAINT hdk_media_c8 CHECK (audience IS NULL OR audience IN ('internal', 'clients', 'public')),
  CONSTRAINT hdk_media_c9 CHECK ((width IS NULL) = (height IS NULL) AND (width IS NULL OR (width BETWEEN 1 AND 100000 AND height BETWEEN 1 AND 100000)))
);

CREATE INDEX hdk_media_i1 ON hdk_media (space_id, created_on);
CREATE INDEX hdk_media_i2 ON hdk_media (created_on) WHERE scan_status = 'pending';
CREATE INDEX hdk_media_i3 ON hdk_media (sha256) WHERE scan_status = 'clean';

COMMENT ON TABLE hdk_media IS 'Медиатека (KB-41): изображение хранится один раз и используется во многих статьях. Только сотрудники и система; клиенту файл отдаёт обработчик по file_ids видимой копии hdk_published';
COMMENT ON COLUMN hdk_media.media_id IS 'Идентификатор изображения; его несёт узел image документа (attrs.fileId). У перенесённых строк этапа 1 прежний file_id';
COMMENT ON COLUMN hdk_media.space_id IS 'Пространство загрузки: по уровню в нём изображение видно (1), загружается и описывается (2). Не меняется';
COMMENT ON COLUMN hdk_media.storage_key IS 'Ключ в хранилище: quarantine/kb/<id> до проверки, files/kb/media/<id> после (у перенесённых строк files/kb/<статья>/<id>). Задаёт портал';
COMMENT ON COLUMN hdk_media.file_name IS 'Имя файла при загрузке';
COMMENT ON COLUMN hdk_media.mime IS 'Тип: image/png, image/jpeg, image/webp (проверяется по содержимому)';
COMMENT ON COLUMN hdk_media.size IS 'Размер в байтах: новые до 5 МБ, перенесённые этапа 1 до 10 МБ';
COMMENT ON COLUMN hdk_media.sha256 IS 'Хеш содержимого: повтор загрузки ищется только среди видимых загрузившему изображений. Пусто, пока файл не проверен';
COMMENT ON COLUMN hdk_media.width IS 'Ширина в точках по содержимому файла. Ставит проверка; пусто, пока файл не проверен';
COMMENT ON COLUMN hdk_media.height IS 'Высота в точках по содержимому файла. Ставит проверка';
COMMENT ON COLUMN hdk_media.alt IS 'Описание для незрячих по языкам { ru, uz, en }, до 300 знаков. Публикация подставляет описание языка копии';
COMMENT ON COLUMN hdk_media.product_version IS 'Версия Smartup, в которой сделан снимок: 5.12 или 5.12.3';
COMMENT ON COLUMN hdk_media.audience IS 'Самая широкая аудитория опубликованных копий с изображением; пусто, если копий нет. Пересчитывает база (триггер hdk_published)';
COMMENT ON COLUMN hdk_media.scan_status IS 'Проверка антивирусом: pending, clean, infected, rejected. Показывается и публикуется только clean';
COMMENT ON COLUMN hdk_media.created_by IS 'Кто загрузил изображение. Заполняет база; у перенесённых строк автор загрузки этапа 1';
COMMENT ON COLUMN hdk_media.created_on IS 'Когда загружено изображение. Заполняет база';
COMMENT ON COLUMN hdk_media.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_media.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_media_u1 ON hdk_media IS 'Один ключ хранилища на изображение';
COMMENT ON CONSTRAINT hdk_media_c1 ON hdk_media IS 'Только PNG, JPEG, WebP';
COMMENT ON CONSTRAINT hdk_media_c2 ON hdk_media IS 'Размер 1 байт - 10 МБ (перенесённые этапа 1); новые до 5 МБ держит триггер вставки';
COMMENT ON CONSTRAINT hdk_media_c3 ON hdk_media IS 'Итог проверки антивирусом';
COMMENT ON CONSTRAINT hdk_media_c4 ON hdk_media IS 'Хеш sha256 в нижнем регистре';
COMMENT ON CONSTRAINT hdk_media_c5 ON hdk_media IS 'Имя файла 1-255 знаков, ключ хранилища до 300';
COMMENT ON CONSTRAINT hdk_media_c6 ON hdk_media IS 'Описание по языкам ru, uz, en, каждое 1-300 знаков';
COMMENT ON CONSTRAINT hdk_media_c7 ON hdk_media IS 'Версия Smartup вида 5.12 или 5.12.3';
COMMENT ON CONSTRAINT hdk_media_c8 ON hdk_media IS 'Аудитория из трёх аудиторий статей или пусто';
COMMENT ON CONSTRAINT hdk_media_c9 ON hdk_media IS 'Ширина и высота заданы вместе, обе положительны';
COMMENT ON INDEX hdk_media_i1 IS 'Изображения пространства по времени загрузки: медиатека и внешний ключ пространства';
COMMENT ON INDEX hdk_media_i2 IS 'Зависшие проверки: обход раз в минуту';
COMMENT ON INDEX hdk_media_i3 IS 'Повтор загрузки по хешу среди проверенных изображений';

-- ---------------------------------------------------------------------------
-- hdk_media_usages: где изображение использовано
-- ---------------------------------------------------------------------------
CREATE TABLE hdk_media_usages (
  media_id    uuid        NOT NULL,
  version_id  uuid        NOT NULL,
  article_id  uuid        NOT NULL,
  locale      text        NOT NULL,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_media_usages_pk PRIMARY KEY (media_id, version_id),
  CONSTRAINT hdk_media_usages_f1 FOREIGN KEY (media_id) REFERENCES hdk_media (media_id),
  CONSTRAINT hdk_media_usages_f2 FOREIGN KEY (version_id, article_id, locale) REFERENCES hdk_article_versions (version_id, article_id, locale) ON DELETE CASCADE,
  CONSTRAINT hdk_media_usages_c1 CHECK (locale IN ('ru', 'uz', 'en'))
);

CREATE INDEX hdk_media_usages_i1 ON hdk_media_usages (version_id, article_id, locale);
CREATE INDEX hdk_media_usages_i2 ON hdk_media_usages (article_id);

COMMENT ON TABLE hdk_media_usages IS 'Использования изображения медиатеки в версиях статей (18.8, строка 4386). Пишет только база; видят сотрудники по видимой статье и система';
COMMENT ON COLUMN hdk_media_usages.media_id IS 'Изображение. Пока есть использование, изображение не удаляется (внешний ключ)';
COMMENT ON COLUMN hdk_media_usages.version_id IS 'Версия статьи с узлом image этого изображения, в любом состоянии';
COMMENT ON COLUMN hdk_media_usages.article_id IS 'Статья версии. Ставит база';
COMMENT ON COLUMN hdk_media_usages.locale IS 'Язык версии. Ставит база';
COMMENT ON COLUMN hdk_media_usages.created_by IS 'Кто сохранил версию с изображением. Заполняет база';
COMMENT ON COLUMN hdk_media_usages.created_on IS 'Когда изображение появилось в версии. Заполняет база';
COMMENT ON COLUMN hdk_media_usages.modified_by IS 'Кто изменил строку последним. Заполняет база; строка не меняется';
COMMENT ON COLUMN hdk_media_usages.modified_on IS 'Когда строка изменена последний раз. Заполняет база; строка не меняется';
COMMENT ON CONSTRAINT hdk_media_usages_c1 ON hdk_media_usages IS 'Язык из трёх языков портала';
COMMENT ON INDEX hdk_media_usages_i1 IS 'Использования версии статьи: замена при сохранении и внешний ключ версии';
COMMENT ON INDEX hdk_media_usages_i2 IS 'Использования статьи: видимость изображения через статью и число статей в медиатеке';

-- ---------------------------------------------------------------------------
-- Перенос hdk_article_files в одной транзакции со сверкой чисел
-- ---------------------------------------------------------------------------
CREATE POLICY hdk_article_files_owner_migrate ON hdk_article_files FOR SELECT TO hub_owner USING (true);
CREATE POLICY hdk_article_versions_owner_migrate ON hdk_article_versions FOR SELECT TO hub_owner USING (true);

-- Служебные колонки переносятся как есть: триггер отметок создаётся после переноса.
INSERT INTO hdk_media (media_id, space_id, storage_key, file_name, mime, size, sha256, scan_status, created_by, created_on, modified_by, modified_on)
SELECT f.file_id, a.space_id, f.storage_key, f.file_name, f.mime, f.size, f.sha256, f.scan_status, f.created_by, f.created_on, f.modified_by, f.modified_on
  FROM hdk_article_files f JOIN hdk_articles a ON a.article_id = f.article_id;

INSERT INTO hdk_media_usages (media_id, version_id, article_id, locale, created_by, created_on, modified_by, modified_on)
SELECT m.media_id, v.version_id, v.article_id, v.locale, v.created_by, v.created_on, v.created_by, v.created_on
  FROM hdk_article_versions v
 CROSS JOIN LATERAL unnest(app.kb_doc_file_ids(v.doc)) AS ids(id)
  JOIN hdk_media m ON m.media_id = ids.id;

DO $$
DECLARE
  files integer;
  media integer;
BEGIN
  SELECT count(*) INTO files FROM hdk_article_files;
  SELECT count(*) INTO media FROM hdk_media;
  IF files <> media THEN
    RAISE EXCEPTION 'Перенос медиатеки: строк hdk_article_files %, перенесено %', files, media;
  END IF;
END
$$;

DROP POLICY hdk_article_files_owner_migrate ON hdk_article_files;
DROP POLICY hdk_article_versions_owner_migrate ON hdk_article_versions;

CREATE TRIGGER t_hdk_media_stamp
  BEFORE INSERT OR UPDATE ON hdk_media
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
CREATE TRIGGER t_hdk_media_usages_stamp
  BEFORE INSERT OR UPDATE ON hdk_media_usages
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- ---------------------------------------------------------------------------
-- Функции
-- ---------------------------------------------------------------------------
-- Видно ли изображение: система все; сотрудник с уровнем 1 в пространстве загрузки или в пространстве статьи, где
-- изображение использовано. Не сотруднику и не системе ложь (долг B9).
CREATE FUNCTION app.kb_media_visible(media uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE app.actor_type()
    WHEN 'system' THEN true
    WHEN 'staff' THEN EXISTS (SELECT 1 FROM public.hdk_media m WHERE m.media_id = media AND app.kb_level(m.space_id) >= 1)
      OR EXISTS (SELECT 1 FROM public.hdk_media_usages u JOIN public.hdk_articles a ON a.article_id = u.article_id
                  WHERE u.media_id = media AND app.kb_level(a.space_id) >= 1)
    ELSE false
  END
$$;
COMMENT ON FUNCTION app.kb_media_visible(uuid) IS 'Видно ли изображение медиатеки: система все; сотрудник с уровнем 1 в пространстве загрузки или в пространстве статьи с изображением. Остальным ложь';

-- Новые строки до 5 МБ (KB-59): перенесённые строки этапа 1 до 10 МБ вставлены выше, до триггера.
CREATE FUNCTION app.hdk_media_insert_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.size > 5242880 THEN
    RAISE EXCEPTION 'Медиатека: изображение больше 5 МБ' USING ERRCODE = '23514';
  END IF;
  IF NEW.audience IS NOT NULL THEN
    RAISE EXCEPTION 'Медиатека: аудиторию изображения ставит база' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_media_insert_guard() IS 'Триггер: новое изображение до 5 МБ (KB-59), без аудитории (её пересчитывает база)';

CREATE TRIGGER t_hdk_media_insert_guard
  BEFORE INSERT ON hdk_media
  FOR EACH ROW EXECUTE FUNCTION app.hdk_media_insert_guard();

-- Колонки, которые сотрудник меняет сам. Остальные пишут система и функции базы; миграция 0154 расширяет перечень.
CREATE FUNCTION app.kb_media_staff_columns() RETURNS text[] LANGUAGE sql IMMUTABLE AS
$$ SELECT ARRAY['alt', 'product_version'] $$;
COMMENT ON FUNCTION app.kb_media_staff_columns() IS 'Колонки hdk_media, которые меняет сотрудник: описание и версия Smartup';

-- Идентификатор, пространство, тип и размер постоянны. Сотрудник (под ролью приложения) меняет только колонки
-- app.kb_media_staff_columns(); аудиторию меняет только функция базы (под владельцем).
CREATE FUNCTION app.hdk_media_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  fixed text[] := ARRAY['created_by', 'created_on', 'modified_by', 'modified_on'];
BEGIN
  IF NEW.media_id IS DISTINCT FROM OLD.media_id OR NEW.space_id IS DISTINCT FROM OLD.space_id
     OR NEW.mime IS DISTINCT FROM OLD.mime OR NEW.size IS DISTINCT FROM OLD.size OR NEW.file_name IS DISTINCT FROM OLD.file_name THEN
    RAISE EXCEPTION 'Медиатека: идентификатор, пространство, имя, тип и размер изображения не меняются' USING ERRCODE = '42501';
  END IF;
  IF current_user = 'hub_app' AND NEW.audience IS DISTINCT FROM OLD.audience THEN
    RAISE EXCEPTION 'Медиатека: аудиторию изображения ставит база' USING ERRCODE = '42501';
  END IF;
  IF current_user = 'hub_app' AND app.actor_type() <> 'system'
     AND (to_jsonb(NEW) - (fixed || app.kb_media_staff_columns())) IS DISTINCT FROM (to_jsonb(OLD) - (fixed || app.kb_media_staff_columns())) THEN
    RAISE EXCEPTION 'Медиатека: сотрудник меняет только описание и версию Smartup' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_media_guard() IS 'Триггер: идентификатор, пространство, имя, тип и размер постоянны; сотрудник меняет только описание и версию Smartup; аудиторию ставит база';

CREATE TRIGGER t_hdk_media_guard
  BEFORE UPDATE ON hdk_media
  FOR EACH ROW EXECUTE FUNCTION app.hdk_media_guard();

-- Изображение с использованием или в опубликованной копии не удаляется: сначала убрать его из статей.
CREATE FUNCTION app.hdk_media_delete_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
BEGIN
  IF EXISTS (SELECT 1 FROM public.hdk_media_usages u WHERE u.media_id = OLD.media_id)
     OR EXISTS (SELECT 1 FROM public.hdk_published p WHERE OLD.media_id = ANY (p.file_ids)) THEN
    RAISE EXCEPTION 'Медиатека: изображение используется в статьях' USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END
$$;
COMMENT ON FUNCTION app.hdk_media_delete_guard() IS 'Триггер: изображение с использованием в версии статьи или в опубликованной копии не удаляется';

CREATE TRIGGER t_hdk_media_delete_guard
  BEFORE DELETE ON hdk_media
  FOR EACH ROW EXECUTE FUNCTION app.hdk_media_delete_guard();

-- ---------------------------------------------------------------------------
-- Использования из документов версий статьи
-- ---------------------------------------------------------------------------
-- После записи версии статьи использования повторяют узлы image её документа. Сотрудник ставит в документ только
-- изображение, видимое ему по уровню 1 в пространстве загрузки, или уже использованное в этой статье (правка и откат
-- старой версии); система ставит любое существующее (машинный перевод копирует документ оригинала). Клиент,
-- посетитель и AI-сотрудник изображений не ставят. Неизвестный идентификатор от системы не считается: публикация
-- пропустит только проверенные изображения медиатеки. Функция с правами владельца: таблицу использований
-- приложение не пишет.
CREATE FUNCTION app.hdk_article_versions_media_usages() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  ids uuid[] := app.kb_doc_file_ids(NEW.doc);
  missing uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.doc IS NOT DISTINCT FROM OLD.doc THEN
    RETURN NEW;
  END IF;
  DELETE FROM public.hdk_media_usages u WHERE u.version_id = NEW.version_id AND NOT (u.media_id = ANY (ids));
  IF cardinality(ids) = 0 THEN
    RETURN NEW;
  END IF;
  IF app.actor_type() IN ('client', 'public', 'agent') THEN
    RAISE EXCEPTION 'Медиатека: изображение ставит в статью только сотрудник' USING ERRCODE = '42501';
  END IF;
  IF app.actor_type() = 'staff' THEN
    SELECT x INTO missing FROM unnest(ids) x
     WHERE NOT EXISTS (SELECT 1 FROM public.hdk_media_usages u WHERE u.media_id = x AND u.article_id = NEW.article_id)
       AND NOT EXISTS (SELECT 1 FROM public.hdk_media m WHERE m.media_id = x AND app.kb_level(m.space_id) >= 1)
     LIMIT 1;
    IF missing IS NOT NULL THEN
      RAISE EXCEPTION 'Медиатека: изображение % не найдено или не видно', missing USING ERRCODE = '42501';
    END IF;
  END IF;
  INSERT INTO public.hdk_media_usages (media_id, version_id, article_id, locale)
  SELECT m.media_id, NEW.version_id, NEW.article_id, NEW.locale FROM public.hdk_media m WHERE m.media_id = ANY (ids)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_article_versions_media_usages() IS 'Триггер: использования изображений медиатеки по узлам image версии статьи; сотрудник ставит только видимое ему изображение или уже использованное в статье';

CREATE TRIGGER t_hdk_article_versions_media_usages
  AFTER INSERT OR UPDATE OF doc ON hdk_article_versions
  FOR EACH ROW EXECUTE FUNCTION app.hdk_article_versions_media_usages();

-- ---------------------------------------------------------------------------
-- Аудитория изображения по опубликованным копиям
-- ---------------------------------------------------------------------------
-- После публикации, правки и снятия копии (архив) аудитория каждого изображения копии становится самой широкой среди
-- копий, где оно есть (18.8, строка 4385). Раздача клиенту от неё не зависит: файл отдаётся по file_ids видимой копии.
CREATE FUNCTION app.hdk_published_media_audience() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  ids uuid[] := '{}';
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    ids := ids || OLD.file_ids;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    ids := ids || NEW.file_ids;
  END IF;
  IF cardinality(ids) > 0 THEN
    UPDATE public.hdk_media m
       SET audience = (SELECT p.audience FROM public.hdk_published p WHERE m.media_id = ANY (p.file_ids)
                        ORDER BY app.audience_rank(p.audience) DESC LIMIT 1)
     WHERE m.media_id = ANY (ids);
  END IF;
  RETURN NULL;
END
$$;
COMMENT ON FUNCTION app.hdk_published_media_audience() IS 'Триггер: аудитория изображения медиатеки это самая широкая аудитория опубликованных копий с ним';

CREATE TRIGGER t_hdk_published_media_audience
  AFTER INSERT OR DELETE OR UPDATE OF file_ids, audience ON hdk_published
  FOR EACH ROW EXECUTE FUNCTION app.hdk_published_media_audience();

-- Аудитория перенесённых изображений по уже опубликованным копиям.
CREATE POLICY hdk_media_owner_select ON hdk_media FOR SELECT TO hub_owner USING (true);
CREATE POLICY hdk_media_owner_update ON hdk_media FOR UPDATE TO hub_owner USING (true) WITH CHECK (true);
UPDATE hdk_media m
   SET audience = (SELECT p.audience FROM hdk_published p WHERE m.media_id = ANY (p.file_ids) ORDER BY app.audience_rank(p.audience) DESC LIMIT 1)
 WHERE EXISTS (SELECT 1 FROM hdk_published p WHERE m.media_id = ANY (p.file_ids));

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
ALTER TABLE hdk_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_media FORCE ROW LEVEL SECURITY;
-- Уровень в пространстве загрузки проверяется по колонке строки: вставка с возвратом строки видит новую строку до
-- того, как её найдёт запрос функции видимости.
CREATE POLICY hdk_media_staff_select ON hdk_media FOR SELECT TO hub_app
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND (app.kb_level(space_id) >= 1 OR app.kb_media_visible(media_id))));
CREATE POLICY hdk_media_author_insert ON hdk_media FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) >= 2 AND scan_status = 'pending');
CREATE POLICY hdk_media_author_update ON hdk_media FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.kb_level(space_id) >= 2))
  WITH CHECK (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.kb_level(space_id) >= 2));
CREATE POLICY hdk_media_manager_delete ON hdk_media FOR DELETE TO hub_app
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND (app.kb_level(space_id) = 5 OR (app.kb_level(space_id) >= 2 AND created_by = app.user_id()))));
COMMENT ON POLICY hdk_media_staff_select ON hdk_media IS 'Изображение видит сотрудник с уровнем 1 в пространстве загрузки или в пространстве статьи с ним (app.kb_media_visible); система все';
COMMENT ON POLICY hdk_media_author_insert ON hdk_media IS 'Изображение загружает автор (уровень 2) пространства загрузки, всегда на проверку антивирусом';
COMMENT ON POLICY hdk_media_author_update ON hdk_media IS 'Описание и версию Smartup правит автор (уровень 2) пространства загрузки (остальные колонки закрыты триггером); итог проверки пишет система';
COMMENT ON POLICY hdk_media_manager_delete ON hdk_media IS 'Изображение без использований удаляет управляющий (уровень 5) пространства загрузки или загрузивший автор; система (уборка)';
COMMENT ON POLICY hdk_media_owner_select ON hdk_media IS 'Владелец читает изображения в функциях SECURITY DEFINER (видимость, аудитория)';
COMMENT ON POLICY hdk_media_owner_update ON hdk_media IS 'Владелец пересчитывает аудиторию изображения в триггере hdk_published';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_media TO hub_app;

ALTER TABLE hdk_media_usages ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_media_usages FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_media_usages_staff_select ON hdk_media_usages FOR SELECT TO hub_app
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND EXISTS (SELECT 1 FROM hdk_articles a WHERE a.article_id = hdk_media_usages.article_id)));
CREATE POLICY hdk_media_usages_owner_select ON hdk_media_usages FOR SELECT TO hub_owner USING (true);
CREATE POLICY hdk_media_usages_owner_insert ON hdk_media_usages FOR INSERT TO hub_owner WITH CHECK (true);
CREATE POLICY hdk_media_usages_owner_delete ON hdk_media_usages FOR DELETE TO hub_owner USING (true);
COMMENT ON POLICY hdk_media_usages_staff_select ON hdk_media_usages IS 'Использования видит сотрудник, которому видна статья (уровень 1 в её пространстве); система все';
COMMENT ON POLICY hdk_media_usages_owner_select ON hdk_media_usages IS 'Владелец читает использования в функциях SECURITY DEFINER';
COMMENT ON POLICY hdk_media_usages_owner_insert ON hdk_media_usages IS 'Использования пишет только триггер версий статьи (функция владельца)';
COMMENT ON POLICY hdk_media_usages_owner_delete ON hdk_media_usages IS 'Использования снимает только триггер версий статьи (функция владельца)';
GRANT SELECT ON hdk_media_usages TO hub_app;
