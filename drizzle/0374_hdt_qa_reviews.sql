-- Проверка качества ответов сотрудника по чек-листу (план SQ1, шаг SQ1-5; решения 0420 и 0425).
--
-- hdt_qa_reviews: проверка одного обращения одного сотрудника. Пять пунктов чек-листа по 0-2, отметка критической
-- ошибки, итог в процентах (критическая ошибка обнуляет итог; формулу держит ограничение), комментарий. Пишут
-- Customer Care и администратор от своего имени и не про себя; сотрудник читает свои проверки, care и администратор
-- все. Клиент, система и AI-сотрудник таблицу не читают.
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdt_qa_reviews (
  review_id   uuid        NOT NULL DEFAULT uuidv7(),
  ticket_id   uuid        NOT NULL,
  agent_id    uuid        NOT NULL,
  reviewer_id uuid        NOT NULL,
  understood  smallint    NOT NULL,
  correct     smallint    NOT NULL,
  clarity     smallint    NOT NULL,
  tone        smallint    NOT NULL,
  process     smallint    NOT NULL,
  critical    boolean     NOT NULL DEFAULT false,
  score       smallint    NOT NULL,
  comment     text,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_qa_reviews_pk PRIMARY KEY (review_id),
  CONSTRAINT hdt_qa_reviews_f1 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets (ticket_id) ON DELETE CASCADE,
  CONSTRAINT hdt_qa_reviews_f2 FOREIGN KEY (agent_id) REFERENCES auth."user" ("id"),
  CONSTRAINT hdt_qa_reviews_f3 FOREIGN KEY (reviewer_id) REFERENCES auth."user" ("id"),
  CONSTRAINT hdt_qa_reviews_u1 UNIQUE (ticket_id, agent_id),
  CONSTRAINT hdt_qa_reviews_c1 CHECK (understood BETWEEN 0 AND 2 AND correct BETWEEN 0 AND 2 AND clarity BETWEEN 0 AND 2 AND tone BETWEEN 0 AND 2 AND process BETWEEN 0 AND 2),
  CONSTRAINT hdt_qa_reviews_c2 CHECK (score = CASE WHEN critical THEN 0 ELSE (understood + correct + clarity + tone + process) * 10 END),
  CONSTRAINT hdt_qa_reviews_c3 CHECK (comment IS NULL OR char_length(comment) BETWEEN 1 AND 2000),
  CONSTRAINT hdt_qa_reviews_c4 CHECK (agent_id <> reviewer_id)
);

CREATE INDEX hdt_qa_reviews_i1 ON hdt_qa_reviews (agent_id, created_on DESC);
CREATE INDEX hdt_qa_reviews_i2 ON hdt_qa_reviews (reviewer_id);
CREATE INDEX hdt_qa_reviews_i3 ON hdt_qa_reviews (created_on);

COMMENT ON TABLE hdt_qa_reviews IS 'Проверка качества ответов сотрудника по чек-листу (план SQ1, решение 0425): одна на обращение и сотрудника';
COMMENT ON COLUMN hdt_qa_reviews.review_id IS 'Идентификатор проверки';
COMMENT ON COLUMN hdt_qa_reviews.ticket_id IS 'Проверенное обращение';
COMMENT ON COLUMN hdt_qa_reviews.agent_id IS 'Чьи ответы проверены';
COMMENT ON COLUMN hdt_qa_reviews.reviewer_id IS 'Кто проверил: Customer Care или администратор';
COMMENT ON COLUMN hdt_qa_reviews.understood IS 'Понял вопрос и уточнил нужное: 0 нет, 1 частично, 2 да';
COMMENT ON COLUMN hdt_qa_reviews.correct IS 'Решение верное и полное: 0-2';
COMMENT ON COLUMN hdt_qa_reviews.clarity IS 'Понятно и по шагам, без жаргона: 0-2';
COMMENT ON COLUMN hdt_qa_reviews.tone IS 'Вежливо и в голосе Smartup: 0-2';
COMMENT ON COLUMN hdt_qa_reviews.process IS 'Процесс соблюдён (статус, модуль, ссылка на решение): 0-2';
COMMENT ON COLUMN hdt_qa_reviews.critical IS 'Критическая ошибка (неверные данные клиенту, нарушение безопасности): итог 0';
COMMENT ON COLUMN hdt_qa_reviews.score IS 'Итог в процентах: сумма пунктов x 10, при критической ошибке 0';
COMMENT ON COLUMN hdt_qa_reviews.comment IS 'Комментарий проверяющего для сотрудника';
COMMENT ON COLUMN hdt_qa_reviews.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdt_qa_reviews.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdt_qa_reviews.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdt_qa_reviews.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdt_qa_reviews_c2 ON hdt_qa_reviews IS 'Итог считается из пунктов, критическая ошибка обнуляет его';
COMMENT ON CONSTRAINT hdt_qa_reviews_c4 ON hdt_qa_reviews IS 'Свои ответы не проверяют';

CREATE TRIGGER t_hdt_qa_reviews_stamp
  BEFORE INSERT OR UPDATE ON hdt_qa_reviews
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdt_qa_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_qa_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_qa_reviews_reviewer_select ON hdt_qa_reviews FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care', 'admin'));
CREATE POLICY hdt_qa_reviews_own_select ON hdt_qa_reviews FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND agent_id = app.user_uuid());
CREATE POLICY hdt_qa_reviews_reviewer_insert ON hdt_qa_reviews FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('care', 'admin') AND reviewer_id = app.user_uuid());
CREATE POLICY hdt_qa_reviews_reviewer_update ON hdt_qa_reviews FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care', 'admin'))
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('care', 'admin') AND reviewer_id = app.user_uuid());
COMMENT ON POLICY hdt_qa_reviews_reviewer_select ON hdt_qa_reviews IS 'Проверки читают Customer Care и администратор';
COMMENT ON POLICY hdt_qa_reviews_own_select ON hdt_qa_reviews IS 'Сотрудник читает проверки своих ответов';
COMMENT ON POLICY hdt_qa_reviews_reviewer_insert ON hdt_qa_reviews IS 'Проверку пишут Customer Care и администратор от своего имени';
COMMENT ON POLICY hdt_qa_reviews_reviewer_update ON hdt_qa_reviews IS 'Проверку исправляют Customer Care и администратор, исправивший становится проверяющим';
GRANT SELECT, INSERT, UPDATE ON hdt_qa_reviews TO hub_app;
