-- Веха C3, поток А (ТЗ 19.9, 19.13 "agent_availability", CH-38; план C3, решения 4 и 5; решение 0268, отступление 1):
-- доступность сотрудника для онлайн-чата. Таблица в модуле обращений: назначение чата идёт в транзакции обращения
-- под ролью hub_app. Линии сотрудника не хранятся: распределение берёт роль из справочника сотрудников в момент
-- назначения, поэтому смена роли действует сразу.
--
-- status: online (на линии), away (отошёл), offline (не на линии). Чат назначается только online. max_live_chats:
-- предел одновременных живых чатов, по умолчанию 4, меняет только admin. seen_on: последний признак открытого
-- рабочего места (перепроверка потока событий раз в минуту); 10 минут без него задача chat.tick ставит offline.

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdt_agent_availability (
  user_id           uuid        NOT NULL,
  status            text        NOT NULL DEFAULT 'offline',
  max_live_chats    smallint    NOT NULL DEFAULT 4,
  seen_on           timestamptz,
  status_changed_on timestamptz NOT NULL DEFAULT now(),
  created_by        text,
  created_on        timestamptz NOT NULL DEFAULT now(),
  modified_by       text,
  modified_on       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdt_agent_availability_pk PRIMARY KEY (user_id),
  CONSTRAINT hdt_agent_availability_f1 FOREIGN KEY (user_id) REFERENCES auth."user" ("id") ON DELETE CASCADE,
  CONSTRAINT hdt_agent_availability_c1 CHECK (status IN ('online', 'away', 'offline')),
  CONSTRAINT hdt_agent_availability_c2 CHECK (max_live_chats BETWEEN 1 AND 20)
);

CREATE INDEX hdt_agent_availability_i1 ON hdt_agent_availability (status) WHERE status <> 'offline';

COMMENT ON TABLE hdt_agent_availability IS 'Доступность сотрудника для онлайн-чата (C3): состояние, предел одновременных чатов, признак открытого рабочего места';
COMMENT ON COLUMN hdt_agent_availability.user_id IS 'Сотрудник';
COMMENT ON COLUMN hdt_agent_availability.status IS 'online: на линии, чаты назначаются; away: отошёл; offline: не на линии';
COMMENT ON COLUMN hdt_agent_availability.max_live_chats IS 'Предел одновременных живых чатов, 1-20, по умолчанию 4. Меняет только администратор';
COMMENT ON COLUMN hdt_agent_availability.seen_on IS 'Последний признак открытого рабочего места; 10 минут без него: offline';
COMMENT ON COLUMN hdt_agent_availability.status_changed_on IS 'Когда состояние менялось последний раз. Заполняет база';
COMMENT ON COLUMN hdt_agent_availability.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdt_agent_availability.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdt_agent_availability.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdt_agent_availability.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON INDEX hdt_agent_availability_i1 IS 'Сотрудники на линии и отошедшие: распределение и задача chat.tick';

CREATE TRIGGER t_hdt_agent_availability_stamp
  BEFORE INSERT OR UPDATE ON hdt_agent_availability
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- Предел меняет только администратор; время смены состояния ставит база.
CREATE FUNCTION app.hdt_agent_availability_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF app.actor_type() = 'staff' AND app.staff_role() IS DISTINCT FROM 'admin' THEN
    IF (TG_OP = 'INSERT' AND NEW.max_live_chats <> 4) OR (TG_OP = 'UPDATE' AND NEW.max_live_chats IS DISTINCT FROM OLD.max_live_chats) THEN
      RAISE EXCEPTION 'Доступность: предел чатов меняет только администратор' USING ERRCODE = '42501';
    END IF;
  END IF;
  -- Состояние "на линии" сотрудник задаёт только себе: администратор меняет чужой строке только предел.
  IF app.actor_type() = 'staff' AND TG_OP = 'UPDATE' AND NEW.user_id IS DISTINCT FROM app.user_uuid()
     AND (NEW.status, NEW.seen_on) IS DISTINCT FROM (OLD.status, OLD.seen_on) THEN
    RAISE EXCEPTION 'Доступность: состояние сотрудник задаёт только себе' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.status_changed_on := now();
  ELSE
    NEW.status_changed_on := OLD.status_changed_on;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdt_agent_availability_guard() IS 'Триггер: предел чатов меняет только администратор, состояние сотрудник задаёт только себе, время смены состояния ставит база (C3)';
CREATE TRIGGER t_hdt_agent_availability_guard
  BEFORE INSERT OR UPDATE ON hdt_agent_availability
  FOR EACH ROW EXECUTE FUNCTION app.hdt_agent_availability_guard();

ALTER TABLE hdt_agent_availability ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdt_agent_availability FORCE ROW LEVEL SECURITY;

CREATE POLICY hdt_agent_availability_internal_select ON hdt_agent_availability FOR SELECT TO hub_app USING (app.is_internal());
CREATE POLICY hdt_agent_availability_own_insert ON hdt_agent_availability FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND user_id = app.user_uuid());
CREATE POLICY hdt_agent_availability_own_update ON hdt_agent_availability FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND (user_id = app.user_uuid() OR app.staff_role() = 'admin'))
  WITH CHECK (app.actor_type() = 'staff' AND (user_id = app.user_uuid() OR app.staff_role() = 'admin'));
CREATE POLICY hdt_agent_availability_system_all ON hdt_agent_availability FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
COMMENT ON POLICY hdt_agent_availability_internal_select ON hdt_agent_availability IS 'Доступность видят сотрудники и система: число на линии и загрузка в разделе "Чаты"';
COMMENT ON POLICY hdt_agent_availability_own_insert ON hdt_agent_availability IS 'Сотрудник заводит только свою строку';
COMMENT ON POLICY hdt_agent_availability_own_update ON hdt_agent_availability IS 'Сотрудник меняет своё состояние, администратор ещё и предел чатов любого сотрудника (триггер)';
COMMENT ON POLICY hdt_agent_availability_system_all ON hdt_agent_availability IS 'Система: перевод в "Не на линии" и обслуживание';

GRANT SELECT, INSERT, UPDATE ON hdt_agent_availability TO hub_app;
