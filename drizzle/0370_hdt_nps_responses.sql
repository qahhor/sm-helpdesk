-- NPS: готовность клиента рекомендовать Smartup (план SQ1, шаг SQ1-1; решения 0420 и 0421).
--
-- hdt_nps_responses: одна строка на окно опроса участника организации. Строку создаёт клиент, когда отвечает или
-- откладывает опрос, и меняет её в том же окне (второе откладывание, ответ после откладывания). Ответ не меняется:
-- оценку ставят один раз в окне. Клиент видит только свои строки в текущей организации. Сотрудники и система читают
-- все строки; заметку о разборе критика (оценка 0-6) пишут Customer Care и администратор от своего имени, больше
-- ничего в строке сотрудник не меняет. Правила частоты (раз в 90 дней, откладывание на 14 дней, не больше двух раз)
-- проверяет код модуля hdt; база держит то, что нельзя нарушить ни одним запросом.
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdt_nps_responses (
  org_id           uuid        NOT NULL,
  response_id      uuid        NOT NULL DEFAULT uuidv7(),
  user_id          uuid        NOT NULL,
  reviewed_by      uuid,
  state            text        NOT NULL,
  score            smallint,
  comment          text,
  channel          text,
  postpone_count   smallint    NOT NULL DEFAULT 0,
  postponed_until  timestamptz,
  answered_on      timestamptz,
  review_note      text,
  reviewed_on      timestamptz,
  created_by       text,
  created_on       timestamptz NOT NULL DEFAULT now(),
  modified_by      text,
  modified_on      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_nps_responses_pk PRIMARY KEY (response_id),
  CONSTRAINT hdt_nps_responses_f1 FOREIGN KEY (org_id) REFERENCES hdu_organizations (org_id),
  CONSTRAINT hdt_nps_responses_f2 FOREIGN KEY (user_id) REFERENCES auth."user" ("id") ON DELETE CASCADE,
  CONSTRAINT hdt_nps_responses_f3 FOREIGN KEY (reviewed_by) REFERENCES auth."user" ("id"),
  CONSTRAINT hdt_nps_responses_c1 CHECK (state IN ('postponed', 'skipped', 'answered')),
  CONSTRAINT hdt_nps_responses_c2 CHECK (score IS NULL OR score BETWEEN 0 AND 10),
  CONSTRAINT hdt_nps_responses_c3 CHECK ((state = 'answered') = (score IS NOT NULL) AND (state = 'answered') = (answered_on IS NOT NULL) AND (state = 'answered') = (channel IS NOT NULL)),
  CONSTRAINT hdt_nps_responses_c4 CHECK (comment IS NULL OR (state = 'answered' AND char_length(comment) BETWEEN 1 AND 2000)),
  CONSTRAINT hdt_nps_responses_c5 CHECK (channel IS NULL OR channel IN ('portal', 'email')),
  CONSTRAINT hdt_nps_responses_c6 CHECK (postpone_count BETWEEN 0 AND 2),
  CONSTRAINT hdt_nps_responses_c7 CHECK ((state = 'postponed') = (postponed_until IS NOT NULL)),
  CONSTRAINT hdt_nps_responses_c8 CHECK ((review_note IS NULL) = (reviewed_by IS NULL) AND (review_note IS NULL) = (reviewed_on IS NULL)),
  CONSTRAINT hdt_nps_responses_c9 CHECK (review_note IS NULL OR (score <= 6 AND char_length(review_note) BETWEEN 1 AND 2000))
);

