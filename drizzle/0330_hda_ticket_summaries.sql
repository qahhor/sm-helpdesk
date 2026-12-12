-- Помощник агента (веха CMP1-1, часть Б; решение владельца 0350, поправка 14.3 ТЗ).
--
-- hda_ticket_summaries: сводка переписки открытого обращения для сотрудника по кнопке "Сводка": что просит клиент,
-- что уже сделано, что открыто. Только для сотрудников: в переписку не попадает, клиент не видит ни одной строки.
-- Запрос ("готовится") ставит сотрудник, который ведёт обращения, от своего имени; текст и итог пишет фоновый процесс,
-- он же удаляет строки старше 24 часов. Сводка верна, пока не пришло новое публичное сообщение: число публичных
-- сообщений на момент запроса лежит в строке, страница показывает только сводку с тем же числом.
--
-- Цели журнала вызовов: сводка (ticket_summary) и перевод ответа агента на язык клиента (reply_translation, часть В).
SET LOCAL lock_timeout = '5s';

CREATE TABLE hda_ticket_summaries (
  summary_id     uuid        NOT NULL DEFAULT uuidv7(),
  org_id         uuid        NOT NULL,
  ticket_id      uuid        NOT NULL,
  message_count  integer     NOT NULL,
  locale         text        NOT NULL,
  status         text        NOT NULL DEFAULT 'pending',
  summary        jsonb,
  requested_by   uuid        NOT NULL,
  created_by     text,
  created_on     timestamptz NOT NULL DEFAULT now(),
  modified_by    text,
  modified_on    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hda_ticket_summaries_pk PRIMARY KEY (summary_id),
  CONSTRAINT hda_ticket_summaries_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations (org_id),
  CONSTRAINT hda_ticket_summaries_f2 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets (ticket_id),
  CONSTRAINT hda_ticket_summaries_f3 FOREIGN KEY (requested_by) REFERENCES auth."user" ("id"),
  CONSTRAINT hda_ticket_summaries_c1 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hda_ticket_summaries_c2 CHECK (status IN ('pending', 'ready', 'failed')),
  CONSTRAINT hda_ticket_summaries_c3 CHECK ((status = 'ready') = (summary IS NOT NULL)),
  CONSTRAINT hda_ticket_summaries_c4 CHECK (message_count >= 0)
);

CREATE UNIQUE INDEX hda_ticket_summaries_u1 ON hda_ticket_summaries (ticket_id, message_count, locale);
CREATE INDEX hda_ticket_summaries_i1 ON hda_ticket_summaries (org_id);
CREATE INDEX hda_ticket_summaries_i2 ON hda_ticket_summaries (requested_by);
CREATE INDEX hda_ticket_summaries_i3 ON hda_ticket_summaries (created_on);
COMMENT ON INDEX hda_ticket_summaries_u1 IS 'Одна сводка на состояние переписки и язык; внешний ключ обращения';
COMMENT ON INDEX hda_ticket_summaries_i1 IS 'Внешний ключ: организация';
COMMENT ON INDEX hda_ticket_summaries_i2 IS 'Внешний ключ: кто попросил сводку';
COMMENT ON INDEX hda_ticket_summaries_i3 IS 'Удаление строк старше 24 часов';

COMMENT ON TABLE hda_ticket_summaries IS 'Сводка переписки обращения для сотрудника (CMP1-1, решение 0350). Не переписка: клиент не видит, строки живут 24 часа';
COMMENT ON COLUMN hda_ticket_summaries.summary_id IS 'Идентификатор сводки';
COMMENT ON COLUMN hda_ticket_summaries.org_id IS 'Организация обращения';
COMMENT ON COLUMN hda_ticket_summaries.ticket_id IS 'Обращение';
COMMENT ON COLUMN hda_ticket_summaries.message_count IS 'Число публичных сообщений на момент запроса: новое сообщение делает сводку устаревшей';
COMMENT ON COLUMN hda_ticket_summaries.locale IS 'Язык сводки: язык интерфейса сотрудника';
COMMENT ON COLUMN hda_ticket_summaries.status IS 'pending (готовится), ready (сводка готова), failed (не получилась)';
COMMENT ON COLUMN hda_ticket_summaries.summary IS 'Сводка: asks (что просит клиент), done (что сделано), open (что открыто). Только для сотрудника, с пометкой "AI, не проверено"';
COMMENT ON COLUMN hda_ticket_summaries.requested_by IS 'Сотрудник, нажавший "Сводка"';
COMMENT ON COLUMN hda_ticket_summaries.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hda_ticket_summaries.created_on IS 'Когда попросили сводку. Через 24 часа строка удаляется';
COMMENT ON COLUMN hda_ticket_summaries.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hda_ticket_summaries.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hda_ticket_summaries_c3 ON hda_ticket_summaries IS 'Текст есть ровно у готовой сводки';

CREATE TRIGGER t_hda_ticket_summaries_stamp
  BEFORE INSERT OR UPDATE ON hda_ticket_summaries
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hda_ticket_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE hda_ticket_summaries FORCE ROW LEVEL SECURITY;
-- Чтение: сотрудник и система, и только сводки обращений, которые актор видит (подзапрос идёт под политиками hdt_tickets).
CREATE POLICY hda_ticket_summaries_internal_select ON hda_ticket_summaries FOR SELECT TO hub_app
  USING (app.is_internal() AND EXISTS (SELECT 1 FROM hdt_tickets t WHERE t.ticket_id = hda_ticket_summaries.ticket_id));
CREATE POLICY hda_ticket_summaries_staff_insert ON hda_ticket_summaries FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1', 'agent_l2', 'care', 'admin')
              AND requested_by::text = app.user_id() AND status = 'pending' AND summary IS NULL
              AND EXISTS (SELECT 1 FROM hdt_tickets t WHERE t.ticket_id = hda_ticket_summaries.ticket_id AND t.org_id = hda_ticket_summaries.org_id));
CREATE POLICY hda_ticket_summaries_system_update ON hda_ticket_summaries FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hda_ticket_summaries_system_delete ON hda_ticket_summaries FOR DELETE TO hub_app USING (app.actor_type() = 'system');
COMMENT ON POLICY hda_ticket_summaries_internal_select ON hda_ticket_summaries IS 'Сводки читают сотрудники и система, только по видимым им обращениям. Клиент не читает';
COMMENT ON POLICY hda_ticket_summaries_staff_insert ON hda_ticket_summaries IS 'Запрос сводки ставит сотрудник, который ведёт обращения, от своего имени и без текста';
COMMENT ON POLICY hda_ticket_summaries_system_update ON hda_ticket_summaries IS 'Текст сводки и итог пишет фоновый процесс';
COMMENT ON POLICY hda_ticket_summaries_system_delete ON hda_ticket_summaries IS 'Строки старше 24 часов удаляет фоновый процесс';
GRANT SELECT, INSERT, UPDATE, DELETE ON hda_ticket_summaries TO hub_app;

ALTER TABLE hda_runs DROP CONSTRAINT hda_runs_c1;
ALTER TABLE hda_runs ADD CONSTRAINT hda_runs_c1 CHECK (purpose IN (
  'solution_draft', 'translation', 'idea_translation', 'first_line', 'triage', 'message_translation', 'thanks',
  'problem_translation', 'announcement_translation', 'candidate', 'kb_answer', 'kb_answer_public', 'kb_quality',
  'kb_article_draft', 'kb_release_draft', 'ticket_summary', 'reply_translation'
)) NOT VALID;
