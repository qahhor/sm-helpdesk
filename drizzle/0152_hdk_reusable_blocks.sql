-- Повторно используемые блоки (веха K1, задача 6; ТЗ KB-27, KB-66, 18.8 строка 4387 "Только С. Блок нельзя вставить в
-- статью шире его audience", копия 4365 "с уже подставленными повторно используемыми блоками"; K-T3; решение 0206).
-- Таблицы с префиксом модуля hdk (решение 0188, пункт 8): в ТЗ kb_reusable_blocks.
--
-- Блок принадлежит пространству-владельцу, у него своя аудитория и свои версии по языкам (черновик, опубликованная,
-- прежние). В документе статьи блок это узел reusableBlock { id, blockId } без содержимого; читатели получают текст
-- блока только через hdk_published.doc, куда его подставляет публикация (статьи или блока). Клиенту, посетителю и
-- AI-сотруднику таблиц блоков не видно: политик для них нет.
--
-- Кто что может:
-- - читает сотрудник с уровнем 1 в пространстве-владельце и сотрудник, которому видна статья с этим блоком; система;
-- - создаёт блок, правит название, аудиторию и черновик автор (уровень 2) пространства-владельца;
-- - публикует версию и архивирует блок сотрудник с уровнем 4 в пространстве-владельце и в каждом пространстве, где блок
--   использован в действующей версии статьи ("правило самого открытого пространства", до K2 это уровень публикующего;
--   правило согласования пространства добавит K2);
-- - использования пишет только база: триггер на hdk_article_versions по узлам reusableBlock документа.
-- База не даёт вставить блок в статью шире его аудитории, расширить статью с более узким блоком и сузить блок, который
-- используется шире; документ блока не содержит другого блока.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- hdk_reusable_blocks: блоки
-- ---------------------------------------------------------------------------
CREATE TABLE hdk_reusable_blocks (
  block_id        uuid        NOT NULL DEFAULT uuidv7(),
  space_id        uuid        NOT NULL,
  name            text        NOT NULL,
  audience        text        NOT NULL,
  original_locale text        NOT NULL,
  status          text        NOT NULL DEFAULT 'active',
  created_by      text,
  created_on      timestamptz NOT NULL DEFAULT now(),
  modified_by     text,
  modified_on     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_reusable_blocks_pk PRIMARY KEY (block_id),
  CONSTRAINT hdk_reusable_blocks_f1 FOREIGN KEY (space_id) REFERENCES hdk_spaces (space_id),
  CONSTRAINT hdk_reusable_blocks_c1 CHECK (char_length(name) BETWEEN 1 AND 120 AND name = btrim(name)),
  CONSTRAINT hdk_reusable_blocks_c2 CHECK (audience IN ('internal', 'clients', 'public')),
  CONSTRAINT hdk_reusable_blocks_c3 CHECK (original_locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_reusable_blocks_c4 CHECK (status IN ('active', 'archived'))
);

CREATE INDEX hdk_reusable_blocks_i1 ON hdk_reusable_blocks (space_id, status);

COMMENT ON TABLE hdk_reusable_blocks IS 'Повторно используемые блоки (KB-27, KB-66): фрагмент, вставленный во многие статьи и правящийся в одном месте. Только сотрудники; читатели видят текст блока только в копии hdk_published.doc';
COMMENT ON COLUMN hdk_reusable_blocks.block_id IS 'Идентификатор блока; его несёт узел reusableBlock документа статьи (attrs.blockId)';
COMMENT ON COLUMN hdk_reusable_blocks.space_id IS 'Пространство-владелец: в нём блок пишут (уровень 2) и публикуют (уровень 4)';
COMMENT ON COLUMN hdk_reusable_blocks.name IS 'Название блока для сотрудников, до 120 знаков. Читателям не показывается';
COMMENT ON COLUMN hdk_reusable_blocks.audience IS 'Самая широкая аудитория статей, куда можно вставить блок: internal, clients, public. Статья шире блока его не получит';
COMMENT ON COLUMN hdk_reusable_blocks.original_locale IS 'Язык оригинала блока';
COMMENT ON COLUMN hdk_reusable_blocks.status IS 'active или archived: архивный блок в новые статьи не вставляется';
COMMENT ON COLUMN hdk_reusable_blocks.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_reusable_blocks.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_reusable_blocks.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_reusable_blocks.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_reusable_blocks_c1 ON hdk_reusable_blocks IS 'Название 1-120 знаков без пробелов по краям';
COMMENT ON CONSTRAINT hdk_reusable_blocks_c2 ON hdk_reusable_blocks IS 'Аудитория блока из трёх аудиторий статей';
COMMENT ON CONSTRAINT hdk_reusable_blocks_c3 ON hdk_reusable_blocks IS 'Язык оригинала из трёх языков портала';
COMMENT ON CONSTRAINT hdk_reusable_blocks_c4 ON hdk_reusable_blocks IS 'Состояние блока: действует или в архиве';
COMMENT ON INDEX hdk_reusable_blocks_i1 IS 'Блоки пространства: список и внешний ключ пространства';

CREATE TRIGGER t_hdk_reusable_blocks_stamp
  BEFORE INSERT OR UPDATE ON hdk_reusable_blocks
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- ---------------------------------------------------------------------------
-- hdk_reusable_block_versions: версии блока по языкам
-- ---------------------------------------------------------------------------
CREATE TABLE hdk_reusable_block_versions (
  version_id  uuid        NOT NULL DEFAULT uuidv7(),
  block_id    uuid        NOT NULL,
  locale      text        NOT NULL,
  number      integer     NOT NULL,
  doc         jsonb       NOT NULL,
  state       text        NOT NULL DEFAULT 'draft',
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_reusable_block_versions_pk PRIMARY KEY (version_id),
  CONSTRAINT hdk_reusable_block_versions_f1 FOREIGN KEY (block_id) REFERENCES hdk_reusable_blocks (block_id) ON DELETE CASCADE,
  CONSTRAINT hdk_reusable_block_versions_u1 UNIQUE (block_id, locale, number),
  CONSTRAINT hdk_reusable_block_versions_c1 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_reusable_block_versions_c2 CHECK (number >= 1),
  -- Полную проверку документа делает схема Zod (src/modules/hdk/doc-schema.ts), база держит форму и размер, как у
  -- версий статьи (hdk_article_versions_c4).
  CONSTRAINT hdk_reusable_block_versions_c3 CHECK (jsonb_typeof(doc) = 'object' AND doc -> 'version' = '1' AND jsonb_typeof(doc -> 'blocks') = 'array'
                                                   AND octet_length(doc::text) <= 1048576),
  CONSTRAINT hdk_reusable_block_versions_c4 CHECK (state IN ('draft', 'published', 'superseded')),
  -- Блок внутри блока не подставляется: документ блока без узла reusableBlock (решение 10 плана K1).
  CONSTRAINT hdk_reusable_block_versions_c5 CHECK (NOT jsonb_path_exists(doc, '$.** ? (@.type == "reusableBlock")'))
);

-- Один черновик и одна опубликованная версия на блок и язык, как у статьи.
CREATE UNIQUE INDEX hdk_reusable_block_versions_u2 ON hdk_reusable_block_versions (block_id, locale) WHERE state = 'published';
CREATE UNIQUE INDEX hdk_reusable_block_versions_u3 ON hdk_reusable_block_versions (block_id, locale) WHERE state = 'draft';

COMMENT ON TABLE hdk_reusable_block_versions IS 'Версии повторно используемого блока по языкам: черновик, опубликованная, прежние (KB-66). Читатели получают только опубликованную, подставленную в копию статьи';
COMMENT ON COLUMN hdk_reusable_block_versions.version_id IS 'Идентификатор версии блока';
COMMENT ON COLUMN hdk_reusable_block_versions.block_id IS 'Блок';
COMMENT ON COLUMN hdk_reusable_block_versions.locale IS 'Язык версии';
COMMENT ON COLUMN hdk_reusable_block_versions.number IS 'Номер версии языка с 1';
COMMENT ON COLUMN hdk_reusable_block_versions.doc IS 'Документ блока в формате статьи ({ version: 1, blocks }), без узла reusableBlock';
COMMENT ON COLUMN hdk_reusable_block_versions.state IS 'draft, published (одна на язык, её подставляет копия статьи), superseded';
COMMENT ON COLUMN hdk_reusable_block_versions.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_reusable_block_versions.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_reusable_block_versions.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_reusable_block_versions.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_reusable_block_versions_u1 ON hdk_reusable_block_versions IS 'Номер версии уникален в языке блока; индекс покрывает внешний ключ блока';
COMMENT ON CONSTRAINT hdk_reusable_block_versions_c1 ON hdk_reusable_block_versions IS 'Язык из трёх языков портала';
COMMENT ON CONSTRAINT hdk_reusable_block_versions_c2 ON hdk_reusable_block_versions IS 'Номер версии с 1';
COMMENT ON CONSTRAINT hdk_reusable_block_versions_c3 ON hdk_reusable_block_versions IS 'Форма документа статьи и предел размера 1 МБ';
COMMENT ON CONSTRAINT hdk_reusable_block_versions_c4 ON hdk_reusable_block_versions IS 'Состояние версии: черновик, опубликована, прежняя';
COMMENT ON CONSTRAINT hdk_reusable_block_versions_c5 ON hdk_reusable_block_versions IS 'В документе блока нет другого повторно используемого блока';
COMMENT ON INDEX hdk_reusable_block_versions_u2 IS 'Одна опубликованная версия на блок и язык';
COMMENT ON INDEX hdk_reusable_block_versions_u3 IS 'Один черновик на блок и язык';

CREATE TRIGGER t_hdk_reusable_block_versions_stamp
  BEFORE INSERT OR UPDATE ON hdk_reusable_block_versions
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- ---------------------------------------------------------------------------
-- hdk_reusable_block_usages: где блок использован
-- ---------------------------------------------------------------------------
-- Строку пишет и удаляет только база (триггер на hdk_article_versions): по строке на блок и действующую версию статьи
-- (черновик или опубликованная). Прежняя версия использований не держит. article_id и locale повторяют версию.
CREATE TABLE hdk_reusable_block_usages (
  block_id    uuid        NOT NULL,
  version_id  uuid        NOT NULL,
  article_id  uuid        NOT NULL,
  locale      text        NOT NULL,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_reusable_block_usages_pk PRIMARY KEY (block_id, version_id),
  CONSTRAINT hdk_reusable_block_usages_f1 FOREIGN KEY (block_id) REFERENCES hdk_reusable_blocks (block_id),
  CONSTRAINT hdk_reusable_block_usages_f2 FOREIGN KEY (version_id, article_id, locale) REFERENCES hdk_article_versions (version_id, article_id, locale) ON DELETE CASCADE,
  CONSTRAINT hdk_reusable_block_usages_c1 CHECK (locale IN ('ru', 'uz', 'en'))
);

CREATE INDEX hdk_reusable_block_usages_i1 ON hdk_reusable_block_usages (version_id, article_id, locale);
CREATE INDEX hdk_reusable_block_usages_i2 ON hdk_reusable_block_usages (article_id);

COMMENT ON TABLE hdk_reusable_block_usages IS 'Использования повторно используемого блока в действующих версиях статей (KB-66). Пишет только база; видят сотрудники по видимой статье и система';
COMMENT ON COLUMN hdk_reusable_block_usages.block_id IS 'Блок';
COMMENT ON COLUMN hdk_reusable_block_usages.version_id IS 'Действующая версия статьи (черновик или опубликованная) с узлом этого блока';
COMMENT ON COLUMN hdk_reusable_block_usages.article_id IS 'Статья версии. Ставит база';
COMMENT ON COLUMN hdk_reusable_block_usages.locale IS 'Язык версии. Ставит база';
COMMENT ON COLUMN hdk_reusable_block_usages.created_by IS 'Кто сохранил версию с блоком. Заполняет база';
COMMENT ON COLUMN hdk_reusable_block_usages.created_on IS 'Когда блок появился в версии. Заполняет база';
COMMENT ON COLUMN hdk_reusable_block_usages.modified_by IS 'Кто изменил строку последним. Заполняет база; строка не меняется';
COMMENT ON COLUMN hdk_reusable_block_usages.modified_on IS 'Когда строка изменена последний раз. Заполняет база; строка не меняется';
COMMENT ON CONSTRAINT hdk_reusable_block_usages_c1 ON hdk_reusable_block_usages IS 'Язык из трёх языков портала';
COMMENT ON INDEX hdk_reusable_block_usages_i1 IS 'Использования версии статьи: замена при сохранении и внешний ключ версии';
COMMENT ON INDEX hdk_reusable_block_usages_i2 IS 'Использования статьи: проверка аудитории при её расширении';

CREATE TRIGGER t_hdk_reusable_block_usages_stamp
  BEFORE INSERT OR UPDATE ON hdk_reusable_block_usages
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- ---------------------------------------------------------------------------
-- hdk_published.reusable_block_ids: блоки, подставленные в копию
-- ---------------------------------------------------------------------------
-- Постоянное значение по умолчанию: колонка добавляется без перезаписи таблицы. До вехи блоков не было.
ALTER TABLE hdk_published ADD COLUMN reusable_block_ids uuid[] NOT NULL DEFAULT '{}';
CREATE INDEX hdk_published_i4 ON hdk_published USING gin (reusable_block_ids);
COMMENT ON COLUMN hdk_published.reusable_block_ids IS 'Повторно используемые блоки, подставленные в doc копии: по ним публикация блока находит копии для пересборки (миграция 0152)';
COMMENT ON INDEX hdk_published_i4 IS 'Копии с блоком: пересборка при публикации блока';

-- ---------------------------------------------------------------------------
-- Функции
-- ---------------------------------------------------------------------------
-- Идентификаторы блоков из узлов reusableBlock документа; неверный идентификатор не считается (документ проверяет
-- схема Zod, функция не бросает ошибку на чужом тексте).
CREATE FUNCTION app.kb_doc_block_ids(doc jsonb) RETURNS uuid[] LANGUAGE sql IMMUTABLE AS
$$
  SELECT coalesce(array_agg(DISTINCT (x #>> '{}')::uuid), '{}')
    FROM jsonb_path_query(doc, '$.** ? (@.type == "reusableBlock").attrs.blockId') AS x
   WHERE jsonb_typeof(x) = 'string' AND x #>> '{}' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
$$;
COMMENT ON FUNCTION app.kb_doc_block_ids(jsonb) IS 'Идентификаторы повторно используемых блоков (узлы reusableBlock, attrs.blockId) документа без повторов';

-- Уровень публикующего (4) в пространстве-владельце блока и в каждом пространстве статьи, где блок использован в
-- действующей версии (решение 10 плана K1). Использования читаются все, а не видимые актору: статья закрытого ему
-- пространства тоже требует его уровня. Не сотруднику ложь, системе истина (долг B9).
CREATE FUNCTION app.kb_reusable_publishable(block uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE app.actor_type()
    WHEN 'system' THEN true
    WHEN 'staff' THEN EXISTS (SELECT 1 FROM public.hdk_reusable_blocks b WHERE b.block_id = block AND app.kb_level(b.space_id) >= 4)
      AND NOT EXISTS (SELECT 1 FROM public.hdk_reusable_block_usages u JOIN public.hdk_articles a ON a.article_id = u.article_id
                       WHERE u.block_id = block AND app.kb_level(a.space_id) < 4)
    ELSE false
  END
$$;
COMMENT ON FUNCTION app.kb_reusable_publishable(uuid) IS 'Может ли актор опубликовать или архивировать блок: уровень 4 в пространстве-владельце и во всех пространствах статей с блоком; система всегда; остальным ложь';

-- Виден ли блок сотруднику: уровень 1 в пространстве-владельце или видимая ему статья с этим блоком. Не сотруднику и
-- не системе ложь (долг B9).
CREATE FUNCTION app.kb_reusable_visible(block uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE app.actor_type()
    WHEN 'system' THEN true
    WHEN 'staff' THEN EXISTS (SELECT 1 FROM public.hdk_reusable_blocks b WHERE b.block_id = block AND app.kb_level(b.space_id) >= 1)
      OR EXISTS (SELECT 1 FROM public.hdk_reusable_block_usages u JOIN public.hdk_articles a ON a.article_id = u.article_id
                  WHERE u.block_id = block AND app.kb_level(a.space_id) >= 1)
    ELSE false
  END
$$;
COMMENT ON FUNCTION app.kb_reusable_visible(uuid) IS 'Виден ли блок: система все; сотрудник с уровнем 1 в пространстве-владельце или в пространстве статьи, где блок использован. Остальным ложь';

-- ---------------------------------------------------------------------------
-- Использования из документов версий статьи
-- ---------------------------------------------------------------------------
-- После записи версии статьи использования повторяют узлы reusableBlock её документа; прежняя (superseded) и
-- отклонённая (rejected) версии использований не держат. Блок в документ ставит только сотрудник (видимый ему, уровень 1 в пространстве-владельце
-- или в статье с ним) и система; AI-сотрудник блоков не вставляет. Функция с правами владельца: таблицу использований
-- приложение не пишет.
CREATE FUNCTION app.hdk_article_versions_block_usages() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  -- Прежняя и отклонённая (rejected, веха K2) версии не действуют и блоков не держат; на проверке, утверждённая и
  -- запланированная держат, как черновик.
  ids uuid[] := CASE WHEN NEW.state IN ('superseded', 'rejected') THEN '{}' ELSE app.kb_doc_block_ids(NEW.doc) END;
  missing uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.doc IS NOT DISTINCT FROM OLD.doc AND NEW.state IS NOT DISTINCT FROM OLD.state THEN
    RETURN NEW;
  END IF;
  DELETE FROM public.hdk_reusable_block_usages u WHERE u.version_id = NEW.version_id AND NOT (u.block_id = ANY (ids));
  IF cardinality(ids) = 0 THEN
    RETURN NEW;
  END IF;
  IF app.actor_type() NOT IN ('staff', 'system') THEN
    RAISE EXCEPTION 'Блок: повторно используемый блок ставит в статью только сотрудник' USING ERRCODE = '42501';
  END IF;
  SELECT x INTO missing FROM unnest(ids) x
   WHERE NOT EXISTS (SELECT 1 FROM public.hdk_reusable_block_usages u WHERE u.version_id = NEW.version_id AND u.block_id = x)
     AND NOT EXISTS (SELECT 1 FROM public.hdk_reusable_blocks b WHERE b.block_id = x AND b.status = 'active' AND app.kb_reusable_visible(x))
   LIMIT 1;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Блок: блок % не найден, в архиве или не виден', missing USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.hdk_reusable_block_usages (block_id, version_id, article_id, locale)
  SELECT x, NEW.version_id, NEW.article_id, NEW.locale FROM unnest(ids) x
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_article_versions_block_usages() IS 'Триггер: использования блоков по узлам reusableBlock действующей версии статьи; блок только видимый и действующий, ставит сотрудник или система';

CREATE TRIGGER t_hdk_article_versions_block_usages
  AFTER INSERT OR UPDATE OF doc, state ON hdk_article_versions
  FOR EACH ROW EXECUTE FUNCTION app.hdk_article_versions_block_usages();

-- ---------------------------------------------------------------------------
-- Аудитория блока и статьи
-- ---------------------------------------------------------------------------
-- Блок не вставляется в статью шире его аудитории (18.8, строка 4387).
CREATE FUNCTION app.hdk_reusable_block_usages_audience() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
BEGIN
  IF EXISTS (SELECT 1 FROM public.hdk_reusable_blocks b JOIN public.hdk_articles a ON a.article_id = NEW.article_id
              WHERE b.block_id = NEW.block_id AND app.audience_rank(b.audience) < app.audience_rank(a.audience)) THEN
    RAISE EXCEPTION 'Блок: аудитория блока уже аудитории статьи' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_reusable_block_usages_audience() IS 'Триггер: блок нельзя вставить в статью шире его аудитории';

CREATE TRIGGER t_hdk_reusable_block_usages_audience
  BEFORE INSERT ON hdk_reusable_block_usages
  FOR EACH ROW EXECUTE FUNCTION app.hdk_reusable_block_usages_audience();

-- Статья с блоком не расширяется шире блока: сначала убрать блок или расширить его.
CREATE FUNCTION app.hdk_articles_block_audience() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
BEGIN
  IF app.audience_rank(NEW.audience) > app.audience_rank(OLD.audience)
     AND EXISTS (SELECT 1 FROM public.hdk_reusable_block_usages u JOIN public.hdk_reusable_blocks b ON b.block_id = u.block_id
                  WHERE u.article_id = NEW.article_id AND app.audience_rank(b.audience) < app.audience_rank(NEW.audience)) THEN
    RAISE EXCEPTION 'Блок: в статье блок с более узкой аудиторией' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_articles_block_audience() IS 'Триггер: статья с повторно используемым блоком не становится шире аудитории блока';

CREATE TRIGGER t_hdk_articles_block_audience
  BEFORE UPDATE OF audience ON hdk_articles
  FOR EACH ROW EXECUTE FUNCTION app.hdk_articles_block_audience();

-- Блок, который использован шире, не сужается; пространство-владелец и язык оригинала блока постоянны; архив и возврат
-- из архива по уровню публикации (app.kb_reusable_publishable).
CREATE FUNCTION app.hdk_reusable_blocks_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
BEGIN
  IF NEW.space_id IS DISTINCT FROM OLD.space_id OR NEW.original_locale IS DISTINCT FROM OLD.original_locale THEN
    RAISE EXCEPTION 'Блок: пространство и язык оригинала блока не меняются' USING ERRCODE = '42501';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT app.kb_reusable_publishable(NEW.block_id) THEN
    RAISE EXCEPTION 'Блок: архив блока по уровню публикации' USING ERRCODE = '42501';
  END IF;
  IF app.audience_rank(NEW.audience) < app.audience_rank(OLD.audience)
     AND EXISTS (SELECT 1 FROM public.hdk_reusable_block_usages u JOIN public.hdk_articles a ON a.article_id = u.article_id
                  WHERE u.block_id = NEW.block_id AND app.audience_rank(a.audience) > app.audience_rank(NEW.audience)) THEN
    RAISE EXCEPTION 'Блок: блок используется в статьях шире новой аудитории' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_reusable_blocks_guard() IS 'Триггер: блок не сужается, пока используется шире; пространство и язык оригинала постоянны; архив по уровню публикации';

CREATE TRIGGER t_hdk_reusable_blocks_guard
  BEFORE UPDATE ON hdk_reusable_blocks
  FOR EACH ROW EXECUTE FUNCTION app.hdk_reusable_blocks_guard();

-- Публикация версии блока (и смена опубликованной на прежнюю) по уровню публикации во всех пространствах; блок и язык
-- версии постоянны. Черновик пишет автор (политика).
CREATE FUNCTION app.hdk_reusable_block_versions_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.block_id IS DISTINCT FROM OLD.block_id OR NEW.locale IS DISTINCT FROM OLD.locale OR NEW.number IS DISTINCT FROM OLD.number) THEN
    RAISE EXCEPTION 'Блок: блок, язык и номер версии не меняются' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.state <> 'draft' AND NEW.doc IS DISTINCT FROM OLD.doc THEN
    RAISE EXCEPTION 'Блок: опубликованная и прежняя версии не меняются' USING ERRCODE = '42501';
  END IF;
  IF (TG_OP = 'INSERT' AND NEW.state <> 'draft') OR (TG_OP = 'UPDATE' AND NEW.state IS DISTINCT FROM OLD.state) THEN
    IF NOT app.kb_reusable_publishable(NEW.block_id) THEN
      RAISE EXCEPTION 'Блок: публикация блока по уровню 4 во всех пространствах, где он использован' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_reusable_block_versions_guard() IS 'Триггер: публикация версии блока по уровню 4 в пространстве-владельце и всех пространствах использования; блок, язык и номер версии постоянны; опубликованная версия не меняется';

CREATE TRIGGER t_hdk_reusable_block_versions_guard
  BEFORE INSERT OR UPDATE ON hdk_reusable_block_versions
  FOR EACH ROW EXECUTE FUNCTION app.hdk_reusable_block_versions_guard();

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
ALTER TABLE hdk_reusable_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_reusable_blocks FORCE ROW LEVEL SECURITY;
-- Уровень в пространстве-владельце проверяется по колонке строки: вставка с возвратом строки видит новую строку до
-- того, как её найдёт запрос функции видимости.
CREATE POLICY hdk_reusable_blocks_staff_select ON hdk_reusable_blocks FOR SELECT TO hub_app
  USING (app.actor_type() IN ('staff', 'system') AND (app.kb_level(space_id) >= 1 OR app.kb_reusable_visible(block_id)));
CREATE POLICY hdk_reusable_blocks_author_insert ON hdk_reusable_blocks FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) >= 2 AND status = 'active');
CREATE POLICY hdk_reusable_blocks_author_update ON hdk_reusable_blocks FOR UPDATE TO hub_app
  USING (app.actor_type() IN ('staff', 'system') AND (app.actor_type() = 'system' OR app.kb_level(space_id) >= 2))
  WITH CHECK (app.actor_type() IN ('staff', 'system') AND (app.actor_type() = 'system' OR app.kb_level(space_id) >= 2));
CREATE POLICY hdk_reusable_blocks_owner_select ON hdk_reusable_blocks FOR SELECT TO hub_owner USING (true);
COMMENT ON POLICY hdk_reusable_blocks_staff_select ON hdk_reusable_blocks IS 'Блок видит сотрудник с уровнем 1 в пространстве-владельце или в пространстве статьи с блоком (app.kb_reusable_visible); система все';
COMMENT ON POLICY hdk_reusable_blocks_author_insert ON hdk_reusable_blocks IS 'Блок создаёт автор (уровень 2) пространства-владельца, действующим';
COMMENT ON POLICY hdk_reusable_blocks_author_update ON hdk_reusable_blocks IS 'Название и аудиторию меняет автор (уровень 2) пространства-владельца; архив дополнительно по уровню публикации (триггер)';
COMMENT ON POLICY hdk_reusable_blocks_owner_select ON hdk_reusable_blocks IS 'Владелец читает блоки в функциях SECURITY DEFINER (видимость, публикация, проверки аудитории)';
GRANT SELECT, INSERT, UPDATE ON hdk_reusable_blocks TO hub_app;

ALTER TABLE hdk_reusable_block_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_reusable_block_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_reusable_block_versions_staff_select ON hdk_reusable_block_versions FOR SELECT TO hub_app
  USING (app.actor_type() IN ('staff', 'system') AND app.kb_reusable_visible(block_id));
CREATE POLICY hdk_reusable_block_versions_author_insert ON hdk_reusable_block_versions FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND EXISTS (SELECT 1 FROM hdk_reusable_blocks b WHERE b.block_id = hdk_reusable_block_versions.block_id AND app.kb_level(b.space_id) >= 2));
CREATE POLICY hdk_reusable_block_versions_author_update ON hdk_reusable_block_versions FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND EXISTS (SELECT 1 FROM hdk_reusable_blocks b WHERE b.block_id = hdk_reusable_block_versions.block_id AND app.kb_level(b.space_id) >= 2)))
  WITH CHECK (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND EXISTS (SELECT 1 FROM hdk_reusable_blocks b WHERE b.block_id = hdk_reusable_block_versions.block_id AND app.kb_level(b.space_id) >= 2)));
