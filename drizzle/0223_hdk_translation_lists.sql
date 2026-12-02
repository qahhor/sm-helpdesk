-- Списки работы переводчика "Устарели" и "Машинные" (веха K5, поток А, задача 3; KB-22; решение 4 плана K5): строки
-- языков ищутся по языку и состоянию перевода. Индекс строится под ACCESS SHARE на время миграции: таблица языков
-- небольшая (строка на язык статьи), записи языков ждут не дольше построения. Политики не меняются.
SET LOCAL lock_timeout = '5s';

CREATE INDEX hdk_article_translations_i3 ON hdk_article_translations (locale, status);
COMMENT ON INDEX hdk_article_translations_i3 IS 'Списки переводов: язык и состояние перевода (KB-22)';
