-- Ручной порядок статей в разделе (KB-33, решение 0315): проверка прежних строк для внешнего ключа, поставленного
-- NOT VALID в 0301_hdk_article_order.sql (правило миграций, решение 0244, B-M1). У прежних статей и копий позиция 0.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdk_published VALIDATE CONSTRAINT hdk_published_f5;
