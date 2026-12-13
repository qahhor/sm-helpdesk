-- Свободные ответы помощника в режиме "тень" (решение 0450, план HG1, шаг HG1-3).
--
-- Модель пишет ответ своими словами по найденным источникам, код проверяет его (checkFreeAnswer). В режиме "тень"
-- клиент получает обычный ответ первой линии, а свободный ответ видит только сотрудник на странице обращения и
-- отмечает "верно" или "неверно". Эти отметки - ворота для перехода в режим "пилот" (решение 0450, раздел "Защита").
-- Строку пишет фоновый процесс одним разом, уже с итогом проверок; сотрудник меняет только отметку; клиент не видит
-- ни одной строки. Строки живут 90 дней: удаляет фоновый процесс.
--
-- Своя цель вызова free_answer в журнале hda_runs: расходы и итоги свободных ответов видны отдельно от first_line.
-- Список целей повторяет 0342 и добавляет новую; прежние строки проверены 0343, поэтому NOT VALID.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hda_runs DROP CONSTRAINT hda_runs_c1;
ALTER TABLE hda_runs ADD CONSTRAINT hda_runs_c1 CHECK (purpose IN (
  'solution_draft', 'translation', 'idea_translation', 'first_line', 'triage', 'message_translation', 'thanks',
  'problem_translation', 'announcement_translation', 'candidate', 'kb_answer', 'kb_answer_public', 'kb_quality',
  'kb_article_draft', 'kb_release_draft', 'ticket_summary', 'reply_translation', 'idea_explanation', 'free_answer'
)) NOT VALID;
COMMENT ON COLUMN hda_runs.purpose IS 'Цель вызова: solution_draft, translation, idea_translation, idea_explanation (черновик объяснения выбора идеи месяца), first_line (ответ и разбор первой линии одним вызовом), triage (только разбор), message_translation (перевод сообщения клиента), thanks (благодарность), problem_translation и announcement_translation (переводы публичных текстов), candidate (кандидат в решение), kb_answer (ответ по справке клиенту), kb_answer_public (ответ по справке посетителю, свой месячный предел), kb_quality (проверка качества статьи), kb_article_draft (черновик статьи с Claude), kb_release_draft (черновик релиза), ticket_summary и reply_translation (помощник агента, CMP1-1), free_answer (свободный ответ помощника по источникам, решение 0450)';

CREATE TABLE hda_free_answers (
  free_answer_id  uuid        NOT NULL DEFAULT uuidv7(),
  org_id          uuid        NOT NULL,
  ticket_id       uuid        NOT NULL,
  run_id          uuid,
  mode            text        NOT NULL,
  locale          text        NOT NULL,
  status          text        NOT NULL,
  answer_text     text,
  sources         jsonb       NOT NULL DEFAULT '[]'::jsonb,
  issues          jsonb       NOT NULL DEFAULT '[]'::jsonb,
  verdict         text,
  verdict_by      uuid,
  verdict_on      timestamptz,
  created_by      text,
  created_on      timestamptz NOT NULL DEFAULT now(),
  modified_by     text,
  modified_on     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hda_free_answers_pk PRIMARY KEY (free_answer_id),
  CONSTRAINT hda_free_answers_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations (org_id),
  CONSTRAINT hda_free_answers_f2 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets (ticket_id),
  CONSTRAINT hda_free_answers_f3 FOREIGN KEY (run_id) REFERENCES hda_runs (run_id) ON DELETE SET NULL,
  CONSTRAINT hda_free_answers_f4 FOREIGN KEY (verdict_by) REFERENCES auth."user" ("id"),
  CONSTRAINT hda_free_answers_c1 CHECK (mode IN ('shadow')),
  CONSTRAINT hda_free_answers_c2 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hda_free_answers_c3 CHECK (status IN ('passed', 'rejected', 'declined', 'failed')),
  CONSTRAINT hda_free_answers_c4 CHECK ((status IN ('passed', 'rejected')) = (answer_text IS NOT NULL)),
  CONSTRAINT hda_free_answers_c5 CHECK (answer_text IS NULL OR char_length(answer_text) BETWEEN 1 AND 4000),
  CONSTRAINT hda_free_answers_c6 CHECK (verdict IS NULL OR verdict IN ('correct', 'wrong')),
  CONSTRAINT hda_free_answers_c7 CHECK ((verdict IS NULL) = (verdict_by IS NULL) AND (verdict IS NULL) = (verdict_on IS NULL)),
  CONSTRAINT hda_free_answers_c8 CHECK (verdict IS NULL OR answer_text IS NOT NULL)
);

