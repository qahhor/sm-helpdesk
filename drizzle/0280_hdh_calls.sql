-- Веха C6, поток А (ТЗ 19.11 "Телефония", 19.13 "calls", "staff_extensions", CH-06, CH-46, CH-47, CH-48, C-T4, C-T11;
-- план C6, решения 1-9; решение 0271): звонки АТС и внутренние номера сотрудников.
--
-- hdh_calls: один звонок АТС (ключ uuid OnlinePBX в external_call_id). Пишет система по событиям АТС; сотрудник
-- привязывает звонок к обращению, пишет итог или отмечает "не клиент" (staff UPDATE, только эти колонки, проверяет
-- код). Номер клиента в международном виде; совпадение с номером пользователя только подсказка (user_id, org_id),
-- личность он не подтверждает (C-T4). Записей и ссылок на записи в C6 нет (CH-45, CH-49 в C7). Клиент звонков не
-- видит.
-- hdh_staff_extensions: внутренний номер сотрудника на АТС. Один номер на сотрудника и один сотрудник на номер.
-- Читают администратор, сам сотрудник свой номер и система (карточка звонка), меняет администратор.

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdh_calls (
  call_id          uuid        NOT NULL DEFAULT uuidv7(),
  account_id       uuid        NOT NULL,
  external_call_id text        NOT NULL,
  direction        text        NOT NULL,
  client_number    text,
  extension        text,
  staff_user_id    uuid,
  user_id          uuid,
  org_id           uuid,
  ticket_id        uuid,
  status           text        NOT NULL DEFAULT 'ringing',
  outcome          text,
  started_on       timestamptz NOT NULL,
  answered_on      timestamptz,
  ended_on         timestamptz,
  duration_s       integer,
  summary          text,
  bound_by         uuid,
  bound_on         timestamptz,
  created_by       text,
  created_on       timestamptz NOT NULL DEFAULT now(),
  modified_by      text,
  modified_on      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdh_calls_pk PRIMARY KEY (call_id),
  CONSTRAINT hdh_calls_u1 UNIQUE (account_id, external_call_id),
  CONSTRAINT hdh_calls_f1 FOREIGN KEY (account_id) REFERENCES hdh_accounts (account_id) ON DELETE CASCADE,
  CONSTRAINT hdh_calls_f2 FOREIGN KEY (staff_user_id) REFERENCES auth."user" ("id") ON DELETE SET NULL,
  CONSTRAINT hdh_calls_f3 FOREIGN KEY (user_id) REFERENCES auth."user" ("id") ON DELETE SET NULL,
  CONSTRAINT hdh_calls_f4 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets (ticket_id) ON DELETE SET NULL,
  CONSTRAINT hdh_calls_f5 FOREIGN KEY (bound_by) REFERENCES auth."user" ("id") ON DELETE SET NULL,
  CONSTRAINT hdh_calls_c1 CHECK (external_call_id ~ '^[A-Za-z0-9_.:-]{1,100}$'),
  CONSTRAINT hdh_calls_c2 CHECK (direction IN ('in', 'out')),
  CONSTRAINT hdh_calls_c3 CHECK (client_number IS NULL OR client_number ~ '^\+[0-9]{5,20}$'),
  CONSTRAINT hdh_calls_c4 CHECK (extension IS NULL OR extension ~ '^[0-9]{1,10}$'),
  CONSTRAINT hdh_calls_c5 CHECK (status IN ('ringing', 'answered', 'missed', 'ended')),
  CONSTRAINT hdh_calls_c6 CHECK (outcome IS NULL OR outcome IN ('ticket', 'not_client')),
  CONSTRAINT hdh_calls_c7 CHECK (duration_s IS NULL OR duration_s BETWEEN 0 AND 86400),
  CONSTRAINT hdh_calls_c8 CHECK (summary IS NULL OR char_length(summary) <= 2000),
  CONSTRAINT hdh_calls_c9 CHECK ((outcome IS NULL) = (bound_on IS NULL)),
  CONSTRAINT hdh_calls_c10 CHECK (outcome IS DISTINCT FROM 'ticket' OR ticket_id IS NOT NULL)
);

