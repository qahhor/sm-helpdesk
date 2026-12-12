-- EXT1-5: линия и роль "Продажи" (план docs/plans/EXT1-5.md, решение 0348; ответы владельца 12.12.2026).
-- 1. Новая роль сотрудника sales и новая линия обращений sales: ограничения ролей и линий расширяются. CHECK к
--    существующим таблицам ставится NOT VALID, проверка прежних строк в 0329 (решение 0244, B-M1).
-- 2. Роль продаж ведёт только обращения линии продаж: берёт, отвечает, меняет статус, передаёт поддержке (на первую
--    линию). Обращения поддержки она видит (история обращений организации, ответ владельца 3), но не меняет: триггер
--    hdt_tickets_staff_guard и ограничивающая политика сообщений. Обращения продаж из ролей поддержки ведут только
--    Customer Care и администратор; первая и вторая линия могут передать обращение в продажи.
-- 3. Справка: роль продаж читает все три пространства по умолчанию (уровень 1), то есть и внутреннюю справку.
--    Строки уровней пишутся под временной политикой для владельца (как 0163, решение 0220), журнал kb.level_changed.

SET LOCAL lock_timeout = '5s';

-- 1. Роли и линии.
ALTER TABLE hdu_staff DROP CONSTRAINT hdu_staff_c1;
ALTER TABLE hdu_staff ADD CONSTRAINT hdu_staff_c1 CHECK (role IN ('agent_l1', 'agent_l2', 'care', 'product', 'admin', 'agent_bot', 'sales')) NOT VALID;
ALTER TABLE hdu_invitations DROP CONSTRAINT hdu_invitations_c1;
ALTER TABLE hdu_invitations ADD CONSTRAINT hdu_invitations_c1 CHECK (
    (org_id IS NOT NULL AND role IN ('client_user', 'client_admin'))
    OR (org_id IS NULL AND role IN ('agent_l1', 'agent_l2', 'care', 'product', 'admin', 'sales'))
  ) NOT VALID;
ALTER TABLE hdk_space_members DROP CONSTRAINT hdk_space_members_c2;
ALTER TABLE hdk_space_members ADD CONSTRAINT hdk_space_members_c2 CHECK (role IS NULL OR role IN ('agent_l1', 'agent_l2', 'care', 'product', 'admin', 'sales')) NOT VALID;
ALTER TABLE hdt_tickets DROP CONSTRAINT hdt_tickets_c6;
ALTER TABLE hdt_tickets ADD CONSTRAINT hdt_tickets_c6 CHECK (queue IN ('l1', 'l2', 'care', 'sales')) NOT VALID;
ALTER TABLE hdt_ticket_line_transfers DROP CONSTRAINT hdt_ticket_line_transfers_c1;
ALTER TABLE hdt_ticket_line_transfers ADD CONSTRAINT hdt_ticket_line_transfers_c1
  CHECK (from_line IN ('l1', 'l2', 'care', 'sales') AND to_line IN ('l1', 'l2', 'care', 'sales') AND from_line <> to_line) NOT VALID;
-- Передача в продажи и из продаж идёт с пояснением, как возврат на первую линию: причина и "что проверено"
-- остаются у передачи на вторую линию. Срок "взять в работу" ставится и передаче в продажи (срок первого ответа продаж).
ALTER TABLE hdt_ticket_line_transfers DROP CONSTRAINT hdt_ticket_line_transfers_c2;
ALTER TABLE hdt_ticket_line_transfers ADD CONSTRAINT hdt_ticket_line_transfers_c2 CHECK (
    (to_line = 'l1' AND explanation IS NOT NULL AND char_length(explanation) BETWEEN 1 AND 2000)
    OR (to_line = 'sales' AND explanation IS NOT NULL AND char_length(explanation) BETWEEN 1 AND 2000 AND pickup_due_on IS NOT NULL)
    OR (to_line NOT IN ('l1', 'sales')
        AND reason_code IN ('needs_client_data', 'suspected_bug', 'client_configuration', 'data_fix', 'not_in_playbook', 'other')
        AND char_length(checked) BETWEEN 1 AND 2000 AND char_length(needed) BETWEEN 1 AND 2000 AND pickup_due_on IS NOT NULL)
  ) NOT VALID;
ALTER TABLE hdh_account_profiles DROP CONSTRAINT hdh_account_profiles_c2;
ALTER TABLE hdh_account_profiles ADD CONSTRAINT hdh_account_profiles_c2 CHECK (queue IN ('l1', 'l2', 'care', 'sales')) NOT VALID;

