-- Узбекская латиница новой записи (õ, ğ, ş, ç; решение владельца 08.12.2026, решение 0295). Две функции базы читали
-- узбекский текст только в действующей записи (o', g', sh, ch):
-- - app.kb_slug (миграция 0174) строит адрес публичной статьи и обязана совпадать с solutionSlug в
--   src/modules/hdk/slug.ts: без правки "Çiqiş" давал "ciqis", а не "chiqish", и адрес статьи зависел от записи;
-- - app.hdk_search_text (миграция 0074) готовит узбекский текст к полнотекстовому разбору запасного поиска: без правки
--   "çiqiş" и "chiqish" были разными словами.
-- Обе функции приводят новую запись к действующей: ş и ç (и румынская ș) в sh и ch; õ и ğ в адресе снимает разложение
-- NFKD, в поиске они заменяются на o и g, как o' и g' после удаления апострофа. Хранимые адреса не меняются: у статей
-- в действующей записи результат прежний. Строки индекса с текстом в новой записи пересчитает ночная сверка
-- kb.reconcile или hub search:reindex. Политики RLS не меняются.

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION app.kb_slug(title text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$
  SELECT coalesce(nullif(regexp_replace(left(btrim(regexp_replace(lower(regexp_replace(normalize(
    translate(
      replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
      replace(replace(replace(replace(replace(replace(
        coalesce(title, ''),
        'ş', 'sh'), 'Ş', 'sh'), 'ș', 'sh'), 'Ș', 'sh'), 'ç', 'ch'), 'Ç', 'ch'),
        'ё', 'yo'), 'Ё', 'yo'), 'ж', 'zh'), 'Ж', 'zh'), 'х', 'kh'), 'Х', 'kh'), 'ц', 'ts'), 'Ц', 'ts'), 'ч', 'ch'), 'Ч', 'ch'),
        'щ', 'shch'), 'Щ', 'shch'), 'ш', 'sh'), 'Ш', 'sh'), 'ю', 'yu'), 'Ю', 'yu'), 'я', 'ya'), 'Я', 'ya'),
      'абвгдезийклмнопрстуфыэўқғҳАБВГДЕЗИЙКЛМНОПРСТУФЫЭЎҚҒҲъьЪЬ',
      'abvgdeziyklmnoprstufyeoqghabvgdeziyklmnoprstufyeoqgh'),
    NFKD), '[̀-ͯ''ʻʼ‘’`]', '', 'g')), '[^a-z0-9]+', '-', 'g'), '-'), 80), '-+$', ''), ''), 'solution')
$$;
COMMENT ON FUNCTION app.kb_slug(text) IS 'Адрес статьи из заголовка тем же правилом, что solutionSlug в src/modules/hdk/slug.ts: кириллица и узбекские буквы латиницей (новая запись ş, ç в sh, ch), без знаков над буквами и апострофов, латиница, цифры и дефисы, до 80 знаков; пусто: solution';

CREATE OR REPLACE FUNCTION app.hdk_search_text(locale text, value text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS
$$ SELECT CASE WHEN locale = 'uz' THEN
  replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
    translate(coalesce(value, ''), E'‘’ʻʼ`''', ''),
    'ş', 'sh'), 'Ş', 'Sh'), 'ș', 'sh'), 'Ș', 'Sh'), 'ç', 'ch'), 'Ç', 'Ch'), 'õ', 'o'), 'Õ', 'O'), 'ğ', 'g'), 'Ğ', 'G'), 'ŏ', 'o'), 'Ŏ', 'O')
ELSE coalesce(value, '') END $$;
COMMENT ON FUNCTION app.hdk_search_text(text, text) IS 'Текст для разбора: в узбекском убираются знаки апострофа (o‘, g‘) и новая запись приводится к действующей (õ, ğ, ş, ç), одинаково у документа и запроса';