CREATE INDEX hdt_nps_responses_i1 ON hdt_nps_responses (org_id);
CREATE INDEX hdt_nps_responses_i2 ON hdt_nps_responses (user_id, org_id, created_on DESC);
CREATE INDEX hdt_nps_responses_i3 ON hdt_nps_responses (answered_on) WHERE state = 'answered';
CREATE INDEX hdt_nps_responses_i4 ON hdt_nps_responses (reviewed_by);
COMMENT ON INDEX hdt_nps_responses_i1 IS 'Внешний ключ: организация; NPS организации на её карточке';
COMMENT ON INDEX hdt_nps_responses_i2 IS 'Последнее окно опроса участника в организации: показывать ли опрос; внешний ключ пользователя';
COMMENT ON INDEX hdt_nps_responses_i3 IS 'Ответы периода для показателей NPS';
COMMENT ON INDEX hdt_nps_responses_i4 IS 'Внешний ключ: кто написал заметку о разборе';

COMMENT ON TABLE hdt_nps_responses IS 'Опрос NPS участника организации-клиента: одна строка на окно опроса (план SQ1, решение 0421). Клиент видит только свои строки';
COMMENT ON COLUMN hdt_nps_responses.org_id IS 'Организация, от имени которой участник отвечает';
COMMENT ON COLUMN hdt_nps_responses.response_id IS 'Окно опроса';
COMMENT ON COLUMN hdt_nps_responses.user_id IS 'Участник организации, которого спросили';
COMMENT ON COLUMN hdt_nps_responses.reviewed_by IS 'Сотрудник, который написал заметку о разборе';
COMMENT ON COLUMN hdt_nps_responses.state IS 'postponed: отложен до postponed_until; skipped: отложен второй раз, до следующего окна не спрашиваем; answered: ответ дан';
COMMENT ON COLUMN hdt_nps_responses.score IS 'Оценка 0-10: 9-10 сторонник, 7-8 нейтральный, 0-6 критик';
COMMENT ON COLUMN hdt_nps_responses.comment IS 'Что главное повлияло на оценку, по желанию клиента';
COMMENT ON COLUMN hdt_nps_responses.channel IS 'Где ответили: portal (карточка кабинета) или email (ссылка из письма)';
COMMENT ON COLUMN hdt_nps_responses.postpone_count IS 'Сколько раз клиент отложил опрос в этом окне, не больше двух';
COMMENT ON COLUMN hdt_nps_responses.postponed_until IS 'До какого момента опрос не показывается; только у отложенного';
COMMENT ON COLUMN hdt_nps_responses.answered_on IS 'Когда дан ответ';
COMMENT ON COLUMN hdt_nps_responses.review_note IS 'Заметка о разборе оценки критика. Внутренняя: клиенту не отдаётся';
COMMENT ON COLUMN hdt_nps_responses.reviewed_on IS 'Когда написана заметка о разборе';
COMMENT ON COLUMN hdt_nps_responses.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdt_nps_responses.created_on IS 'Когда открыто окно опроса: первый ответ или откладывание';
COMMENT ON COLUMN hdt_nps_responses.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdt_nps_responses.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdt_nps_responses_c3 ON hdt_nps_responses IS 'У ответа есть оценка, время и канал; у неотвеченного их нет';
COMMENT ON CONSTRAINT hdt_nps_responses_c9 ON hdt_nps_responses IS 'Заметка о разборе только к оценке критика 0-6, от 1 до 2000 знаков';

