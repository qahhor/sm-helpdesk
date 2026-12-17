-- HDK2 часть Г, М24 (решение 0567): подсказка заголовков при вводе ищет набранное в заголовке после
-- app.hdk_search_text (узбекская кириллица и латиница сводятся в одно). Прежний запрос считал функцию (десятки замен и два
-- регулярных выражения) для каждой части 0 нужных языков на каждую паузу ввода. Сведённый заголовок теперь хранится.
-- Триграммный индекс по нему не строится: условие LIKE не помечено leakproof, под RLS планировщик его в индекс не
-- передаёт (как и индекс hdk_search_documents_i7 по заголовку). Таблица индекса поиска перестраиваемая и небольшая.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_search_documents ADD COLUMN title_key text GENERATED ALWAYS AS (lower(app.hdk_search_text(locale, title))) STORED;
COMMENT ON COLUMN hdk_search_documents.title_key IS 'Заголовок для подсказки при вводе: строчные буквы после app.hdk_search_text (М24 HDK2)';
