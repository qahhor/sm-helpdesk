-- Справка под клиента (план EXT1-4, шаг 4a, KX-1; решение владельца 12.12.2026, решение 0344): модули Smartup и
-- версия Smartup организации клиента. По ним выдача справки в кабинете и виджете поднимает статьи модулей клиента и
-- помечает статью "для вашей версии" или "для версии X". Задают Customer Care и администратор портала на карточке
-- организации (портал подсказывает модули из обращений за 180 дней); позже сюда же будет писать приём из токена
-- контекста Smartup. Изменение строки организации сотрудником уже ограничено политиками hdu_organizations_care_select
-- и hdu_organizations_care_update (миграция 0007), триггер t_hdu_organizations_guard эти колонки не запрещает. Клиент
-- читает колонки своей действующей организации прежней политикой hdu_organizations_client_select: политики RLS не
-- меняются. Идентификаторы модулей проверяет код по справочнику hdr_product_modules (внешний ключ на массив база не
-- ставит). Проверки ставятся NOT VALID по правилу миграций (решение 0244, B-M1), VALIDATE в миграции 0325.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdu_organizations ADD COLUMN smartup_module_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE hdu_organizations ADD COLUMN smartup_version text;
ALTER TABLE hdu_organizations ADD CONSTRAINT hdu_organizations_c11 CHECK (cardinality(smartup_module_ids) <= 100) NOT VALID;
ALTER TABLE hdu_organizations ADD CONSTRAINT hdu_organizations_c12
  CHECK (smartup_version IS NULL OR smartup_version ~ '^[0-9]{1,2}\.[0-9]{1,3}(\.[0-9]{1,4})?$') NOT VALID;

COMMENT ON COLUMN hdu_organizations.smartup_module_ids IS 'Модули Smartup, которыми пользуется организация (справочник hdr_product_modules): выдача справки клиенту поднимает их статьи. Меняют Customer Care и администратор портала';
COMMENT ON COLUMN hdu_organizations.smartup_version IS 'Версия Smartup организации (как product_version статьи): пометка "для вашей версии" в справке. Пусто: версия не известна';
COMMENT ON CONSTRAINT hdu_organizations_c11 ON hdu_organizations IS 'Модулей у организации не больше 100';
COMMENT ON CONSTRAINT hdu_organizations_c12 ON hdu_organizations IS 'Версия Smartup в том же виде, что у статьи справки (решение 19 плана K)';
