-- Веха K8, часть 2а, поток А (ТЗ KB-53; план K8-2, решения 4, 5): исход подсказки по статье.
--
-- opened_article_ids: статьи, открытые из подсказки в этой сессии формы (только из показанных, до 50). По ним
-- считается "обращение после чтения": сессия с исходом ticket_created, где статья была открыта.
-- helped_article_id: статья, по которой в этой сессии ответили "Помогло"; учитывается только при исходе helped (исход
-- может смениться позже). Прежние строки остаются без статей.
-- Пишет только система, как и остальные колонки строки.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_deflection_events ADD COLUMN opened_article_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE hdk_deflection_events ADD COLUMN helped_article_id uuid;
ALTER TABLE hdk_deflection_events ADD CONSTRAINT hdk_deflection_events_c6 CHECK (cardinality(opened_article_ids) <= 50) NOT VALID;

COMMENT ON COLUMN hdk_deflection_events.opened_article_ids IS 'Статьи, открытые из подсказки в этой сессии формы (только из показанных), не больше 50. По ним считается "обращение после чтения"';
COMMENT ON COLUMN hdk_deflection_events.helped_article_id IS 'Статья, по которой в сессии ответили "Помогло". Считается только при исходе helped. Пусто: "Помогло" не было или строка до вехи K8';
COMMENT ON CONSTRAINT hdk_deflection_events_c6 ON hdk_deflection_events IS 'Не больше 50 открытых статей за сессию';

-- Новая колонка пуста у всех прежних строк: проверка строк быстрая.
ALTER TABLE hdk_deflection_events VALIDATE CONSTRAINT hdk_deflection_events_c6;
