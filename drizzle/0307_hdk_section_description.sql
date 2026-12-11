-- Описание раздела справки (план IMP2, решение 10; находка P2-15 оценки открытой справки 11.12.2026). Вводный текст
-- раздела на языке его названия: страница раздела показывает его под заголовком, meta description берёт его вместо
-- шаблона "Статьи раздела ...". Без новой таблицы: колонка в hdk_section_translations, рядом с названием и адресом.
--
-- Права не меняются. Политики RLS таблицы (миграция 0144) построчные: правит строку языка управляющий пространством
-- (уровень 5), читает тот, кому виден раздел, посетитель только разделы открытого пространства. Колонка подчиняется им
-- без новых политик; право GRANT дано на таблицу целиком. Смена описания открытого раздела ставит адрес раздела в
-- очередь сброса кеша тем же триггером t_hdk_section_translations_cdn_purge (AFTER UPDATE строки).

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_section_translations ADD COLUMN description text;
-- Ограничение к прежней таблице ставится NOT VALID и проверяется в 0307_hdk_section_description_validate.sql (правило
-- миграций, решение 0244, B-M1); у прежних строк описания нет.
ALTER TABLE hdk_section_translations ADD CONSTRAINT hdk_section_translations_c4
  CHECK (description IS NULL OR (char_length(description) BETWEEN 1 AND 300 AND description = btrim(description))) NOT VALID;
COMMENT ON CONSTRAINT hdk_section_translations_c4 ON hdk_section_translations IS 'Описание раздела до 300 знаков без пробелов по краям или пусто';

COMMENT ON COLUMN hdk_section_translations.description IS 'Описание раздела на языке строки, до 300 знаков, без пробелов по краям; пусто: страница раздела и описание для поисковиков берут шаблон';
