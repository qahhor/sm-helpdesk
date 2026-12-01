-- Волна W15, строка A1.6 (остаток B1 второго прохода проверки K2; решение 0218, пункт 3; docs/decisions/0224). Триггер
-- t_hdk_published_content_guard сверяет содержимое публичной копии со сборкой из версии, а адрес (slug) держал только
-- у той же версии уже публичной копии. При вставке и при расширении аудитории адрес был любым: публикующий мог сузить
-- статью, вписать в копию чужой адрес и открыть её обратно, и согласованный текст получал адрес, которого никто не
-- согласовывал.
--
-- Источник адреса есть: код всегда пишет его из заголовка версии (solutionSlug в src/modules/hdk/slug.ts, правило не
-- менялось с вехи M5). app.kb_slug повторяет это правило в базе (тест сверяет на наборе заголовков), и триггер требует
-- slug = app.kb_slug(title) у публичной копии, которая появляется, становится публичной или получает новую версию.
-- Заголовок копии к этому месту уже сверен с заголовком версии. Правило только строже, политики RLS не меняются.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION app.kb_slug(title text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$
  SELECT coalesce(nullif(regexp_replace(left(btrim(regexp_replace(lower(regexp_replace(normalize(
    translate(
      replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
        coalesce(title, ''),
        'ё', 'yo'), 'Ё', 'yo'), 'ж', 'zh'), 'Ж', 'zh'), 'х', 'kh'), 'Х', 'kh'), 'ц', 'ts'), 'Ц', 'ts'), 'ч', 'ch'), 'Ч', 'ch'),
        'щ', 'shch'), 'Щ', 'shch'), 'ш', 'sh'), 'Ш', 'sh'), 'ю', 'yu'), 'Ю', 'yu'), 'я', 'ya'), 'Я', 'ya'),
      'абвгдезийклмнопрстуфыэўқғҳАБВГДЕЗИЙКЛМНОПРСТУФЫЭЎҚҒҲъьЪЬ',
      'abvgdeziyklmnoprstufyeoqghabvgdeziyklmnoprstufyeoqgh'),
    NFKD), '[\u0300-\u036F''\u02BB\u02BC\u2018\u2019`]', '', 'g')), '[^a-z0-9]+', '-', 'g'), '-'), 80), '-+$', ''), ''), 'solution')
$$;
COMMENT ON FUNCTION app.kb_slug(text) IS 'Адрес статьи из заголовка тем же правилом, что solutionSlug в src/modules/hdk/slug.ts: кириллица и узбекские буквы латиницей, без знаков над буквами и апострофов, латиница, цифры и дефисы, до 80 знаков; пусто: solution';

CREATE OR REPLACE FUNCTION app.hdk_published_content_guard() RETURNS trigger LANGUAGE plpgsql AS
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
  -- Волна W15, строка A1.6: адрес копии, которая появляется, становится публичной или получает новую версию, равен
  -- адресу из её заголовка (заголовок выше сверен с версией). У той же версии уже публичной копии адрес неизменен.
  IF NOT (TG_OP = 'UPDATE' AND OLD.audience = 'public' AND OLD.version_id = NEW.version_id) AND NEW.slug IS DISTINCT FROM app.kb_slug(NEW.title) THEN
    RAISE EXCEPTION 'Публичная копия: адрес не совпадает с адресом из заголовка версии' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_published_content_guard() IS 'Триггер: содержимое публичной копии равно сборке из её версии (поля версии, опубликованные блоки, описания изображений), адрес равен адресу из заголовка версии (app.kb_slug), у той же версии уже публичной копии адрес не меняется, статья действующая (решения 0218 и 0224). Для любого актора, включая владельца базы';
