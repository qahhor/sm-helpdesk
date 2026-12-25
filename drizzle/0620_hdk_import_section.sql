-- План HDK3, А7 (утверждён владельцем 25.12.2026): импорт кладёт черновики в выбранный раздел базы.
--
-- Политики hdk_import_runs (миграции 0240 и 0308) не меняются: запуск создаёт управляющий базой (5). Раздел той же
-- базы стережёт составной ключ, как у статьи (hdk_articles_f6). Раздел удалили раньше обработки: черновик ложится
-- в базу без раздела.
SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_import_runs ADD COLUMN section_id uuid;
ALTER TABLE hdk_import_runs ADD CONSTRAINT hdk_import_runs_f2 FOREIGN KEY (section_id, space_id)
  REFERENCES hdk_sections (section_id, space_id) ON DELETE SET NULL (section_id);
CREATE INDEX hdk_import_runs_i2 ON hdk_import_runs (section_id, space_id) WHERE section_id IS NOT NULL;

COMMENT ON COLUMN hdk_import_runs.section_id IS 'Раздел базы для созданных черновиков; пусто: без раздела';
COMMENT ON CONSTRAINT hdk_import_runs_f2 ON hdk_import_runs IS 'Раздел той же базы; удалённый раздел очищает поле';
COMMENT ON INDEX hdk_import_runs_i2 IS 'Запуски раздела: проверка ключа при удалении раздела';

GRANT INSERT (section_id) ON hdk_import_runs TO hub_app;