-- 2. Права на обращения.
CREATE OR REPLACE FUNCTION app.staff_can_write_tickets() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1', 'agent_l2', 'care', 'admin', 'sales')) $$;
COMMENT ON FUNCTION app.staff_can_write_tickets() IS 'Истина для системы и сотрудника, который ведёт обращения: все роли, кроме product. Роль sales только обращения линии продаж (триггер hdt_tickets_staff_guard, политика hdt_ticket_messages_sales_line)';

CREATE OR REPLACE FUNCTION app.hdt_tickets_staff_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  development CONSTANT boolean := app.staff_role() IN ('agent_l2', 'care', 'admin');
  binding CONSTANT boolean := NEW.org_id IS DISTINCT FROM OLD.org_id
    AND OLD.org_id = app.service_org_id() AND NEW.org_id <> app.service_org_id()
    AND app.staff_role() IN ('agent_l1', 'agent_l2', 'care', 'admin', 'sales');
BEGIN
  IF app.actor_type() <> 'staff' THEN
    RETURN NEW;
  END IF;
  -- Линия продаж (EXT1-5, решение 0348): роль продаж меняет только обращения продаж, первая и вторая линия обращения
  -- продаж не меняют (передать в продажи своё обращение могут).
  IF app.staff_role() = 'sales' AND OLD.queue <> 'sales' THEN
    RAISE EXCEPTION 'Обращение: роль продаж ведёт только обращения линии продаж' USING ERRCODE = '42501';
  END IF;
  IF app.staff_role() IN ('agent_l1', 'agent_l2') AND OLD.queue = 'sales' THEN
    RAISE EXCEPTION 'Обращение: обращения линии продаж ведут продажи, care и admin' USING ERRCODE = '42501';
  END IF;
  IF (NEW.org_id IS DISTINCT FROM OLD.org_id AND NOT binding) OR NEW.author_id IS DISTINCT FROM OLD.author_id OR NEW.number IS DISTINCT FROM OLD.number
     OR NEW.created_on IS DISTINCT FROM OLD.created_on OR NEW.source IS DISTINCT FROM OLD.source
     OR NEW.csat_score IS DISTINCT FROM OLD.csat_score OR NEW.csat_reason IS DISTINCT FROM OLD.csat_reason
     OR NEW.csat_comment IS DISTINCT FROM OLD.csat_comment OR NEW.last_client_message_on IS DISTINCT FROM OLD.last_client_message_on
     OR (NEW.client_waiting_since IS DISTINCT FROM OLD.client_waiting_since AND NEW.client_waiting_since IS NOT NULL) THEN
    RAISE EXCEPTION 'Обращение: сотруднику менять эти поля нельзя' USING ERRCODE = '42501';
  END IF;
  IF OLD.merged_into_id IS NOT NULL AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.merged_into_id IS DISTINCT FROM OLD.merged_into_id) THEN
    RAISE EXCEPTION 'Обращение: объединённое обращение закрыто навсегда, статус не меняется' USING ERRCODE = '42501';
  END IF;
  IF NEW.status = 'in_development' AND OLD.status IS DISTINCT FROM 'in_development' AND NOT development THEN
    RAISE EXCEPTION 'Обращение: "В разработке" ставят вторая линия, care и admin' USING ERRCODE = '42501';
  END IF;
  IF OLD.queue IN ('l2', 'care') AND NEW.queue IS DISTINCT FROM OLD.queue AND NOT development THEN
    RAISE EXCEPTION 'Обращение: со второй линии на первую линию возвращают вторая линия, care и admin' USING ERRCODE = '42501';
  END IF;
  -- Письмо из "Неопознанных" ("Это не клиент", "Спам") закрывается из любого статуса ролями, которые ведут обращения.
  IF NEW.status = 'closed' AND OLD.status NOT IN ('resolved', 'closed') AND NEW.merged_into_id IS NULL
     AND NOT (OLD.org_id = app.service_org_id() AND NEW.org_id = app.service_org_id()
              AND app.staff_role() IN ('agent_l1', 'agent_l2', 'care', 'admin', 'sales')) THEN
    RAISE EXCEPTION 'Обращение: сотрудник закрывает только решённое обращение' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdt_tickets_staff_guard() IS
  'Триггер: сотрудник не меняет организацию (кроме привязки из "Неопознанных"), автора, номер, канал, оценку и колонки клиента, статус объединённого; "В разработке" и возврат со второй линии только agent_l2, care, admin; закрывает только решённое, кроме письма из "Неопознанных"; роль sales только обращения линии продаж, agent_l1 и agent_l2 их не меняют';

