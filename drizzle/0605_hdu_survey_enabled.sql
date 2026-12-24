-- Выключатель "Опрос оценки" для организации (план HDC2, 1.2; решение 0658, ответ владельца на вопрос 4). Организация
-- только сужает включённое для портала: клиента спрашивают, когда включена настройка nps.survey_enabled и опрос не
-- выключен у его организации. По умолчанию true: прежнее поведение не меняется. Включают и выключают Customer Care и
-- администратор портала прежними политиками hdu_organizations_care_select и hdu_organizations_care_update (миграция
-- 0007), клиент читает колонку своей организации политикой hdu_organizations_client_select. Политики RLS не меняются.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdu_organizations ADD COLUMN is_survey_enabled boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN hdu_organizations.is_survey_enabled IS 'Опрос оценки разрешён организации. Действует вместе с настройкой портала nps.survey_enabled: организация может только выключить. Меняют Customer Care и администратор портала';