CREATE INDEX hdh_calls_i1 ON hdh_calls (started_on DESC);
CREATE INDEX hdh_calls_i2 ON hdh_calls (staff_user_id, started_on DESC) WHERE staff_user_id IS NOT NULL;
CREATE INDEX hdh_calls_i3 ON hdh_calls (client_number, started_on DESC) WHERE client_number IS NOT NULL;
CREATE INDEX hdh_calls_i4 ON hdh_calls (ticket_id) WHERE ticket_id IS NOT NULL;

COMMENT ON TABLE hdh_calls IS 'Звонки АТС (C6, ТЗ 19.11, 19.13 "calls"): направление, номер клиента, внутренний номер, сотрудник, обращение, итог. Записей нет';
COMMENT ON COLUMN hdh_calls.call_id IS 'Звонок';
COMMENT ON COLUMN hdh_calls.account_id IS 'Аккаунт АТС';
COMMENT ON COLUMN hdh_calls.external_call_id IS 'Идентификатор звонка в АТС (uuid OnlinePBX); у звонка из обращения до первого события АТС - pending:<call_id>';
COMMENT ON COLUMN hdh_calls.direction IS 'in: звонит клиент; out: звонит сотрудник';
COMMENT ON COLUMN hdh_calls.client_number IS 'Номер клиента в международном виде; скрытый номер: пусто';
COMMENT ON COLUMN hdh_calls.extension IS 'Внутренний номер сотрудника, который звонит или говорит';
COMMENT ON COLUMN hdh_calls.staff_user_id IS 'Сотрудник по внутреннему номеру';
COMMENT ON COLUMN hdh_calls.user_id IS 'Пользователь, чей номер совпал (подсказка, личность не подтверждена, C-T4)';
COMMENT ON COLUMN hdh_calls.org_id IS 'Организация этого пользователя (подсказка)';
COMMENT ON COLUMN hdh_calls.ticket_id IS 'Обращение звонка: привязал сотрудник, создал пропущенный звонок или звонок из обращения';
COMMENT ON COLUMN hdh_calls.status IS 'ringing: звонит; answered: идёт разговор; missed: пропущен; ended: завершён после разговора';
COMMENT ON COLUMN hdh_calls.outcome IS 'Итог разбора сотрудником: ticket (привязан к обращению) или not_client; пусто - не разобран';
COMMENT ON COLUMN hdh_calls.started_on IS 'Начало звонка по времени АТС';
COMMENT ON COLUMN hdh_calls.answered_on IS 'Когда ответили';
COMMENT ON COLUMN hdh_calls.ended_on IS 'Когда звонок завершился';
COMMENT ON COLUMN hdh_calls.duration_s IS 'Длительность разговора в секундах (dialog_duration АТС)';
COMMENT ON COLUMN hdh_calls.summary IS 'Итог звонка, который написал сотрудник; копия уходит в обращение внутренней заметкой';
COMMENT ON COLUMN hdh_calls.bound_by IS 'Сотрудник, который разобрал звонок';
COMMENT ON COLUMN hdh_calls.bound_on IS 'Когда звонок разобран';
COMMENT ON COLUMN hdh_calls.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdh_calls.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdh_calls.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdh_calls.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdh_calls_u1 ON hdh_calls IS 'Один звонок АТС одной строкой (CH-13)';
COMMENT ON CONSTRAINT hdh_calls_c1 ON hdh_calls IS 'Идентификатор звонка из безопасных знаков';
COMMENT ON CONSTRAINT hdh_calls_c2 ON hdh_calls IS 'Направление из закрытого списка';
COMMENT ON CONSTRAINT hdh_calls_c3 ON hdh_calls IS 'Номер клиента в международном виде';
COMMENT ON CONSTRAINT hdh_calls_c4 ON hdh_calls IS 'Внутренний номер из цифр';
COMMENT ON CONSTRAINT hdh_calls_c5 ON hdh_calls IS 'Состояние из закрытого списка';
COMMENT ON CONSTRAINT hdh_calls_c6 ON hdh_calls IS 'Итог разбора из закрытого списка';
COMMENT ON CONSTRAINT hdh_calls_c7 ON hdh_calls IS 'Длительность не больше суток';
COMMENT ON CONSTRAINT hdh_calls_c8 ON hdh_calls IS 'Итог не длиннее 2000 знаков';
COMMENT ON CONSTRAINT hdh_calls_c9 ON hdh_calls IS 'Разобранный звонок знает, когда его разобрали';
COMMENT ON CONSTRAINT hdh_calls_c10 ON hdh_calls IS 'Итог "обращение" только с обращением';

