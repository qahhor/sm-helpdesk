-- Волна W15, проход исправлений (docs/decisions/0228, пункт 1; находка репетиции отката, решение 0227, пункт 6).
-- ТЗ 13.6: миграции совместимы с прежней версией кода, откат кода на один выпуск базу не трогает. Миграция 0150 это
-- нарушала в одном действии: прежний код (до 0148) кладёт снимок экрана в hdk_article_files и ставит его
-- идентификатор в документ черновика, а триггер app.hdk_article_versions_media_usages() ищет изображение только в
-- hdk_media и отвечает "изображение ... не найдено или не видно". Черновик с новым снимком не сохранялся.
--
-- Правка: строка, которую прежний код вставил в hdk_article_files, повторяется в медиатеке с тем же идентификатором и
-- ключом, пространство берётся у статьи (так же, как перенос в 0150). Итог проверки антивирусом, постоянный ключ и хеш,
-- которые прежний код пишет в hdk_article_files от имени системы, доходят до строки медиатеки. Тогда:
-- - триггер использований и его проверка видимости не меняются: изображение есть в hdk_media, в пространстве статьи;
-- - после возврата нового кода снимки, загруженные во время отката, видны в редакторе и в медиатеке (новый код
--   hdk_article_files не читает).
--
-- Права не расширяются. Триггер работает с правами вызывающего (не SECURITY DEFINER): строку медиатеки вставляет сам
-- сотрудник по политике hdk_media_author_insert (уровень 2 в пространстве, проверка антивирусом впереди, ключ карантина
-- своей загрузки). Условие политики hdk_article_files_writer_insert для сотрудника то же: уровень 2 в пространстве
-- статьи. Обновляет строку система по политике hdk_media_author_update. Политики обеих таблиц не меняются, владелец
-- базы новых политик не получает. Строки без актора (миграции, тесты под суперпользователем) не повторяются.
--
-- Прежние строки hdk_article_files в медиатеку не довставляются: изображение, которое новый код уже удалил из
-- медиатеки вместе с файлом в хранилище, вернулось бы строкой без файла.
--
-- Предел размера. Прежний код принимает снимок до 10 МБ (hdk_article_files_c2), медиатека 5 МБ (KB-59). Строка с
-- парой в hdk_article_files того же идентификатора и размера проходит до 10 МБ, как перенесённые строки этапа 1;
-- загрузка самой медиатеки по-прежнему до 5 МБ. Поиск персональных данных на таких снимках не запускается (skipped),
-- как у перенесённых строк: прежний код его не знает.

SET LOCAL lock_timeout = '5s';

-- Тело из 0169, изменено только условие размера.
CREATE OR REPLACE FUNCTION app.hdk_media_insert_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.size > 5242880
     AND NOT EXISTS (SELECT 1 FROM public.hdk_article_files f WHERE f.file_id = NEW.media_id AND f.size = NEW.size) THEN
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
COMMENT ON FUNCTION app.hdk_media_insert_guard() IS 'Триггер: новое изображение до 5 МБ (KB-59; до 10 МБ только повтор файла прежнего кода из hdk_article_files), без аудитории (её пересчитывает база), с ключом quarantine/kb/<id> (решения 0218 и 0228)';

CREATE FUNCTION app.hdk_article_files_media_mirror() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF app.actor_type() = 'staff' THEN
      INSERT INTO public.hdk_media (media_id, space_id, storage_key, file_name, mime, size, sha256, scan_status, ocr_status)
      SELECT NEW.file_id, a.space_id, NEW.storage_key, NEW.file_name, NEW.mime, NEW.size, NEW.sha256, NEW.scan_status, 'skipped'
        FROM public.hdk_articles a
       WHERE a.article_id = NEW.article_id
      ON CONFLICT (media_id) DO NOTHING;
    END IF;
  ELSIF app.actor_type() = 'system' THEN
    UPDATE public.hdk_media m
       SET scan_status = NEW.scan_status, storage_key = NEW.storage_key, sha256 = NEW.sha256
     WHERE m.media_id = NEW.file_id
       AND (m.scan_status, m.storage_key, m.sha256) IS DISTINCT FROM (NEW.scan_status, NEW.storage_key, NEW.sha256);
  END IF;
  RETURN NULL;
END
$$;
COMMENT ON FUNCTION app.hdk_article_files_media_mirror() IS 'Триггер: файл решения, загруженный прежним кодом после отката (ТЗ 13.6), повторяется в медиатеке с тем же идентификатором в пространстве статьи; итог антивируса, ключ и хеш следуют за строкой. С правами вызывающего: политики hdk_media действуют (решение 0228)';

CREATE TRIGGER t_hdk_article_files_media_mirror
  AFTER INSERT OR UPDATE OF scan_status, storage_key, sha256 ON hdk_article_files
  FOR EACH ROW EXECUTE FUNCTION app.hdk_article_files_media_mirror();
