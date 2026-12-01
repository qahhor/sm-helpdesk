-- Индекс по частям статьи (веха K4, поток А, задача 1; ТЗ KB-07, 18.8, строка 4428; решение 2 плана K4).
-- Строка индекса hdk_search_documents теперь не "статья и язык", а "статья, язык и часть": часть 0 это "Коротко" и
-- текст до первого раздела, дальше по строке на раздел статьи. Короткая статья, статья без заголовков и идея
-- остаются одной строкой с частью 0. Прежние строки получают часть 0 без пересчёта: значения по умолчанию постоянные,
-- таблица не перезаписывается; состав блоков и отпечаток им ставит ночная сверка kb.reconcile.
-- Политики не меняются: аудитория и пространство по-прежнему у каждой строки и следуют за копией каскадом (f2, f3),
-- поэтому снятие с публикации, архив, сужение аудитории и перенос действуют на все части сразу.
SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_search_documents ADD COLUMN part integer NOT NULL DEFAULT 0;
ALTER TABLE hdk_search_documents ADD COLUMN heading text;
ALTER TABLE hdk_search_documents ADD COLUMN block_ids text[] NOT NULL DEFAULT '{}';
ALTER TABLE hdk_search_documents ADD COLUMN source_hash text;

ALTER TABLE hdk_search_documents ADD CONSTRAINT hdk_search_documents_c8 CHECK (part >= 0 AND (kind = 'article' OR part = 0));
ALTER TABLE hdk_search_documents ADD CONSTRAINT hdk_search_documents_c9 CHECK (part > 0 OR heading IS NULL);

-- Новая уникальность, затем снятие прежней: между ними таблица не остаётся без уникальности.
ALTER TABLE hdk_search_documents ADD CONSTRAINT hdk_search_documents_u2 UNIQUE (kind, ref_id, locale, part);
ALTER TABLE hdk_search_documents DROP CONSTRAINT hdk_search_documents_u1;

-- Подсказки при вводе (KB-65) и триграммный список поиска читают только заголовки частей 0: одна строка на статью и язык.
CREATE INDEX hdk_search_documents_i7 ON hdk_search_documents USING gin (title gin_trgm_ops) WHERE part = 0;

COMMENT ON TABLE hdk_search_documents IS 'Общий поисковый индекс справки, подсказки и поиска похожих идей (ТЗ 10.4, 18.8): строка на "объект, язык и часть", только опубликованное. Статья делится на части по разделам (KB-07), идея не делится';
COMMENT ON COLUMN hdk_search_documents.part IS 'Номер части статьи с нуля: 0 это "Коротко" и текст до первого раздела либо вся короткая статья; дальше по части на раздел. У идеи всегда 0';
COMMENT ON COLUMN hdk_search_documents.heading IS 'Заголовок раздела статьи, с которого начинается часть. У части 0 и у идеи пусто';
COMMENT ON COLUMN hdk_search_documents.block_ids IS 'Идентификаторы блоков верхнего уровня документа копии, вошедших в часть, по порядку. По ним ответ собирается из блоков hdk_published (KB-46)';
COMMENT ON COLUMN hdk_search_documents.source_hash IS 'Отпечаток разбиения копии на части: одинаков у всех частей статьи на языке. Пусто у строк до вехи K4 и у идей; расхождение находит ночная сверка';
COMMENT ON COLUMN hdk_search_documents.title IS 'Заголовок статьи или идеи: одинаков у всех частей';
COMMENT ON COLUMN hdk_search_documents.body_text IS 'Текст части без разметки';
COMMENT ON CONSTRAINT hdk_search_documents_c8 ON hdk_search_documents IS 'Номер части не отрицательный; на части делится только статья';
COMMENT ON CONSTRAINT hdk_search_documents_c9 ON hdk_search_documents IS 'Заголовок раздела есть только у частей после нулевой';
COMMENT ON CONSTRAINT hdk_search_documents_u2 ON hdk_search_documents IS 'Одна строка на объект, язык и часть';
COMMENT ON INDEX hdk_search_documents_i7 IS 'Триграммы заголовков частей 0: подсказки при вводе и триграммный список поиска';