CREATE TRIGGER t_hdh_calls_stamp
  BEFORE INSERT OR UPDATE ON hdh_calls
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdh_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdh_calls FORCE ROW LEVEL SECURITY;
CREATE POLICY hdh_calls_staff_select ON hdh_calls FOR SELECT TO hub_app
  USING (app.actor_type() IN ('staff', 'system'));
COMMENT ON POLICY hdh_calls_staff_select ON hdh_calls IS 'Звонки читают сотрудники и система; клиент и AI-сотрудник нет';
CREATE POLICY hdh_calls_staff_update ON hdh_calls FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff') WITH CHECK (app.actor_type() = 'staff');
COMMENT ON POLICY hdh_calls_staff_update ON hdh_calls IS 'Сотрудник разбирает звонок: обращение, итог, "не клиент"';
CREATE POLICY hdh_calls_system_write ON hdh_calls FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
COMMENT ON POLICY hdh_calls_system_write ON hdh_calls IS 'Звонки по событиям АТС пишет система';
GRANT SELECT, INSERT, UPDATE ON hdh_calls TO hub_app;

-- Сотрудник меняет у звонка только разбор: обращение, итог, кто и когда разобрал. Остальное пишет система по АТС.
CREATE FUNCTION app.hdh_calls_staff_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF app.actor_type() <> 'staff' THEN
    RETURN NEW;
  END IF;
  IF (NEW.account_id, NEW.external_call_id, NEW.direction, NEW.client_number, NEW.extension, NEW.staff_user_id, NEW.user_id, NEW.org_id,
      NEW.status, NEW.started_on, NEW.answered_on, NEW.ended_on, NEW.duration_s)
     IS DISTINCT FROM
     (OLD.account_id, OLD.external_call_id, OLD.direction, OLD.client_number, OLD.extension, OLD.staff_user_id, OLD.user_id, OLD.org_id,
      OLD.status, OLD.started_on, OLD.answered_on, OLD.ended_on, OLD.duration_s) THEN
    RAISE EXCEPTION 'сотрудник меняет у звонка только разбор' USING ERRCODE = '42501';
  END IF;
  IF NEW.bound_by::text IS DISTINCT FROM app.user_id()::text THEN
    RAISE EXCEPTION 'разбор звонка записывается на того, кто его сделал' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdh_calls_staff_guard() IS 'Триггер: сотрудник меняет у звонка только разбор (обращение, итог), от своего имени (C6)';
CREATE TRIGGER t_hdh_calls_staff_guard BEFORE UPDATE ON hdh_calls FOR EACH ROW EXECUTE FUNCTION app.hdh_calls_staff_guard();

