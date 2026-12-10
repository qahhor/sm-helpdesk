-- Узбекская кириллица в запасном поиске справки (план IMP1, решение 3; решение 0325). Клиенты ещё пишут кириллицей
-- ("ҳисоботни ўчириш"), а статьи справки написаны латиницей новой записи (õ, ğ, ş, ç; решение 0295). Функция
-- app.hdk_search_text (миграции 0074 и 0289) сводила только две латиницы, поэтому запрос кириллицей не находил в
-- PostgreSQL ничего ни по словам, ни по триграммам.
--
-- Теперь для узбекского текста функция сначала переводит кириллицу той же таблицей, что uzCyrillicToLatin в
-- src/lib/uz-latin.mjs: ў в o, ғ в g (апостроф всё равно снимается), қ в q, ҳ в h, х в x, ш в sh, ч в ch, ё в yo,
-- ю в yu, я в ya, ц в ts, ъ и ь опускаются; е в начале слова и после гласной (и после ъ, ь) даёт ye, иначе e. Затем
-- прежняя логика: апострофы убираются, новая запись приводится к действующей. Регистр сохраняется (Ш в Sh): разбор
-- simple и триграммы регистр не различают. x и h не сводятся (в Typesense сводятся: foldText).
--
-- Документы статей латинские, поэтому столбец tsv пересчитывать не нужно: у латинского текста результат прежний.
-- Строки индекса, где в узбекском тексте была кириллица, пересчитает ночная сверка kb.reconcile или hub search:reindex.
-- Функция остаётся IMMUTABLE и PARALLEL SAFE: она по-прежнему зависит только от аргументов (регулярное выражение с
-- явными диапазонами букв, без классов, зависящих от локали базы). Политики RLS не меняются.

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION app.hdk_search_text(locale text, value text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS
$$ SELECT CASE WHEN locale = 'uz' THEN
  replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
    translate(
      replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
        regexp_replace(regexp_replace(
          translate(coalesce(value, ''), E'‘’ʻʼ`''', ''),
          '(?<![а-яёўқғҳА-ЯЁЎҚҒҲa-zA-ZõğşșçŏÕĞŞȘÇŎ])е|(?<=[аеёиоуўэюяъьАЕЁИОУЎЭЮЯЪЬ])е', 'ye', 'g'),
          '(?<![а-яёўқғҳА-ЯЁЎҚҒҲa-zA-ZõğşșçŏÕĞŞȘÇŎ])Е|(?<=[аеёиоуўэюяъьАЕЁИОУЎЭЮЯЪЬ])Е', 'Ye', 'g'),
        'ё', 'yo'), 'Ё', 'Yo'), 'ю', 'yu'), 'Ю', 'Yu'), 'я', 'ya'), 'Я', 'Ya'), 'ш', 'sh'), 'Ш', 'Sh'), 'щ', 'sh'), 'Щ', 'Sh'),
        'ч', 'ch'), 'Ч', 'Ch'), 'ц', 'ts'), 'Ц', 'Ts'),
      'абвгдежзийклмнопрстуфхыэўқғҳАБВГДЕЖЗИЙКЛМНОПРСТУФХЫЭЎҚҒҲъьЪЬ',
      'abvgdejziyklmnoprstufxieoqghABVGDEJZIYKLMNOPRSTUFXIEOQGH'),
    'ş', 'sh'), 'Ş', 'Sh'), 'ș', 'sh'), 'Ș', 'Sh'), 'ç', 'ch'), 'Ç', 'Ch'), 'õ', 'o'), 'Õ', 'O'), 'ğ', 'g'), 'Ğ', 'G'), 'ŏ', 'o'), 'Ŏ', 'O')
ELSE coalesce(value, '') END $$;
COMMENT ON FUNCTION app.hdk_search_text(text, text) IS 'Текст для разбора: в узбекском кириллица переводится в латиницу (как uzCyrillicToLatin), убираются знаки апострофа (o‘, g‘) и новая запись приводится к действующей (õ, ğ, ş, ç), одинаково у документа и запроса';
