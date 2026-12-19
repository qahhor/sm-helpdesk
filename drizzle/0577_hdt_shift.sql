-- ZC4. Общий фильтр можно сузить до роли, личные списки не меняются.
SET LOCAL lock_timeout = '5s';
ALTER TABLE hdt_saved_filters ADD COLUMN share_role text;
COMMENT ON COLUMN hdt_saved_filters.share_role IS 'Роль получателя общего списка. Без ограничения видят все сотрудники';
ALTER TABLE hdt_saved_filters ADD CONSTRAINT hdt_saved_filters_c3 CHECK (share_role IS NULL OR
  (is_shared AND share_role IN ('agent_l1','agent_l2','care','admin','product','sales'))) NOT VALID;
CREATE POLICY hdt_saved_filters_role ON hdt_saved_filters AS RESTRICTIVE FOR SELECT TO hub_app
  USING (share_role IS NULL OR owner_id = app.user_uuid() OR share_role = app.staff_role());
COMMENT ON POLICY hdt_saved_filters_role ON hdt_saved_filters IS 'Дополнительное ограничение общего фильтра по роли';

SET LOCAL lock_timeout = '5s';
CREATE TABLE hdt_channel_limits (
  user_id uuid NOT NULL,
  source text NOT NULL,
  capacity integer NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_channel_limits_pk PRIMARY KEY (user_id, source),
  CONSTRAINT hdt_channel_limits_f1 FOREIGN KEY (user_id) REFERENCES auth."user" ("id") ON DELETE CASCADE,
  CONSTRAINT hdt_channel_limits_c1 CHECK (capacity BETWEEN 1 AND 500),
  CONSTRAINT hdt_channel_limits_c2 CHECK (source IN ('portal','widget_web','widget_mobile','email','staff','telegram','whatsapp','chat','phone','test'))
);

COMMENT ON TABLE hdt_channel_limits IS 'Ограничение автоматического назначения по источнику';
COMMENT ON COLUMN hdt_channel_limits.user_id IS 'Сотрудник';
COMMENT ON COLUMN hdt_channel_limits.source IS 'Источник обращения';
COMMENT ON COLUMN hdt_channel_limits.capacity IS 'Предел открытых обращений';
COMMENT ON COLUMN hdt_channel_limits.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_channel_limits.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_channel_limits.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_channel_limits.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_channel_limits_stamp BEFORE INSERT OR UPDATE ON hdt_channel_limits FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_channel_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_channel_limits FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_channel_limits_read ON hdt_channel_limits FOR SELECT TO hub_app
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND app.staff_role() = 'admin'));
COMMENT ON POLICY hdt_channel_limits_read ON hdt_channel_limits IS 'Назначение и настройки';
CREATE POLICY hdt_channel_limits_insert ON hdt_channel_limits FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
COMMENT ON POLICY hdt_channel_limits_insert ON hdt_channel_limits IS 'Настройка администратором';
CREATE POLICY hdt_channel_limits_update ON hdt_channel_limits FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() = 'admin') WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
COMMENT ON POLICY hdt_channel_limits_update ON hdt_channel_limits IS 'Правка администратором';
CREATE POLICY hdt_channel_limits_delete ON hdt_channel_limits FOR DELETE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
COMMENT ON POLICY hdt_channel_limits_delete ON hdt_channel_limits IS 'Возврат к обычному распределению';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdt_channel_limits TO hub_app;

SET LOCAL lock_timeout = '5s';
CREATE TABLE hdt_topics (
  topic_id uuid NOT NULL DEFAULT uuidv7(),
  owner_id uuid NOT NULL,
  name text NOT NULL,
  terms text NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_topics_pk PRIMARY KEY (topic_id),
  CONSTRAINT hdt_topics_f1 FOREIGN KEY (owner_id) REFERENCES auth."user" ("id") ON DELETE CASCADE,
  CONSTRAINT hdt_topics_c1 CHECK (length(name) BETWEEN 1 AND 80 AND length(terms) BETWEEN 2 AND 350)
);
CREATE UNIQUE INDEX hdt_topics_u1 ON hdt_topics (owner_id, lower(name));
COMMENT ON TABLE hdt_topics IS 'Личные темы наблюдения за обращениями';
COMMENT ON COLUMN hdt_topics.topic_id IS 'Номер темы';
COMMENT ON COLUMN hdt_topics.owner_id IS 'Владелец наблюдения';
COMMENT ON COLUMN hdt_topics.name IS 'Название';
COMMENT ON COLUMN hdt_topics.terms IS 'Признаки темы через запятую';
COMMENT ON COLUMN hdt_topics.created_by IS 'Кто создал';
COMMENT ON COLUMN hdt_topics.created_on IS 'Когда создано';
COMMENT ON COLUMN hdt_topics.modified_by IS 'Кто изменил';
COMMENT ON COLUMN hdt_topics.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdt_topics_stamp BEFORE INSERT OR UPDATE ON hdt_topics FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdt_topics ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_topics FORCE ROW LEVEL SECURITY;
CREATE POLICY hdt_topics_read ON hdt_topics FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('admin','care') AND owner_id = app.user_uuid());
COMMENT ON POLICY hdt_topics_read ON hdt_topics IS 'Свои наблюдения';
CREATE POLICY hdt_topics_insert ON hdt_topics FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('admin','care') AND owner_id = app.user_uuid());
COMMENT ON POLICY hdt_topics_insert ON hdt_topics IS 'Добавление своей темы';
CREATE POLICY hdt_topics_delete ON hdt_topics FOR DELETE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('admin','care') AND owner_id = app.user_uuid());
COMMENT ON POLICY hdt_topics_delete ON hdt_topics IS 'Удаление своей темы';
GRANT SELECT, INSERT, DELETE ON hdt_topics TO hub_app;