COMMENT ON POLICY hdk_reusable_block_versions_staff_select ON hdk_reusable_block_versions IS 'Версии видит тот, кому виден блок; система все';
COMMENT ON POLICY hdk_reusable_block_versions_author_insert ON hdk_reusable_block_versions IS 'Черновик блока пишет автор (уровень 2) пространства-владельца; опубликовать по уровню 4 (триггер)';
COMMENT ON POLICY hdk_reusable_block_versions_author_update ON hdk_reusable_block_versions IS 'Черновик правит автор (уровень 2) пространства-владельца; смену состояния проверяет триггер по уровню публикации';
GRANT SELECT, INSERT, UPDATE ON hdk_reusable_block_versions TO hub_app;

ALTER TABLE hdk_reusable_block_usages ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_reusable_block_usages FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_reusable_block_usages_staff_select ON hdk_reusable_block_usages FOR SELECT TO hub_app
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND EXISTS (SELECT 1 FROM hdk_articles a WHERE a.article_id = hdk_reusable_block_usages.article_id)));
CREATE POLICY hdk_reusable_block_usages_owner_select ON hdk_reusable_block_usages FOR SELECT TO hub_owner USING (true);
CREATE POLICY hdk_reusable_block_usages_owner_insert ON hdk_reusable_block_usages FOR INSERT TO hub_owner WITH CHECK (true);
CREATE POLICY hdk_reusable_block_usages_owner_delete ON hdk_reusable_block_usages FOR DELETE TO hub_owner USING (true);
COMMENT ON POLICY hdk_reusable_block_usages_staff_select ON hdk_reusable_block_usages IS 'Использования видит сотрудник, которому видна статья (уровень 1 в её пространстве); система все';
COMMENT ON POLICY hdk_reusable_block_usages_owner_select ON hdk_reusable_block_usages IS 'Владелец читает использования в функциях SECURITY DEFINER';
COMMENT ON POLICY hdk_reusable_block_usages_owner_insert ON hdk_reusable_block_usages IS 'Использования пишет только триггер версий статьи (функция владельца)';
COMMENT ON POLICY hdk_reusable_block_usages_owner_delete ON hdk_reusable_block_usages IS 'Использования снимает только триггер версий статьи (функция владельца)';
GRANT SELECT ON hdk_reusable_block_usages TO hub_app;