-- Карточка звонка у сотрудника (CH-46): сигнал "v:<сотрудник>:s" в общий поток событий при появлении звонка на его
-- внутреннем номере и при смене состояния. Только идентификатор сотрудника, данных звонка в уведомлении нет.
CREATE FUNCTION app.hub_notify_call() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.status, NEW.staff_user_id, NEW.outcome, NEW.summary) IS NOT DISTINCT FROM (OLD.status, OLD.staff_user_id, OLD.outcome, OLD.summary) THEN
    RETURN NULL;
  END IF;
  IF NEW.staff_user_id IS NOT NULL THEN
    PERFORM pg_notify('hub_tickets', 'v:' || NEW.staff_user_id::text || ':s');
  END IF;
  -- Звонок перешёл к другому сотруднику (дозвон на другой номер, перевод): у прежнего карточка закрывается.
  IF TG_OP = 'UPDATE' AND OLD.staff_user_id IS NOT NULL AND OLD.staff_user_id IS DISTINCT FROM NEW.staff_user_id THEN
    PERFORM pg_notify('hub_tickets', 'v:' || OLD.staff_user_id::text || ':s');
  END IF;
  RETURN NULL;
END
$$;
COMMENT ON FUNCTION app.hub_notify_call() IS 'Триггер: NOTIFY hub_tickets "v:<сотрудник>:s" для карточки звонка (C6). Только идентификатор сотрудника';
CREATE TRIGGER t_hdh_calls_live AFTER INSERT OR UPDATE ON hdh_calls FOR EACH ROW EXECUTE FUNCTION app.hub_notify_call();

CREATE TABLE hdh_staff_extensions (
  user_id     uuid        NOT NULL,
  extension   text        NOT NULL,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdh_staff_extensions_pk PRIMARY KEY (user_id),
  CONSTRAINT hdh_staff_extensions_u1 UNIQUE (extension),
  CONSTRAINT hdh_staff_extensions_f1 FOREIGN KEY (user_id) REFERENCES auth."user" ("id") ON DELETE CASCADE,
  CONSTRAINT hdh_staff_extensions_c1 CHECK (extension ~ '^[0-9]{1,10}$')
);

COMMENT ON TABLE hdh_staff_extensions IS 'Внутренние номера сотрудников на АТС (C6, ТЗ 19.13 "staff_extensions"): у кого звонит карточка звонка';
COMMENT ON COLUMN hdh_staff_extensions.user_id IS 'Сотрудник';
COMMENT ON COLUMN hdh_staff_extensions.extension IS 'Внутренний номер на АТС';
COMMENT ON COLUMN hdh_staff_extensions.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdh_staff_extensions.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdh_staff_extensions.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdh_staff_extensions.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdh_staff_extensions_u1 ON hdh_staff_extensions IS 'Один сотрудник на внутренний номер';
COMMENT ON CONSTRAINT hdh_staff_extensions_c1 ON hdh_staff_extensions IS 'Внутренний номер из цифр';

CREATE TRIGGER t_hdh_staff_extensions_stamp
  BEFORE INSERT OR UPDATE ON hdh_staff_extensions
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdh_staff_extensions ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdh_staff_extensions FORCE ROW LEVEL SECURITY;
CREATE POLICY hdh_staff_extensions_select ON hdh_staff_extensions FOR SELECT TO hub_app
  USING (app.actor_type() = 'system'
         OR (app.actor_type() = 'staff' AND (app.staff_role() = 'admin' OR user_id::text = app.user_id()::text)));
COMMENT ON POLICY hdh_staff_extensions_select ON hdh_staff_extensions IS 'Внутренние номера читают администратор (ТЗ 19.13), сам сотрудник свой номер (кнопка "Позвонить") и система';
CREATE POLICY hdh_staff_extensions_admin_write ON hdh_staff_extensions FOR ALL TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() = 'admin')
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
COMMENT ON POLICY hdh_staff_extensions_admin_write ON hdh_staff_extensions IS 'Внутренние номера задаёт администратор портала';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdh_staff_extensions TO hub_app;

-- Аккаунт АТС один на портал, как номер WhatsApp.
CREATE UNIQUE INDEX hdh_accounts_u5 ON hdh_accounts (kind) WHERE kind = 'pbx';
COMMENT ON INDEX hdh_accounts_u5 IS 'АТС одна на портал (C6)';