-- Ответ в обращении: роль продаж пишет только в обращения продаж, первая и вторая линия не пишут в них. Политика
-- ограничивающая: она только сужает прежние права, другим ролям ничего не меняет.
CREATE POLICY hdt_ticket_messages_sales_line ON hdt_ticket_messages AS RESTRICTIVE FOR INSERT TO hub_app
  WITH CHECK (
    app.actor_type() <> 'staff'
    OR app.staff_role() NOT IN ('sales', 'agent_l1', 'agent_l2')
    OR (app.staff_role() = 'sales') = EXISTS (SELECT 1 FROM hdt_tickets t WHERE t.ticket_id = hdt_ticket_messages.ticket_id AND t.queue = 'sales')
  );
COMMENT ON POLICY hdt_ticket_messages_sales_line ON hdt_ticket_messages IS
  'EXT1-5 (решение 0348): роль sales отвечает только в обращениях линии продаж, agent_l1 и agent_l2 в них не отвечают';

-- Передачу поддержке (на первую линию) записывает и роль продаж.
DROP POLICY hdt_ticket_line_transfers_staff_insert ON hdt_ticket_line_transfers;
CREATE POLICY hdt_ticket_line_transfers_staff_insert ON hdt_ticket_line_transfers FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_can_write_tickets() AND (to_line <> 'l1' OR app.staff_role() IN ('agent_l2', 'care', 'admin', 'sales')));
COMMENT ON POLICY hdt_ticket_line_transfers_staff_insert ON hdt_ticket_line_transfers IS
  'Передачу на другую линию записывает сотрудник, который ведёт обращения; возврат на первую только agent_l2, care, admin и продажи (обращение продаж поддержке)';

-- 3. Справка: уровень 1 роли продаж в пространствах по умолчанию.
-- Под FORCE RLS у владельца нет политик: без временных политик выборка пространств молча пуста (память миграций, 0343).
CREATE POLICY hdk_spaces_owner_migrate ON hdk_spaces FOR SELECT TO hub_owner USING (is_default);
CREATE POLICY hdk_space_members_owner_migrate ON hdk_space_members FOR INSERT TO hub_owner WITH CHECK (role = 'sales' AND level = 1);
CREATE POLICY hdk_space_members_owner_migrate_select ON hdk_space_members FOR SELECT TO hub_owner USING (role = 'sales');
CREATE POLICY hdc_audit_log_owner_migrate ON hdc_audit_log FOR INSERT TO hub_owner
  WITH CHECK (actor_type = 'system' AND actor_id IS NULL AND action = 'kb.level_changed');

WITH added AS (
  INSERT INTO hdk_space_members (space_id, role, level)
  SELECT s.space_id, 'sales', 1 FROM hdk_spaces s WHERE s.is_default
  ON CONFLICT DO NOTHING
  RETURNING space_id
)
INSERT INTO hdc_audit_log (actor_type, actor_id, action, object_type, object_id, diff)
SELECT 'system', NULL, 'kb.level_changed', 'kb_space', a.space_id::text,
       jsonb_build_object('code', s.code, 'role', 'sales', 'from', NULL, 'to', 1, 'migration', '0328')
  FROM added a JOIN hdk_spaces s ON s.space_id = a.space_id
 ORDER BY s.code;

DROP POLICY hdc_audit_log_owner_migrate ON hdc_audit_log;
DROP POLICY hdk_space_members_owner_migrate ON hdk_space_members;
DROP POLICY hdk_space_members_owner_migrate_select ON hdk_space_members;
DROP POLICY hdk_spaces_owner_migrate ON hdk_spaces;

-- Пространства по умолчанию для набора тестов и чистой базы: те же уровни, что DEFAULT_ROLE_LEVELS в pref.ts.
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
    JOIN (VALUES ('help', 'agent_l1', 2), ('help', 'agent_l2', 3), ('help', 'care', 4), ('help', 'product', 3), ('help', 'admin', 5), ('help', 'sales', 1),
                 ('clients', 'agent_l1', 2), ('clients', 'agent_l2', 4), ('clients', 'care', 4), ('clients', 'product', 3), ('clients', 'admin', 5), ('clients', 'sales', 1),
                 ('internal', 'agent_l1', 2), ('internal', 'agent_l2', 4), ('internal', 'care', 4), ('internal', 'product', 1), ('internal', 'admin', 5), ('internal', 'sales', 1)
         ) r(code, role, level) ON r.code = s.code
   WHERE s.is_default
  ON CONFLICT DO NOTHING;
$$;
COMMENT ON FUNCTION app.hdk_default_spaces() IS 'Три пространства по умолчанию, их названия и уровни ролей по ТЗ 18.5, вариант Б решения 0220 (agent_l1 во "Внутреннем" автор), продажи читают все три (EXT1-5, решение 0348); Справка с правилом в два шага, все три открыты AI-сотруднику. Повторный вызов ничего не меняет';