CREATE INDEX hda_free_answers_i1 ON hda_free_answers (org_id);
CREATE INDEX hda_free_answers_i2 ON hda_free_answers (ticket_id, created_on);
CREATE INDEX hda_free_answers_i3 ON hda_free_answers (run_id);
CREATE INDEX hda_free_answers_i4 ON hda_free_answers (verdict_by);
CREATE INDEX hda_free_answers_i5 ON hda_free_answers (created_on);
COMMENT ON INDEX hda_free_answers_i1 IS 'Внешний ключ: организация';
COMMENT ON INDEX hda_free_answers_i2 IS 'Внешний ключ: обращение; последний ответ обращения';
COMMENT ON INDEX hda_free_answers_i3 IS 'Внешний ключ: вызов модели';
COMMENT ON INDEX hda_free_answers_i4 IS 'Внешний ключ: кто поставил отметку';
COMMENT ON INDEX hda_free_answers_i5 IS 'Удаление строк старше 90 дней';

COMMENT ON TABLE hda_free_answers IS 'Свободный ответ помощника по найденным источникам в режиме "тень" (решение 0450). Клиент не видит; сотрудник отмечает верно или неверно';
COMMENT ON COLUMN hda_free_answers.free_answer_id IS 'Идентификатор свободного ответа';
COMMENT ON COLUMN hda_free_answers.org_id IS 'Организация обращения';
COMMENT ON COLUMN hda_free_answers.ticket_id IS 'Обращение, на которое помощник ответил бы';
COMMENT ON COLUMN hda_free_answers.run_id IS 'Вызов модели в журнале hda_runs (без текста); пусто, если вызова не было';
COMMENT ON COLUMN hda_free_answers.mode IS 'Режим, в котором получен ответ: shadow (видит только сотрудник)';
COMMENT ON COLUMN hda_free_answers.locale IS 'Язык обращения и ответа';
COMMENT ON COLUMN hda_free_answers.status IS 'passed (проверки пройдены), rejected (проверка кодом отклонила), declined (модель сказала, что по источникам ответа нет), failed (вызов не получился или исчерпан предел)';
COMMENT ON COLUMN hda_free_answers.answer_text IS 'Текст ответа модели со ссылками [n] на источники; есть только у passed и rejected';
COMMENT ON COLUMN hda_free_answers.sources IS 'Источники, которые получила модель: номер, вид, идентификатор, номер статьи, заголовок';
COMMENT ON COLUMN hda_free_answers.issues IS 'Нарушения проверки кодом: вид и короткий образец';
COMMENT ON COLUMN hda_free_answers.verdict IS 'Отметка сотрудника: correct (верно) или wrong (неверно)';
COMMENT ON COLUMN hda_free_answers.verdict_by IS 'Кто поставил отметку';
COMMENT ON COLUMN hda_free_answers.verdict_on IS 'Когда поставлена отметка';
COMMENT ON COLUMN hda_free_answers.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hda_free_answers.created_on IS 'Когда получен ответ. Через 90 дней строка удаляется';
COMMENT ON COLUMN hda_free_answers.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hda_free_answers.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hda_free_answers_c4 ON hda_free_answers IS 'Текст есть ровно у ответа, который модель написала';
COMMENT ON CONSTRAINT hda_free_answers_c8 ON hda_free_answers IS 'Отметить можно только написанный ответ';

CREATE TRIGGER t_hda_free_answers_stamp
  BEFORE INSERT OR UPDATE ON hda_free_answers
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hda_free_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE hda_free_answers FORCE ROW LEVEL SECURITY;
CREATE POLICY hda_free_answers_select ON hda_free_answers FOR SELECT TO hub_app
  USING (app.actor_type() = 'system'
         OR (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1', 'agent_l2', 'care', 'admin')
             AND EXISTS (SELECT 1 FROM hdt_tickets t WHERE t.ticket_id = hda_free_answers.ticket_id)));
CREATE POLICY hda_free_answers_system_insert ON hda_free_answers FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'system' AND verdict IS NULL);
CREATE POLICY hda_free_answers_staff_verdict ON hda_free_answers FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('agent_l1', 'agent_l2', 'care', 'admin')
         AND EXISTS (SELECT 1 FROM hdt_tickets t WHERE t.ticket_id = hda_free_answers.ticket_id))
  WITH CHECK (app.actor_type() = 'staff' AND verdict_by::text = app.user_id());
CREATE POLICY hda_free_answers_system_delete ON hda_free_answers FOR DELETE TO hub_app USING (app.actor_type() = 'system');
COMMENT ON POLICY hda_free_answers_select ON hda_free_answers IS 'Читают система и сотрудники, которые ведут обращения, по видимому им обращению. Клиент не читает';
COMMENT ON POLICY hda_free_answers_system_insert ON hda_free_answers IS 'Строку с итогом пишет фоновый процесс, без отметки';
COMMENT ON POLICY hda_free_answers_staff_verdict ON hda_free_answers IS 'Отметку ставит сотрудник, который ведёт обращения, от своего имени; менять можно только столбцы отметки (права на столбцы)';
COMMENT ON POLICY hda_free_answers_system_delete ON hda_free_answers IS 'Строки старше 90 дней удаляет фоновый процесс';
GRANT SELECT, INSERT, DELETE ON hda_free_answers TO hub_app;
GRANT UPDATE (verdict, verdict_by, verdict_on) ON hda_free_answers TO hub_app;
