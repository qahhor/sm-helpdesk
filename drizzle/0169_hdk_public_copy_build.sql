-- Содержимое публичной копии равно сборке из согласованной версии; ключи медиатеки задаёт база; последующую проверку
-- срочной правки не отменяет опубликовавший (находки B1-B5 второго прохода независимой проверки K1 и K2, решение 0218;
-- ТЗ 18.7 строки 4336-4338, 18.8 строка 4426, критерий 18.14; решения 0204, 0206, 0216). Миграция только сужает:
-- политика вставки hdk_media пересоздаётся с дополнительным условием, остальные политики не меняются; триггер
-- t_hdk_published_content_guard (0167) заменяется более строгой сверкой со сборкой.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- B1. Публичная копия совпадает со сборкой из своей версии
-- ---------------------------------------------------------------------------
-- 0167 держал содержимое только на UPDATE и пускал пересборку по метке транзакции app.kb_rebuild; удаление и вставка,
-- холостое изменение версии блока и круг аудитории (сужение, правка копии, расширение) это обходили. Теперь база сама
-- собирает ожидаемое содержимое копии тем же правилом, что core/published-copy.ts, и сверяет его при каждой вставке и
-- изменении публичной копии, кроме изменения одних служебных колонок (теги, "устарел", каскады пространства и раздела):
--   1. title, summary, product_version равны полям строки hdk_article_versions версии копии;
--   2. doc равен документу версии, в котором узлы reusableBlock верхнего уровня заменены блоками опубликованной версии
--      блока на языке копии с аудиторией не уже копии (идентификаторы узлов выводятся, как в reusable.ts), а у
--      изображений без своего описания описание взято из действующей публичной копии той же версии (если она есть) или
--      из медиатеки на языке копии (media-alt.ts);
--   3. file_ids равен изображениям документа копии, reusable_block_ids блокам документа версии;
--   4. body_text равен тексту документа копии (тем же правилом, что solutionBodyText);
--   5. статья действующая (не в архиве).
-- Метка app.kb_rebuild больше ничего не открывает: пересборка блока проходит, потому что даёт ровно сборку из версии и
-- опубликованного (вторым сотрудником, 0167) блока. Публичную копию удаляют только вместе с архивом статьи. Для любого
-- актора; владелец базы без актора удаляет копии как раньше.

-- Пробелы по краям строки, которые убирает String.prototype.trim в JavaScript (WhiteSpace и LineTerminator).
CREATE FUNCTION app.kb_js_trim(value text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT regexp_replace(value, U&'^[\0009-\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+|[\0009-\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+$', '', 'g') $$;
COMMENT ON FUNCTION app.kb_js_trim(text) IS 'Строка без пробелов по краям в смысле String.prototype.trim JavaScript: сборка копии в базе совпадает со сборкой портала';

-- Текст узлов без отметок: значения text детей через пустую строку (plain в checks.ts).
CREATE FUNCTION app.kb_doc_plain(content jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT coalesce(string_agg(coalesce(c.value ->> 'text', ''), '' ORDER BY c.n), '')
     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(content) = 'array' THEN content ELSE '[]'::jsonb END) WITH ORDINALITY AS c(value, n) $$;
COMMENT ON FUNCTION app.kb_doc_plain(jsonb) IS 'Текст узлов документа без отметок подряд (код, заголовок сворачиваемого блока)';

-- Текстовые блоки узла по порядку обхода (textBlocks в checks.ts).
CREATE FUNCTION app.kb_doc_texts(node jsonb) RETURNS text[] LANGUAGE plpgsql IMMUTABLE AS
$$
DECLARE
  kind text;
  has_id boolean;
  out text[] := '{}';
  child jsonb;
  n bigint;
BEGIN
  IF jsonb_typeof(node) IS DISTINCT FROM 'object' THEN
    RETURN out;
  END IF;
  kind := node ->> 'type';
  has_id := jsonb_typeof(node -> 'attrs' -> 'id') = 'string';
  IF kind = 'codeBlock' AND has_id THEN
    RETURN ARRAY[app.kb_doc_plain(node -> 'content')];
  END IF;
  IF kind = 'details' AND has_id THEN
    out := ARRAY[app.kb_doc_plain(node -> 'content' -> 0 -> 'content')];
    FOR child, n IN SELECT c.value, c.n FROM jsonb_array_elements(CASE WHEN jsonb_typeof(node -> 'content') = 'array' THEN node -> 'content' ELSE '[]'::jsonb END) WITH ORDINALITY AS c(value, n) LOOP
      IF n > 1 THEN
        out := out || app.kb_doc_texts(child);
      END IF;
    END LOOP;
    RETURN out;
  END IF;
  IF kind = 'image' AND has_id AND jsonb_typeof(node -> 'attrs' -> 'caption') = 'string' THEN
    out := out || (node -> 'attrs' ->> 'caption');
  END IF;
  IF kind = 'video' AND has_id AND jsonb_typeof(node -> 'attrs' -> 'title') = 'string' THEN
    out := out || (node -> 'attrs' ->> 'title');
  END IF;
  IF kind IN ('paragraph', 'heading') AND has_id THEN
    RETURN out || (SELECT coalesce(string_agg(CASE WHEN c.value ->> 'type' = 'hardBreak' THEN E'\n' ELSE coalesce(c.value ->> 'text', '') END, '' ORDER BY c.n), '')
                     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(node -> 'content') = 'array' THEN node -> 'content' ELSE '[]'::jsonb END) WITH ORDINALITY AS c(value, n));
  END IF;
  FOR child IN SELECT c.value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(node -> 'content') = 'array' THEN node -> 'content' ELSE '[]'::jsonb END) WITH ORDINALITY AS c(value, n) ORDER BY c.n LOOP
    out := out || app.kb_doc_texts(child);
  END LOOP;
  RETURN out;