CREATE TRIGGER t_hdt_nps_responses_stamp
  BEFORE INSERT OR UPDATE ON hdt_nps_responses
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- Кто что меняет. Клиент: создаёт и меняет только свою неотвеченную строку, разбор не трогает. Сотрудник: только
-- заметку о разборе, от своего имени, ролью Customer Care или администратора. Время разбора ставит база.
CREATE FUNCTION app.hdt_nps_responses_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.review_note IS NOT NULL OR NEW.reviewed_by IS NOT NULL OR NEW.reviewed_on IS NOT NULL THEN
      RAISE EXCEPTION 'NPS: заметку о разборе при создании задать нельзя' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.org_id IS DISTINCT FROM OLD.org_id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.response_id IS DISTINCT FROM OLD.response_id THEN
    RAISE EXCEPTION 'NPS: организацию и участника опроса менять нельзя' USING ERRCODE = '42501';
  END IF;
  IF (NEW.review_note, NEW.reviewed_by) IS DISTINCT FROM (OLD.review_note, OLD.reviewed_by) THEN
    IF NOT (app.actor_type() = 'staff' AND app.staff_role() IN ('care', 'admin')) THEN
      RAISE EXCEPTION 'NPS: заметку о разборе пишут только Customer Care и администратор' USING ERRCODE = '42501';
    END IF;
    IF NEW.reviewed_by IS DISTINCT FROM app.user_uuid() THEN
      RAISE EXCEPTION 'NPS: автор заметки о разборе это сотрудник, который её пишет' USING ERRCODE = '42501';
    END IF;
    NEW.reviewed_on := now();
  ELSIF NEW.reviewed_on IS DISTINCT FROM OLD.reviewed_on THEN
    RAISE EXCEPTION 'NPS: время разбора ставит база' USING ERRCODE = '42501';
  END IF;
  IF (NEW.state, NEW.score, NEW.comment, NEW.channel, NEW.postpone_count, NEW.postponed_until, NEW.answered_on)
     IS DISTINCT FROM (OLD.state, OLD.score, OLD.comment, OLD.channel, OLD.postpone_count, OLD.postponed_until, OLD.answered_on) THEN
    IF app.actor_type() <> 'client' THEN
      RAISE EXCEPTION 'NPS: ответ меняет только сам участник' USING ERRCODE = '42501';
    END IF;
    IF OLD.state = 'answered' THEN
      RAISE EXCEPTION 'NPS: ответ в окне опроса даётся один раз' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdt_nps_responses_guard() IS
  'Триггер: ответ NPS меняет только сам участник и только до ответа; заметку о разборе пишут Customer Care и администратор от своего имени, время ставит база';

CREATE TRIGGER t_hdt_nps_responses_guard
  BEFORE INSERT OR UPDATE ON hdt_nps_responses
  FOR EACH ROW EXECUTE FUNCTION app.hdt_nps_responses_guard();

ALTER TABLE hdt_nps_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_nps_responses FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_nps_responses_client_select ON hdt_nps_responses FOR SELECT TO hub_app
  USING (app.actor_type() = 'client' AND user_id = app.user_uuid() AND org_id = app.org_id());
CREATE POLICY hdt_nps_responses_client_insert ON hdt_nps_responses FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'client' AND user_id = app.user_uuid() AND org_id = app.org_id());
CREATE POLICY hdt_nps_responses_client_update ON hdt_nps_responses FOR UPDATE TO hub_app
  USING (app.actor_type() = 'client' AND user_id = app.user_uuid() AND org_id = app.org_id())
  WITH CHECK (app.actor_type() = 'client' AND user_id = app.user_uuid() AND org_id = app.org_id());
CREATE POLICY hdt_nps_responses_internal_select ON hdt_nps_responses FOR SELECT TO hub_app USING (app.is_internal());
CREATE POLICY hdt_nps_responses_staff_update ON hdt_nps_responses FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care', 'admin'))
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('care', 'admin'));
COMMENT ON POLICY hdt_nps_responses_client_select ON hdt_nps_responses IS 'Клиент видит только свои окна опроса в текущей организации';
COMMENT ON POLICY hdt_nps_responses_client_insert ON hdt_nps_responses IS 'Клиент открывает окно опроса только за себя в текущей организации';
COMMENT ON POLICY hdt_nps_responses_client_update ON hdt_nps_responses IS 'Клиент меняет только своё окно опроса; что можно менять, держит триггер';
COMMENT ON POLICY hdt_nps_responses_internal_select ON hdt_nps_responses IS 'Сотрудники и система читают все ответы: показатели и разбор';
COMMENT ON POLICY hdt_nps_responses_staff_update ON hdt_nps_responses IS 'Заметку о разборе пишут Customer Care и администратор; что можно менять, держит триггер';
GRANT SELECT, INSERT, UPDATE ON hdt_nps_responses TO hub_app;
