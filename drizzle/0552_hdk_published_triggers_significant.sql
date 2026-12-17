-- HDK2 часть Г, М27 (решение 0567): перестановка статьи в разделе меняет hdk_articles.section_position, внешний ключ
-- hdk_published_f5 каскадом обновляет все копии статьи. Триггер очереди индекса поиска (0088) и триггер сброса кеша
-- (0194) срабатывали на любое обновление копии: каждая переставленная копия ставила строку индекса (место в документ
-- поиска не входит) и адрес статьи с цепочкой разделов на каждом языке. Теперь:
-- 1. Очередь индекса ставится при обновлении, только если изменилось что-то, кроме места в разделе и штампа изменения.
-- 2. Сброс кеша при смене только места кладёт адрес копии (у неё другие "Назад / Далее") и сам раздел (его список статей);
--    разделы выше (их списки разделов и счётчики) не меняются и в очередь не идут. Прочие изменения кладут то же, что раньше.

SET LOCAL lock_timeout = '5s';

DROP TRIGGER t_hdk_published_search ON hdk_published;
CREATE TRIGGER t_hdk_published_search AFTER INSERT OR DELETE ON hdk_published
  FOR EACH ROW EXECUTE FUNCTION app.hdc_search_enqueue('solution', 'article_id', '');
CREATE TRIGGER t_hdk_published_search_update AFTER UPDATE ON hdk_published
  FOR EACH ROW
  WHEN ((to_jsonb(OLD) - '{section_position,modified_on,modified_by}'::text[]) IS DISTINCT FROM (to_jsonb(NEW) - '{section_position,modified_on,modified_by}'::text[]))
  EXECUTE FUNCTION app.hdc_search_enqueue('solution', 'article_id', '');

-- Сам раздел (без разделов выше) на языке каждого названия. Повторы одного адреса в очереди убирает разбор очереди
-- (takePurgesTx собирает адреса пачки в множество): проверить очередь здесь нельзя, владелец её только пополняет.
CREATE FUNCTION app.kb_cdn_queue_section(section uuid) RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  INSERT INTO public.hdk_cdn_purges (kind, locale, section_number, section_slug)
  SELECT 'section', t.locale, s.number, t.slug
    FROM public.hdk_sections s
    JOIN public.hdk_section_translations t ON t.section_id = s.section_id
   WHERE s.section_id = section
$$;
COMMENT ON FUNCTION app.kb_cdn_queue_section(uuid) IS 'Очередь сброса: сам раздел без разделов выше на языке каждого названия (М27 HDK2)';
REVOKE ALL ON FUNCTION app.kb_cdn_queue_section(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.hdk_published_cdn_purge() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  old_public boolean := TG_OP <> 'INSERT' AND OLD.audience = 'public';
  new_public boolean := TG_OP <> 'DELETE' AND NEW.audience = 'public';
BEGIN
  -- Изменилось только место в разделе (или ничего, кроме штампа): адрес копии и сам раздел.
  IF TG_OP = 'UPDATE' AND (to_jsonb(OLD) - '{section_position,modified_on,modified_by}'::text[]) = (to_jsonb(NEW) - '{section_position,modified_on,modified_by}'::text[]) THEN
    IF new_public AND OLD.section_position IS DISTINCT FROM NEW.section_position THEN
      PERFORM app.kb_cdn_queue_article(NEW.locale, NEW.article_number, NEW.slug);
      PERFORM app.kb_cdn_queue_section(nullif(NEW.section_key, '00000000-0000-0000-0000-000000000000'::uuid));
    END IF;
    RETURN NULL;
  END IF;
  IF old_public THEN
    PERFORM app.kb_cdn_queue_article(OLD.locale, OLD.article_number, OLD.slug);
    PERFORM app.kb_cdn_queue_up(nullif(OLD.section_key, '00000000-0000-0000-0000-000000000000'::uuid));
  END IF;
  IF new_public THEN
    IF NOT old_public OR OLD.slug IS DISTINCT FROM NEW.slug OR OLD.article_number IS DISTINCT FROM NEW.article_number OR OLD.locale IS DISTINCT FROM NEW.locale THEN
      PERFORM app.kb_cdn_queue_article(NEW.locale, NEW.article_number, NEW.slug);
    END IF;
    IF NOT old_public OR OLD.section_key IS DISTINCT FROM NEW.section_key THEN
      PERFORM app.kb_cdn_queue_up(nullif(NEW.section_key, '00000000-0000-0000-0000-000000000000'::uuid));
    END IF;
  END IF;
  RETURN NULL;
END
$$;
COMMENT ON FUNCTION app.hdk_published_cdn_purge() IS 'Триггер: копия была или стала публичной, значит адрес статьи (прежний и новый) и разделы её раздела в очередь сброса кеша (K-T4). Смена только места в разделе: адрес копии и сам раздел без разделов выше (М27 HDK2)';
