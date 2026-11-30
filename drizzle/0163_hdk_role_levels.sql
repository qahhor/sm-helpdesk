-- Уровни ролей по таблице 18.5 (веха K2, задача 3; ТЗ 18.5 строки 4229-4236; решение владельца 0220, пункт 2;
-- docs/decisions/0211). Вариант Б: всё по 18.5, но agent_l1 во "Внутреннем" остаётся автором (2). От уровней K0
-- (одинаковых во всех пространствах, решение 0188, пункт 4) меняются три записи ролей пространств по умолчанию:
--   Справка: agent_l2 4 -> 3 (рецензент технической точности, публикует Customer Care, решение 80 ТЗ),
--            product 1 -> 3 (пишет и рецензирует);
--   Для клиентов: product 1 -> 3.
-- Запись меняется, только если в ней значение K0: уровень, который администратор уже изменил, остаётся. Личные
-- записи и пространства, созданные администратором, не трогаются. По каждой изменённой записи строка журнала
-- kb.level_changed от системы и одна строка kb.role_levels_migrated с числами изменённых и оставленных записей.
--
-- Под FORCE ROW LEVEL SECURITY у владельца нет политик изменения уровней и записи журнала, а снимать принуждение
-- миграциям нельзя (tests/unit/migrations-force-rls.test.ts). Уровни пишет перезапись колонки (как 0161, 0165), триггер
-- hdk_space_members_guard при ней не вызывается: запись роли admin в список не входит. Журнал пишет временная политика
-- hdc_audit_log_owner_migrate только на вставку строк этих двух действий от системы; она создаётся и снимается в этой
-- транзакции, другие сеансы её не видят, набор политик до и после тот же (как в 0150, решение 0220, пункт 1).

SET LOCAL lock_timeout = '5s';

-- Переход от K0: пространство, роль, уровень K0, уровень 18.5.
CREATE TEMP TABLE hdk_level_moves ON COMMIT DROP AS
SELECT m.member_id, s.space_id, s.code, m.role, m.level::integer AS from_level, v.to_level, m.level = v.k0_level AS applies
  FROM (VALUES ('help', 'agent_l2', 4, 3),
               ('help', 'product', 1, 3),
               ('clients', 'product', 1, 3)) v(code, role, k0_level, to_level)
  JOIN public.hdk_spaces s ON s.code = v.code AND s.is_default
  JOIN public.hdk_space_members m ON m.space_id = s.space_id AND m.role = v.role;
-- Конец перехода

CREATE FUNCTION pg_temp.hdk_level_after(member uuid, level smallint) RETURNS smallint LANGUAGE sql STABLE AS
$$ SELECT coalesce((SELECT x.to_level::smallint FROM pg_temp.hdk_level_moves x WHERE x.member_id = member AND x.applies), level) $$;
ALTER TABLE hdk_space_members ALTER COLUMN level TYPE smallint USING (pg_temp.hdk_level_after(member_id, level));
DROP FUNCTION pg_temp.hdk_level_after(uuid, smallint);

CREATE POLICY hdc_audit_log_owner_migrate ON hdc_audit_log FOR INSERT TO hub_owner
  WITH CHECK (actor_type = 'system' AND actor_id IS NULL AND action IN ('kb.level_changed', 'kb.role_levels_migrated'));

INSERT INTO hdc_audit_log (actor_type, actor_id, action, object_type, object_id, diff)
SELECT 'system', NULL, 'kb.level_changed', 'kb_space', x.space_id::text,
       jsonb_build_object('code', x.code, 'role', x.role, 'from', x.from_level, 'to', x.to_level, 'migration', '0163')
  FROM pg_temp.hdk_level_moves x
 WHERE x.applies
 ORDER BY x.code, x.role;

INSERT INTO hdc_audit_log (actor_type, actor_id, action, object_type, object_id, diff)
SELECT 'system', NULL, 'kb.role_levels_migrated', 'kb_space', NULL,
       jsonb_build_object('variant', 'B', 'changed', count(*) FILTER (WHERE x.applies), 'kept', count(*) FILTER (WHERE NOT x.applies))
  FROM pg_temp.hdk_level_moves x;

DROP POLICY hdc_audit_log_owner_migrate ON hdc_audit_log;

-- Пространства по умолчанию для набора тестов и чистой базы: уровни 18.5 (вариант Б). Те же числа в DEFAULT_ROLE_LEVELS
-- (src/modules/hdk/pref.ts, tests/unit/kb-default-levels.test.ts).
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
    JOIN (VALUES ('help', 'agent_l1', 2), ('help', 'agent_l2', 3), ('help', 'care', 4), ('help', 'product', 3), ('help', 'admin', 5),
                 ('clients', 'agent_l1', 2), ('clients', 'agent_l2', 4), ('clients', 'care', 4), ('clients', 'product', 3), ('clients', 'admin', 5),
                 ('internal', 'agent_l1', 2), ('internal', 'agent_l2', 4), ('internal', 'care', 4), ('internal', 'product', 1), ('internal', 'admin', 5)
         ) r(code, role, level) ON r.code = s.code
   WHERE s.is_default
  ON CONFLICT DO NOTHING;
$$;
COMMENT ON FUNCTION app.hdk_default_spaces() IS 'Три пространства по умолчанию, их названия и уровни ролей по ТЗ 18.5, вариант Б решения 0220 (agent_l1 во "Внутреннем" автор); Справка с правилом в два шага, все три открыты AI-сотруднику. Повторный вызов ничего не меняет';
