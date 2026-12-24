-- План HDK3, часть Б2 (утверждён владельцем 25.12.2026): поиск сотрудника по базе знаний в рабочем месте попадает в
-- журнал поиска. Новые значения: вид спрашивающего staff и зона agent. Кто именно искал, по-прежнему не хранится:
-- колонок пользователя, организации и адреса в таблице нет. Политики не меняются: пишет система, читает сотрудник с
-- уровнем 2 хотя бы в одном пространстве. Ограничения проверяет следующая миграция (решение 0244).
SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_search_log DROP CONSTRAINT hdk_search_log_c2;
ALTER TABLE hdk_search_log DROP CONSTRAINT hdk_search_log_c3;
ALTER TABLE hdk_search_log ADD CONSTRAINT hdk_search_log_c2 CHECK (actor_kind IN ('public', 'client', 'staff')) NOT VALID;
-- Сотрудник ищет только в рабочем месте, посетитель и клиент там не ищут.
ALTER TABLE hdk_search_log ADD CONSTRAINT hdk_search_log_c3
  CHECK (zone IN ('site', 'portal', 'widget', 'agent') AND (zone = 'agent') = (actor_kind = 'staff')) NOT VALID;

COMMENT ON CONSTRAINT hdk_search_log_c2 ON hdk_search_log IS 'Вид спрашивающего: посетитель, клиент или сотрудник';
COMMENT ON CONSTRAINT hdk_search_log_c3 ON hdk_search_log IS 'Зона поиска; зона рабочего места только у сотрудника';
COMMENT ON COLUMN hdk_search_log.actor_kind IS 'Вид спрашивающего: public (посетитель), client или staff. Кто именно, не хранится';
COMMENT ON COLUMN hdk_search_log.zone IS 'Где искали: site (открытая справка), portal (кабинет), widget (виджет), agent (рабочее место)';
COMMENT ON TABLE hdk_search_log IS 'Журнал поиска по справке (KB-49): запрос после маски данных, язык, вид спрашивающего, зона, число результатов, выбранная статья, ответ AI и его оценка. Без пользователя, организации, адреса и сессии. Пишет система, читают сотрудники с уровнем 2; хранится 13 месяцев';
