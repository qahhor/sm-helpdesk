-- Настройка "чат включён для организации" (решение владельца 08.12.2026, решение 0304). Чат с поддержкой в кабинете
-- клиента и во вкладке виджета (веха C3, решение 0268) открыт только организациям, которым его включили. По умолчанию
-- выключен всем, и существующим строкам: чат клиентам ещё не запущен, его включают организациям по одной после замера
-- на staging. Служебной организации "Неопознанные" чат не включается (её чаты посетителей сайта, веха C4, от настройки
-- не зависят). Включают и выключают Customer Care и администратор портала: изменение строки организации сотрудником
-- уже ограничено политиками hdu_organizations_care_select и hdu_organizations_care_update (миграция 0007), триггер
-- t_hdu_organizations_guard эту колонку не запрещает. Клиент читает колонку своей действующей организации прежней
-- политикой hdu_organizations_client_select: политики RLS не меняются. Проверка ставится NOT VALID по правилу миграций
-- (решение 0244, B-M1), VALIDATE в миграции 0300_hdu_chat_enabled_validate.sql.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdu_organizations ADD COLUMN is_chat_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE hdu_organizations ADD CONSTRAINT hdu_organizations_c10 CHECK (kind = 'client' OR NOT is_chat_enabled) NOT VALID;

COMMENT ON COLUMN hdu_organizations.is_chat_enabled IS 'Чат с поддержкой включён организации: страница чата кабинета, вкладка "Чат" виджета и их точки входа. По умолчанию выключен. Меняют Customer Care и администратор портала';
COMMENT ON CONSTRAINT hdu_organizations_c10 ON hdu_organizations IS 'Чат с поддержкой включается только организации клиента, служебной нет';
