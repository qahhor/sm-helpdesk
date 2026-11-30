-- Правило пространства, "открыто AI-сотруднику" и срок актуальности (веха K2, задача 3; ТЗ KB-43 строка 4129, KB-21
-- строка 4093, 18.5; решения 5, 15 и 16 плана K2, решение 0200, п. 2; docs/decisions/0211).
--
-- Правило согласования со схемой решения 5 (final_roles, notify_email) и правило Справки в два шага уже записала
-- миграция 0161: здесь они не меняются. Новые колонки пространства:
--   ai_visible: статьи пространства видит AI-сотрудник (сервер MCP). Заменяет правило решения 0199 "где у agent_l2
--     уровень не ниже 1": признак ставится true ровно там, где это правило сейчас открывает пространство, поэтому
--     выдача агента не меняется (снимок до и после проверяет tests/integration/kb-role-levels.test.ts). Новое
--     пространство агенту закрыто, пока управляющий его не откроет.
--   review_period_days: срок актуальности статей пространства в сутках (KB-21, KB-09 "раз в заданный срок"), 30..730,
--     по умолчанию 180 (решение 0220, п. 7); пусто: без напоминания. Публикация оригинала и подтверждение берут срок
--     у пространства статьи вместо постоянной VERIFY_PERIOD_DAYS.
-- Меняет обе колонки управляющий пространства (уровень 5) прежней политикой hdk_spaces_manager_update; точки входа
-- требуют свежего входа и пишут журнал. Политики не меняются. Миграции K1 (0148-0159) эта не касается; на общей базе
-- она может примениться после 0164-0169 и от них не зависит.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_spaces ADD COLUMN ai_visible boolean NOT NULL DEFAULT false;
ALTER TABLE hdk_spaces ADD COLUMN review_period_days integer DEFAULT 180;
ALTER TABLE hdk_spaces ADD CONSTRAINT hdk_spaces_c5 CHECK (review_period_days IS NULL OR review_period_days BETWEEN 30 AND 730);

-- Признак по правилу 0199 на момент миграции. Под FORCE ROW LEVEL SECURITY у владельца нет политики изменения
-- пространств, а снимать принуждение миграциям нельзя: значение пишет перезапись колонки, как в миграциях 0161 и 0165.
-- Уровни владелец читает политикой hdk_space_members_owner_select (миграция 0144).
CREATE FUNCTION pg_temp.hdk_space_open_to_l2(space uuid) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT EXISTS (SELECT 1 FROM public.hdk_space_members m WHERE m.space_id = space AND m.role = 'agent_l2' AND m.level >= 1) $$;
ALTER TABLE hdk_spaces ALTER COLUMN ai_visible TYPE boolean USING (pg_temp.hdk_space_open_to_l2(space_id));
DROP FUNCTION pg_temp.hdk_space_open_to_l2(uuid);

COMMENT ON COLUMN hdk_spaces.ai_visible IS 'Открыто AI-сотруднику (решение 0200, п. 2): статьи пространства видит агент через сервер MCP. Новое пространство закрыто. Меняет управляющий';
COMMENT ON COLUMN hdk_spaces.review_period_days IS 'Срок актуальности статей пространства в сутках (KB-21): 30..730, по умолчанию 180; пусто: без напоминания. Меняет управляющий';
COMMENT ON CONSTRAINT hdk_spaces_c5 ON hdk_spaces IS 'Срок актуальности от 30 до 730 суток или пусто';

CREATE OR REPLACE FUNCTION app.agent_kb_spaces() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT coalesce(array_agg(s.space_id), '{}') FROM public.hdk_spaces s
   WHERE app.actor_type() = 'agent' AND s.ai_visible
$$;
COMMENT ON FUNCTION app.agent_kb_spaces() IS 'Пространства, статьи которых видит AI-сотрудник: с признаком ai_visible (решение 0200, п. 2; миграция 0162 вместо правила 0199). Не агенту пусто';

CREATE OR REPLACE FUNCTION app.hdk_default_spaces() RETURNS void LANGUAGE sql AS
$$
  INSERT INTO public.hdk_spaces (space_id, code, max_audience, approval_policy, position, is_default, ai_visible) VALUES
    ('019ac000-0000-7000-8000-000000000001', 'help', 'public', '{"steps": 2, "self_publish": false, "final_roles": ["care"]}', 1, true, true),
    ('019ac000-0000-7000-8000-000000000002', 'clients', 'clients', '{"steps": 1, "self_publish": true}', 2, true, true),
    ('019ac000-0000-7000-8000-000000000003', 'internal', 'internal', '{"steps": 1, "self_publish": true}', 3, true, true)
  ON CONFLICT DO NOTHING;
  INSERT INTO public.hdk_space_translations (space_id, locale, name) VALUES
    ('019ac000-0000-7000-8000-000000000001', 'ru', 'Справка'),
    ('019ac000-0000-7000-8000-000000000001', 'uz', 'Ma''lumotnoma'),
    ('019ac000-0000-7000-8000-000000000001', 'en', 'Help'),
    ('019ac000-0000-7000-8000-000000000002', 'ru', 'Для клиентов'),
    ('019ac000-0000-7000-8000-000000000002', 'uz', 'Mijozlar uchun'),
    ('019ac000-0000-7000-8000-000000000002', 'en', 'For clients'),
    ('019ac000-0000-7000-8000-000000000003', 'ru', 'Внутреннее'),
    ('019ac000-0000-7000-8000-000000000003', 'uz', 'Ichki'),
    ('019ac000-0000-7000-8000-000000000003', 'en', 'Internal')
  ON CONFLICT DO NOTHING;
  INSERT INTO public.hdk_space_members (space_id, role, level)
  SELECT s.space_id, r.role, r.level
    FROM public.hdk_spaces s
   CROSS JOIN (VALUES ('agent_l1', 2), ('agent_l2', 4), ('care', 4), ('product', 1), ('admin', 5)) r(role, level)
   WHERE s.is_default
  ON CONFLICT DO NOTHING;
$$;
COMMENT ON FUNCTION app.hdk_default_spaces() IS 'Три пространства по умолчанию, их названия и уровни ролей; Справка с правилом в два шага (миграция 0161), все три открыты AI-сотруднику со сроком актуальности 180 суток (миграция 0162). Повторный вызов ничего не меняет';
