-- КЛ-03. Проверка одного разговора не меняет владельца номера и не даёт права входа.
SET LOCAL lock_timeout = '5s';
ALTER TABLE hdh_calls ADD COLUMN identity_checked_on timestamptz;
COMMENT ON COLUMN hdh_calls.identity_checked_on IS 'Когда сотрудник проверил собеседника этого звонка';
COMMENT ON COLUMN hdh_calls.user_id IS 'Собеседник звонка. До проверки сотрудником только подсказка по номеру';
COMMENT ON COLUMN hdh_calls.org_id IS 'Организация собеседника. Перенос между организациями запрещён сотруднику';

CREATE OR REPLACE FUNCTION app.hdh_calls_staff_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF app.actor_type() <> 'staff' THEN
    IF (NEW.user_id, NEW.org_id) IS DISTINCT FROM (OLD.user_id, OLD.org_id) THEN
      NEW.identity_checked_on := NULL;
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.call_id, NEW.account_id, NEW.external_call_id, NEW.direction, NEW.client_number, NEW.extension, NEW.staff_user_id,
      NEW.status, NEW.started_on, NEW.answered_on, NEW.ended_on, NEW.duration_s)
     IS DISTINCT FROM
     (OLD.call_id, OLD.account_id, OLD.external_call_id, OLD.direction, OLD.client_number, OLD.extension, OLD.staff_user_id,
      OLD.status, OLD.started_on, OLD.answered_on, OLD.ended_on, OLD.duration_s) THEN
    RAISE EXCEPTION 'сотрудник не меняет данные АТС' USING ERRCODE = '42501';
  END IF;
  IF (NEW.user_id, NEW.org_id, NEW.identity_checked_on)
     IS DISTINCT FROM (OLD.user_id, OLD.org_id, OLD.identity_checked_on) THEN
    -- Отдельное действие. Разбор, итог и автор разбора остаются как были.
    IF NOT coalesce(app.staff_role() IN ('care','admin'), false)
       OR NEW.identity_checked_on IS NULL OR NEW.identity_checked_on IS NOT DISTINCT FROM OLD.identity_checked_on
       OR OLD.status NOT IN ('ended','missed') OR OLD.client_number IS NULL OR OLD.outcome = 'not_client'
       OR (NEW.ticket_id, NEW.summary, NEW.outcome, NEW.bound_by, NEW.bound_on)
          IS DISTINCT FROM (OLD.ticket_id, OLD.summary, OLD.outcome, OLD.bound_by, OLD.bound_on)
       OR (OLD.org_id IS NOT NULL AND NEW.org_id IS DISTINCT FROM OLD.org_id)
       OR (OLD.org_id IS NULL AND (OLD.ticket_id IS NULL OR OLD.user_id IS NOT NULL))
       OR (OLD.ticket_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM hdt_tickets WHERE ticket_id = OLD.ticket_id AND org_id = NEW.org_id
       ))
       OR NOT EXISTS (
         SELECT 1 FROM hdu_memberships m JOIN hdu_organizations o ON o.org_id = m.org_id
          WHERE m.org_id = NEW.org_id AND m.user_id = NEW.user_id AND m.state = 'active'
            AND o.kind = 'client' AND o.state = 'active'
       ) THEN
      RAISE EXCEPTION 'недопустимое изменение собеседника' USING ERRCODE = '42501';
    END IF;
    NEW.identity_checked_on := clock_timestamp();
  ELSIF NEW.bound_by::text IS DISTINCT FROM app.user_id()::text THEN
    RAISE EXCEPTION 'разбор звонка записывается на того, кто его сделал' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdh_calls_staff_guard() IS 'Разбор от своего имени или отдельная проверка собеседника в той же организации';
