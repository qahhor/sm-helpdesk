-- HDK2 часть Г, М29 (решение 0567): ночная сверка индекса (kb.reconcile) читала документ каждой копии для читателей,
-- чтобы заново посчитать отпечаток частей. Теперь строка индекса помнит время изменения копии, с которой построена
-- (copy_modified_on), и номер правила деления на части (parts_rule, PARTS_RULE_VERSION в pref.ts). Копия не менялась
-- после построения и правило то же: документ не читается. Колонки без значения по умолчанию: таблица не переписывается,
-- у прежних строк пусто, и сверка проверяет их по документу, как раньше.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_search_documents ADD COLUMN copy_modified_on timestamptz;
ALTER TABLE hdk_search_documents ADD COLUMN parts_rule smallint;
COMMENT ON COLUMN hdk_search_documents.copy_modified_on IS 'Время изменения копии hdk_published, с которой построена строка (М29 HDK2): копия новее, значит сверка читает документ';
COMMENT ON COLUMN hdk_search_documents.parts_rule IS 'Номер правила деления на части, по которому построена строка (PARTS_RULE_VERSION, М29 HDK2)';
