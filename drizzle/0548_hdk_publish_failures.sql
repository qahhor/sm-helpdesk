-- HDK2, часть В (разбор hdk2-improve.md, К19; решение 0567): публикация по дате, падающая на одной версии сбоем (не
-- отказом базы), повторялась каждую минуту без конца и могла занять голову пачки kb.publish_due. Неудачи считает
-- publish_failures; на третьей задача возвращает версию в утверждённые и уведомляет назначившего дату.
-- scheduled_by: кто назначил дату. Прежде его читали из modified_by, но запись счётчика системой этот столбец затирает.
ALTER TABLE hdk_article_versions
  ADD COLUMN publish_failures smallint NOT NULL DEFAULT 0,
  ADD COLUMN scheduled_by uuid;

-- Ограничение к существующей таблице: NOT VALID здесь, VALIDATE в 0549 (решение 0244, B-M1).
ALTER TABLE hdk_article_versions ADD CONSTRAINT hdk_article_versions_c12 CHECK (publish_failures BETWEEN 0 AND 100) NOT VALID;

COMMENT ON COLUMN hdk_article_versions.publish_failures IS 'Неудачи публикации по дате подряд. На третьей версия возвращается в утверждённые. Сбрасывается при возврате';
COMMENT ON COLUMN hdk_article_versions.scheduled_by IS 'Кто назначил дату публикации: ему уведомление, если версия вернулась в утверждённые';