END
$$;
COMMENT ON FUNCTION app.kb_doc_texts(jsonb) IS 'Текстовые блоки узла документа по порядку обхода, как textBlocks в src/modules/hdk/checks.ts';

CREATE FUNCTION app.kb_doc_body_text(doc jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT coalesce(string_agg(t.trimmed, E'\n' ORDER BY t.n), '')
     FROM (SELECT app.kb_js_trim(u.value) AS trimmed, u.n
             FROM unnest(app.kb_doc_texts(jsonb_build_object('type', 'doc', 'content', doc -> 'blocks'))) WITH ORDINALITY AS u(value, n)) AS t
    WHERE t.trimmed <> '' $$;
COMMENT ON FUNCTION app.kb_doc_body_text(jsonb) IS 'Текст документа без разметки: блоки через перевод строки, как solutionBodyText в src/modules/hdk/checks.ts';

-- Идентификатор узла подставленного блока: "r" и 20 знаков base64url от sha256 "<узел статьи>:<узел блока>" (reusable.ts).
CREATE FUNCTION app.kb_derived_node_id(outer_id text, inner_id text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT 'r' || left(translate(encode(sha256(convert_to(outer_id || ':' || inner_id, 'UTF8')), 'base64'), '+/', '-_'), 20) $$;
COMMENT ON FUNCTION app.kb_derived_node_id(text, text) IS 'Идентификатор узла блока, подставленного в копию: тот же, что выводит withDerivedIds в published-copy-steps/reusable.ts';

CREATE FUNCTION app.kb_with_derived_ids(node jsonb, outer_id text) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS
$$
DECLARE
  out jsonb;
BEGIN
  IF jsonb_typeof(node) = 'array' THEN
    RETURN coalesce((SELECT jsonb_agg(app.kb_with_derived_ids(c.value, outer_id) ORDER BY c.n) FROM jsonb_array_elements(node) WITH ORDINALITY AS c(value, n)), '[]'::jsonb);
  END IF;
  IF jsonb_typeof(node) IS DISTINCT FROM 'object' THEN
    RETURN node;
  END IF;
  out := coalesce((SELECT jsonb_object_agg(e.key, app.kb_with_derived_ids(e.value, outer_id)) FROM jsonb_each(node) AS e), '{}'::jsonb);
  IF out ->> 'type' IN ('heading', 'paragraph', 'bulletList', 'orderedList', 'step', 'callout', 'table', 'image', 'reusableBlock', 'video', 'codeBlock', 'details', 'articleLink')
     AND jsonb_typeof(out -> 'attrs') = 'object' AND jsonb_typeof(out -> 'attrs' -> 'id') = 'string' THEN
    out := jsonb_set(out, '{attrs,id}', to_jsonb(app.kb_derived_node_id(outer_id, out -> 'attrs' ->> 'id')));
  END IF;
  RETURN out;
END
$$;
COMMENT ON FUNCTION app.kb_with_derived_ids(jsonb, text) IS 'Узлы блока с выведенными идентификаторами (ID_NODE_TYPES в src/modules/hdk/doc-rules.ts)';

-- Описание изображения без своего: из прежней копии той же версии по идентификатору узла (frozen), иначе из
-- медиатеки на языке копии (media: идентификатор изображения -> описания по языкам).
CREATE FUNCTION app.kb_fill_alt(node jsonb, frozen jsonb, media jsonb, copy_locale text) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS
$$
DECLARE
  out jsonb;
  alt text;
BEGIN
  IF jsonb_typeof(node) = 'array' THEN
    RETURN coalesce((SELECT jsonb_agg(app.kb_fill_alt(c.value, frozen, media, copy_locale) ORDER BY c.n) FROM jsonb_array_elements(node) WITH ORDINALITY AS c(value, n)), '[]'::jsonb);
  END IF;
  IF jsonb_typeof(node) IS DISTINCT FROM 'object' THEN
    RETURN node;
  END IF;
  out := coalesce((SELECT jsonb_object_agg(e.key, app.kb_fill_alt(e.value, frozen, media, copy_locale)) FROM jsonb_each(node) AS e), '{}'::jsonb);
  IF out ->> 'type' = 'image' AND jsonb_typeof(out -> 'attrs') = 'object' AND jsonb_typeof(out -> 'attrs' -> 'fileId') = 'string'
     AND (jsonb_typeof(out -> 'attrs' -> 'alt') IS DISTINCT FROM 'string' OR app.kb_js_trim(out -> 'attrs' ->> 'alt') = '') THEN
    IF frozen IS NOT NULL AND jsonb_typeof(out -> 'attrs' -> 'id') = 'string' AND frozen ? (out -> 'attrs' ->> 'id') THEN
      alt := CASE WHEN jsonb_typeof(frozen -> (out -> 'attrs' ->> 'id')) = 'string' THEN frozen ->> (out -> 'attrs' ->> 'id') END;
    ELSE
      alt := CASE WHEN jsonb_typeof(media -> lower(out -> 'attrs' ->> 'fileId') -> copy_locale) = 'string' THEN media -> lower(out -> 'attrs' ->> 'fileId') ->> copy_locale END;
    END IF;
    IF alt IS NOT NULL AND alt <> '' THEN
      out := jsonb_set(out, '{attrs,alt}', to_jsonb(alt));
    END IF;
  END IF;
  RETURN out;
END
$$;
COMMENT ON FUNCTION app.kb_fill_alt(jsonb, jsonb, jsonb, text) IS 'Описания изображений копии: своё в документе, иначе из прежней копии той же версии, иначе из медиатеки на языке копии (published-copy-steps/media-alt.ts)';

-- Ожидаемая сборка копии версии на языке и для аудитории. frozen_doc: документ действующей публичной копии той же
-- версии или пусто. Читает версии, блоки и медиатеку всех пространств (функция владельца).
CREATE FUNCTION app.kb_expected_copy(version uuid, copy_locale text, copy_audience text, frozen_doc jsonb)
  RETURNS TABLE (title text, summary text, product_version text, doc jsonb, reusable_block_ids uuid[]) LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  v record;
  blocks jsonb := '[]'::jsonb;
  block jsonb;
  inner_doc jsonb;
  frozen jsonb;
  media jsonb;
  built jsonb;
BEGIN
  SELECT x.title, x.summary, x.product_version, x.doc INTO v FROM public.hdk_article_versions x WHERE x.version_id = version;
  IF NOT FOUND OR jsonb_typeof(v.doc -> 'blocks') IS DISTINCT FROM 'array' THEN
    RETURN;
  END IF;
  FOR block IN SELECT c.value FROM jsonb_array_elements(v.doc -> 'blocks') WITH ORDINALITY AS c(value, n) ORDER BY c.n LOOP
    IF block ->> 'type' <> 'reusableBlock' THEN
      blocks := blocks || jsonb_build_array(block);
      CONTINUE;
    END IF;
    SELECT bv.doc INTO inner_doc
      FROM public.hdk_reusable_blocks b JOIN public.hdk_reusable_block_versions bv ON bv.block_id = b.block_id
     WHERE b.block_id::text = lower(block -> 'attrs' ->> 'blockId') AND bv.locale = copy_locale AND bv.state = 'published'
       AND app.audience_rank(b.audience) >= app.audience_rank(copy_audience);
    IF FOUND AND jsonb_typeof(inner_doc -> 'blocks') = 'array' THEN
      blocks := blocks || app.kb_with_derived_ids(inner_doc -> 'blocks', block -> 'attrs' ->> 'id');
    END IF;
  END LOOP;
  IF frozen_doc IS NOT NULL THEN
    SELECT coalesce(jsonb_object_agg(i.node -> 'attrs' ->> 'id', CASE WHEN jsonb_typeof(i.node -> 'attrs' -> 'alt') = 'string' THEN i.node -> 'attrs' -> 'alt' ELSE 'null'::jsonb END), '{}'::jsonb)
      INTO frozen
      FROM jsonb_path_query(frozen_doc, 'strict $.**') AS i(node)
     WHERE jsonb_typeof(i.node) = 'object' AND i.node ->> 'type' = 'image' AND jsonb_typeof(i.node -> 'attrs' -> 'id') = 'string';
  END IF;
  SELECT coalesce(jsonb_object_agg(m.media_id::text, m.alt), '{}'::jsonb) INTO media
    FROM public.hdk_media m
   WHERE m.media_id::text IN (SELECT lower(i.node -> 'attrs' ->> 'fileId') FROM jsonb_path_query(blocks, 'strict $.**') AS i(node)
                               WHERE jsonb_typeof(i.node) = 'object' AND i.node ->> 'type' = 'image' AND jsonb_typeof(i.node -> 'attrs' -> 'fileId') = 'string');
  built := jsonb_set(v.doc, '{blocks}', app.kb_fill_alt(blocks, frozen, media, copy_locale));
  RETURN QUERY SELECT v.title, coalesce(v.summary, ''), v.product_version, built,
    coalesce((SELECT array_agg(DISTINCT lower(c.value -> 'attrs' ->> 'blockId')::uuid) FROM jsonb_array_elements(v.doc -> 'blocks') AS c(value)
               WHERE c.value ->> 'type' = 'reusableBlock' AND c.value -> 'attrs' ->> 'blockId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'), '{}');
END
$$;
COMMENT ON FUNCTION app.kb_expected_copy(uuid, text, text, jsonb) IS 'Сборка копии для читателей из версии статьи тем же правилом, что src/modules/hdk/core/published-copy.ts: поля версии, документ с подставленными опубликованными блоками и описаниями изображений, блоки документа (решение 0218)';

-- Изображения документа копии без повторов строчными (collectImageFileIds): сверяются как множество.
CREATE FUNCTION app.kb_doc_image_ids(doc jsonb) RETURNS uuid[] LANGUAGE sql IMMUTABLE AS
$$ SELECT coalesce(array_agg(DISTINCT lower(i.node -> 'attrs' ->> 'fileId')::uuid ORDER BY lower(i.node -> 'attrs' ->> 'fileId')::uuid), '{}')
     FROM jsonb_path_query(doc, 'strict $.**') AS i(node)
    WHERE jsonb_typeof(i.node) = 'object' AND i.node ->> 'type' = 'image'
      AND i.node -> 'attrs' ->> 'fileId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' $$;
COMMENT ON FUNCTION app.kb_doc_image_ids(jsonb) IS 'Изображения документа: множество идентификаторов по возрастанию';

CREATE FUNCTION app.kb_sorted_uuids(ids uuid[]) RETURNS uuid[] LANGUAGE sql IMMUTABLE AS
$$ SELECT coalesce(array_agg(DISTINCT x ORDER BY x), '{}') FROM unnest(ids) x $$;
COMMENT ON FUNCTION app.kb_sorted_uuids(uuid[]) IS 'Множество идентификаторов по возрастанию: перечни копии сверяются без порядка';

-- Документ действующей публичной копии языка той же версии (все копии, а не видимые актору).
CREATE FUNCTION app.kb_public_copy_doc(article uuid, copy_locale text, version uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT p.doc FROM public.hdk_published p WHERE p.article_id = article AND p.locale = copy_locale AND p.version_id = version AND p.audience = 'public' $$;
COMMENT ON FUNCTION app.kb_public_copy_doc(uuid, text, uuid) IS 'Документ публичной копии языка статьи с этой версией: описания изображений фиксирует публикация версии';

CREATE FUNCTION app.kb_article_active(article uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT EXISTS (SELECT 1 FROM public.hdk_articles a WHERE a.article_id = article AND a.status = 'active') $$;
COMMENT ON FUNCTION app.kb_article_active(uuid) IS 'Действующая ли статья (все статьи, а не видимые актору)';

DROP TRIGGER t_hdk_published_content_guard ON hdk_published;
DROP FUNCTION app.hdk_published_content_guard();
DROP FUNCTION app.kb_rebuild_allowed(text, uuid[]);
COMMENT ON POLICY hdk_reusable_block_versions_owner_select ON hdk_reusable_block_versions IS 'Владелец читает версии блоков в функциях SECURITY DEFINER (сборка копии app.kb_expected_copy, публичное использование)';

CREATE FUNCTION app.hdk_published_content_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  frozen jsonb;
  e record;
BEGIN
  IF NEW.audience <> 'public' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.audience = 'public' AND NEW.version_id = OLD.version_id
     AND NEW.title IS NOT DISTINCT FROM OLD.title AND NEW.summary IS NOT DISTINCT FROM OLD.summary AND NEW.slug IS NOT DISTINCT FROM OLD.slug
     AND NEW.product_version IS NOT DISTINCT FROM OLD.product_version AND NEW.doc IS NOT DISTINCT FROM OLD.doc AND NEW.body_text IS NOT DISTINCT FROM OLD.body_text
     AND NEW.file_ids IS NOT DISTINCT FROM OLD.file_ids AND NEW.reusable_block_ids IS NOT DISTINCT FROM OLD.reusable_block_ids THEN
    -- Служебные колонки: теги, "устарел", каскады пространства и раздела.
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    frozen := CASE WHEN OLD.audience = 'public' AND OLD.version_id = NEW.version_id THEN OLD.doc END;
    -- Адрес публичной копии той же версией не меняется.
    IF OLD.audience = 'public' AND OLD.version_id = NEW.version_id AND NEW.slug IS DISTINCT FROM OLD.slug THEN
      RAISE EXCEPTION 'Публичная копия: адрес той же версией не меняется' USING ERRCODE = '42501';
    END IF;
  ELSE
    frozen := app.kb_public_copy_doc(NEW.article_id, NEW.locale, NEW.version_id);
  END IF;
  IF NOT app.kb_article_active(NEW.article_id) THEN
    RAISE EXCEPTION 'Публичная копия: у статьи в архиве копии нет' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO e FROM app.kb_expected_copy(NEW.version_id, NEW.locale, NEW.audience, frozen);
  IF NOT FOUND OR NEW.title IS DISTINCT FROM e.title OR NEW.summary IS DISTINCT FROM e.summary OR NEW.product_version IS DISTINCT FROM e.product_version
     OR NEW.doc IS DISTINCT FROM e.doc OR app.kb_sorted_uuids(NEW.file_ids) IS DISTINCT FROM app.kb_doc_image_ids(e.doc)
     OR app.kb_sorted_uuids(NEW.reusable_block_ids) IS DISTINCT FROM app.kb_sorted_uuids(e.reusable_block_ids)
     OR NEW.body_text IS DISTINCT FROM app.kb_doc_body_text(NEW.doc) THEN
    RAISE EXCEPTION 'Публичная копия: содержимое не совпадает со сборкой из согласованной версии' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_published_content_guard() IS 'Триггер: содержимое публичной копии равно сборке из её версии (поля версии, опубликованные блоки, описания изображений, текст для поиска); статья действующая (решение 0218). Для любого актора, включая владельца базы';

CREATE TRIGGER t_hdk_published_content_guard
  BEFORE INSERT OR UPDATE ON hdk_published
  FOR EACH ROW EXECUTE FUNCTION app.hdk_published_content_guard();

-- Публичную копию удаляет только архив статьи (archiveTx ставит статье архив, затем удаляет копии).
CREATE FUNCTION app.hdk_published_delete_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF OLD.audience = 'public' AND app.actor_type() <> 'none' AND app.kb_article_active(OLD.article_id) THEN
    RAISE EXCEPTION 'Публичная копия: удаляется только вместе с архивом статьи' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END
$$;
COMMENT ON FUNCTION app.hdk_published_delete_guard() IS 'Триггер: публичную копию действующей статьи не удаляет ни один актор; владелец базы без актора удаляет (решение 0218)';

CREATE TRIGGER t_hdk_published_delete_guard
  BEFORE DELETE ON hdk_published
  FOR EACH ROW EXECUTE FUNCTION app.hdk_published_delete_guard();

-- ---------------------------------------------------------------------------
-- B2. Ключ хранилища изображения задаёт база
-- ---------------------------------------------------------------------------
-- Новая строка медиатеки только с ключом карантина своей загрузки; после проверки система переносит её в
-- files/kb/media/<id>. У перенесённых строк этапа 1 ключ files/kb/<статья>/<id>. Чужой ключ (файл обращения, идеи,
-- другого изображения) строка держать не может, поэтому удаление изображения не стирает чужой файл.
CREATE OR REPLACE FUNCTION app.hdk_media_insert_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.size > 5242880 THEN
    RAISE EXCEPTION 'Медиатека: изображение больше 5 МБ' USING ERRCODE = '23514';
  END IF;
  IF NEW.audience IS NOT NULL THEN
    RAISE EXCEPTION 'Медиатека: аудиторию изображения ставит база' USING ERRCODE = '42501';
  END IF;
  IF app.actor_type() <> 'none' AND NEW.storage_key IS DISTINCT FROM 'quarantine/kb/' || NEW.media_id::text THEN
    RAISE EXCEPTION 'Медиатека: новое изображение хранится под ключом карантина своей загрузки' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_media_insert_guard() IS 'Триггер: новое изображение до 5 МБ (KB-59), без аудитории (её пересчитывает база), с ключом quarantine/kb/<id> (решение 0218)';

DROP POLICY hdk_media_author_insert ON hdk_media;
CREATE POLICY hdk_media_author_insert ON hdk_media FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) >= 2 AND scan_status = 'pending' AND storage_key = 'quarantine/kb/' || media_id::text);
COMMENT ON POLICY hdk_media_author_insert ON hdk_media IS 'Изображение загружает автор (уровень 2) пространства загрузки, всегда на проверку антивирусом и под ключом карантина своей загрузки';

ALTER TABLE hdk_media ADD CONSTRAINT hdk_media_c13 CHECK (
  storage_key IN ('quarantine/kb/' || media_id::text, 'files/kb/media/' || media_id::text)
  OR storage_key ~ ('^files/kb/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/' || media_id::text || '$')) NOT VALID;
-- Прежние строки не перепроверяются: ключи этапа 1 портал ставил сам, а строку с ключом другого вида удаление всё равно
-- не стирает (ownMediaKeys в src/modules/hdk/pref.ts). Новые строки и изменения ключа ограничение проверяет.
COMMENT ON CONSTRAINT hdk_media_c13 ON hdk_media IS 'Ключ хранилища своего изображения: карантин, постоянный ключ медиатеки или ключ перенесённого файла решения этапа 1. Прежние строки не перепроверялись (NOT VALID)';

-- ---------------------------------------------------------------------------
-- B4. Заменённым снимок отмечает загрузивший или управляющий
-- ---------------------------------------------------------------------------
-- Отметка замены ведёт к удалению снимка уборкой, поэтому право то же, что у удаления (политика hdk_media_manager_delete).
CREATE FUNCTION app.hdk_media_replace_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF app.actor_type() = 'staff' AND NEW.replaced_by IS DISTINCT FROM OLD.replaced_by
     AND NOT (OLD.created_by IS NOT DISTINCT FROM app.user_id() OR app.kb_level(OLD.space_id) >= 5) THEN
    RAISE EXCEPTION 'Медиатека: заменить снимок может загрузивший или управляющий' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_media_replace_guard() IS 'Триггер: замену снимка размытым ставит загрузивший его или управляющий (уровень 5) пространства загрузки (решение 0218)';

CREATE TRIGGER t_hdk_media_replace_guard
  BEFORE UPDATE ON hdk_media
  FOR EACH ROW EXECUTE FUNCTION app.hdk_media_replace_guard();

-- ---------------------------------------------------------------------------
-- B5. В описании изображения нет знаков направления письма
-- ---------------------------------------------------------------------------
-- Портал убирает их той же функцией, что вставка (stripInvisible); база отклоняет подмену направления. Прежние строки
-- чистятся до проверки.
UPDATE hdk_media SET alt = regexp_replace(alt::text, U&'[\202A-\202E\2066-\2069]', '', 'g')::jsonb WHERE alt::text ~ U&'[\202A-\202E\2066-\2069]';
ALTER TABLE hdk_media ADD CONSTRAINT hdk_media_c14 CHECK (alt::text !~ U&'[\202A-\202E\2066-\2069]') NOT VALID;
ALTER TABLE hdk_media VALIDATE CONSTRAINT hdk_media_c14;
COMMENT ON CONSTRAINT hdk_media_c14 ON hdk_media IS 'Описание изображения без знаков подмены направления письма';

-- ---------------------------------------------------------------------------
-- B3. Последующую проверку срочной правки отменяет только управляющий, с записью в журнал
-- ---------------------------------------------------------------------------
-- Срочная правка публикуется без согласования только потому, что второй сотрудник проверит её потом (KB-44, ТЗ 18.7
-- строка 4338). Строку follow_up закрывает назначенный рецензент (closeFollowUp); отменить её не может ни опубликовавший,
-- ни назначивший, ни система: только управляющий (уровень 5) пространства статьи, и база пишет об этом журнал той же
-- транзакцией. Кодом отмена не делается.
CREATE FUNCTION app.hdk_reviews_follow_up_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF OLD.kind = 'follow_up' AND NEW.state = 'cancelled' AND OLD.state <> 'cancelled' AND app.actor_type() <> 'none'
     AND NOT (app.actor_type() = 'staff' AND app.kb_article_at(OLD.article_id, 5)) THEN
    RAISE EXCEPTION 'Рецензия: последующую проверку срочной правки отменяет только управляющий' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_reviews_follow_up_guard() IS 'Триггер: строку follow_up отменяет только управляющий (уровень 5) пространства статьи (решение 0218)';

CREATE TRIGGER t_hdk_reviews_follow_up_guard
  BEFORE UPDATE ON hdk_reviews
  FOR EACH ROW EXECUTE FUNCTION app.hdk_reviews_follow_up_guard();

CREATE FUNCTION app.hdk_reviews_follow_up_audit() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF OLD.kind = 'follow_up' AND NEW.state = 'cancelled' AND OLD.state <> 'cancelled' AND app.actor_type() <> 'none' THEN
    INSERT INTO hdc_audit_log (action, object_type, object_id, diff)
    VALUES ('kb.follow_up_closed', 'solution', NEW.article_id::text, jsonb_build_object('reviewId', NEW.review_id, 'locale', NEW.locale, 'cancelled', true));
  END IF;
  RETURN NULL;
END
$$;
COMMENT ON FUNCTION app.hdk_reviews_follow_up_audit() IS 'Триггер: отмена последующей проверки пишет kb.follow_up_closed с пометкой cancelled от актора той же транзакцией (решение 0218)';

CREATE TRIGGER t_hdk_reviews_follow_up_audit
  AFTER UPDATE ON hdk_reviews
  FOR EACH ROW EXECUTE FUNCTION app.hdk_reviews_follow_up_audit();
