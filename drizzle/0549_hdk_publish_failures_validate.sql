-- HDK2, К19 (решение 0567): проверка ограничения счётчика неудач публикации по дате, добавленного NOT VALID в 0548
-- (решение 0244, B-M1). Новые строки уже проверялись с 0548; VALIDATE берёт SHARE UPDATE EXCLUSIVE, записи не ждут.
ALTER TABLE hdk_article_versions VALIDATE CONSTRAINT hdk_article_versions_c12;
