-- План HDR2, 1.5 (решение 0668): описание тега "когда ставить" для подсказки сотруднику. Политики RLS не меняются:
-- описание пишет администратор прежней политикой hdr_tags_admin_update.
SET LOCAL lock_timeout = '5s';

ALTER TABLE hdr_tags ADD COLUMN description text;
ALTER TABLE hdr_tags ADD CONSTRAINT hdr_tags_c3 CHECK (description IS NULL OR char_length(description) BETWEEN 1 AND 200) NOT VALID;

COMMENT ON COLUMN hdr_tags.description IS 'Когда ставить тег: подсказка сотруднику, до 200 знаков. Пусто: описания нет';
COMMENT ON CONSTRAINT hdr_tags_c3 ON hdr_tags IS 'Описание тега от 1 до 200 знаков или пусто';
