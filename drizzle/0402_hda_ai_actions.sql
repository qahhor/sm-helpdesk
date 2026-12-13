-- Журнал действий помощника (решение 0450, FR-AI-20 в новой редакции; план HG1, шаг HG1-6, решение 0451).
--
-- Модель просит действие из белого списка, код выполняет его от имени автора обращения под его правами (RLS). Каждое
-- выполненное действие пишется сюда: какое действие, параметры без текста клиента (только номер обращения), исход и
-- сколько строк нашлось. Результат действия (текст) не хранится: он собирается кодом из данных портала и уходит модели
-- только как источник свободного ответа. В шаге HG1-6 действия только читают и выполняются в режиме "тень"; строка
-- привязана к свободному ответу и удаляется вместе с ним через 90 дней.

SET LOCAL lock_timeout = '5s';

CREATE TABLE hda_ai_actions (
  action_id       uuid        NOT NULL DEFAULT uuidv7(),
  org_id          uuid        NOT NULL,
  ticket_id       uuid        NOT NULL,
  free_answer_id  uuid,
  mode            text        NOT NULL,
  name            text        NOT NULL,
  params          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  outcome         text        NOT NULL,
  item_count      integer     NOT NULL DEFAULT 0,
  created_by      text,
  created_on      timestamptz NOT NULL DEFAULT now(),
  modified_by     text,
  modified_on     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hda_ai_actions_pk PRIMARY KEY (action_id),
  CONSTRAINT hda_ai_actions_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations (org_id),
  CONSTRAINT hda_ai_actions_f2 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets (ticket_id),
  CONSTRAINT hda_ai_actions_f3 FOREIGN KEY (free_answer_id) REFERENCES hda_free_answers (free_answer_id) ON DELETE CASCADE,
  CONSTRAINT hda_ai_actions_c1 CHECK (mode IN ('shadow')),
  CONSTRAINT hda_ai_actions_c2 CHECK (name IN ('ticket_status', 'open_tickets', 'known_problems', 'support_hours')),
  CONSTRAINT hda_ai_actions_c3 CHECK (outcome IN ('ok', 'empty', 'not_found', 'failed')),
  CONSTRAINT hda_ai_actions_c4 CHECK (item_count BETWEEN 0 AND 100),
  CONSTRAINT hda_ai_actions_c5 CHECK (jsonb_typeof(params) = 'object' AND (params - 'ticketNumber') = '{}'::jsonb),
  CONSTRAINT hda_ai_actions_c6 CHECK (mode <> 'shadow' OR free_answer_id IS NOT NULL)
);

CREATE INDEX hda_ai_actions_i1 ON hda_ai_actions (org_id);
CREATE INDEX hda_ai_actions_i2 ON hda_ai_actions (ticket_id, created_on);
CREATE INDEX hda_ai_actions_i3 ON hda_ai_actions (free_answer_id);
COMMENT ON INDEX hda_ai_actions_i1 IS 'Внешний ключ: организация';
COMMENT ON INDEX hda_ai_actions_i2 IS 'Внешний ключ: обращение; действия обращения по времени';
COMMENT ON INDEX hda_ai_actions_i3 IS 'Внешний ключ: свободный ответ';

COMMENT ON TABLE hda_ai_actions IS 'Действия помощника из белого списка (решение 0450, HG1-6): что выполнил код от имени клиента и с каким исходом. Клиент не видит';
COMMENT ON COLUMN hda_ai_actions.action_id IS 'Идентификатор действия';
COMMENT ON COLUMN hda_ai_actions.org_id IS 'Организация обращения';
COMMENT ON COLUMN hda_ai_actions.ticket_id IS 'Обращение, для ответа на которое выполнено действие';
COMMENT ON COLUMN hda_ai_actions.free_answer_id IS 'Свободный ответ, для которого выполнено действие; строка удаляется вместе с ним';
COMMENT ON COLUMN hda_ai_actions.mode IS 'Режим: shadow (результат видит только сотрудник)';
COMMENT ON COLUMN hda_ai_actions.name IS 'Действие: ticket_status (статус обращения по номеру), open_tickets (открытые обращения автора), known_problems (известные проблемы в работе), support_hours (часы работы поддержки)';
COMMENT ON COLUMN hda_ai_actions.params IS 'Параметры без текста клиента: только ticketNumber у статуса обращения';
COMMENT ON COLUMN hda_ai_actions.outcome IS 'ok (нашлось), empty (пусто), not_found (обращения нет среди видимых клиенту), failed (ошибка выполнения)';
COMMENT ON COLUMN hda_ai_actions.item_count IS 'Сколько строк вошло в результат';
COMMENT ON COLUMN hda_ai_actions.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hda_ai_actions.created_on IS 'Когда выполнено действие';
COMMENT ON COLUMN hda_ai_actions.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hda_ai_actions.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hda_ai_actions_c5 ON hda_ai_actions IS 'В параметрах нет текста клиента: разрешён только номер обращения';
COMMENT ON CONSTRAINT hda_ai_actions_c6 ON hda_ai_actions IS 'Действие режима "тень" всегда привязано к свободному ответу';

CREATE TRIGGER t_hda_ai_actions_stamp
  BEFORE INSERT OR UPDATE ON hda_ai_actions
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hda_ai_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE hda_ai_actions FORCE ROW LEVEL SECURITY;
CREATE POLICY hda_ai_actions_select ON hda_ai_actions FOR SELECT TO hub_app
  USING (app.actor_type() = 'system'
         OR (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1', 'agent_l2', 'care', 'admin')
             AND EXISTS (SELECT 1 FROM hdt_tickets t WHERE t.ticket_id = hda_ai_actions.ticket_id)));
CREATE POLICY hda_ai_actions_system_insert ON hda_ai_actions FOR INSERT TO hub_app WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hda_ai_actions_system_delete ON hda_ai_actions FOR DELETE TO hub_app USING (app.actor_type() = 'system');
COMMENT ON POLICY hda_ai_actions_select ON hda_ai_actions IS 'Читают система и сотрудники, которые ведут обращения, по видимому им обращению. Клиент не читает';
COMMENT ON POLICY hda_ai_actions_system_insert ON hda_ai_actions IS 'Строку пишет фоновый процесс вместе со свободным ответом';
COMMENT ON POLICY hda_ai_actions_system_delete ON hda_ai_actions IS 'Удаляет фоновый процесс (вместе со свободным ответом через 90 дней)';
GRANT SELECT, INSERT, DELETE ON hda_ai_actions TO hub_app;
