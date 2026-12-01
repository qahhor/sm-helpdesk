-- Веха K3 "Чтение", поток А, задача А1 (план K3, таблица миграций; решение 0230): индексы чтения справки.
--
-- i5: статьи раздела и счётчики разделов пространства (главная, страница раздела, "Ещё в разделе"). Без условия по
-- аудитории: теми же запросами читает кабинет (копии public и clients), зону задаёт политика, а не запрос.
-- i6: свежие публичные копии языка для ленты /kb/feed.xml (поток Г): запрос ленты называет audience = 'public' сам.
-- Политики не меняются. Таблица копий мала (тысячи строк), индексы строятся без CONCURRENTLY за доли секунды.

SET LOCAL lock_timeout = '5s';

CREATE INDEX hdk_published_i5 ON hdk_published (space_id, section_key, locale);
CREATE INDEX hdk_published_i6 ON hdk_published (locale, published_on DESC) WHERE audience = 'public';

COMMENT ON INDEX hdk_published_i5 IS 'Чтение справки: статьи раздела и счётчики разделов пространства (веха K3)';
COMMENT ON INDEX hdk_published_i6 IS 'Свежие публичные копии языка: лента справки (веха K3)';
